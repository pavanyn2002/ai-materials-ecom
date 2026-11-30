// The in-memory copy of the activated revisions (docs/design/adaptability.md §3, configuration.md
// C9): loaded at boot, reloaded when the register's counter has moved (checked every 10 seconds)
// and at once after a local change, so reads stay synchronous. Every activated revision's place in
// its key's timeline is kept; its body is kept when it can be read synchronously: a revision in
// force at the load, one that starts later, a key's newest, and every revision of a kind that keeps
// its history (`keepsHistory`: small bodies, a document's pinned revision (A3) and a dated kind's
// revision at any instant). A large kind's superseded bodies (translation packs, up to 2 MB each)
// stay in the database and are read on demand (`bodyOf`). Revisions never change once activated,
// so a body already held is kept across reloads and only a new one is read and frozen.
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { eq, inArray, isNotNull } from 'drizzle-orm';
import type { ConfigRevisionCounter } from '../settings';
import { inForceAt, type TimelineRow } from './resolve';
import { configItems } from './schema';

/** C9: how often an instance looks for another instance's changes. */
export const REFRESH_MS = 10_000;

/** Bodies read in one query at most (a first load reads every small kind's history). */
const BODY_BATCH = 500;

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
};

type RowMeta = Omit<TimelineRow, 'body'>;

/**
 * The revisions of one key whose bodies are held: all of them for a kind that keeps its history;
 * otherwise the one in force at `now`, the ones that start later and the newest (a draft's
 * `previous`), so whatever is in force from now until the next reload is held.
 */
export function heldRevisions<R extends RowMeta>(
  rows: readonly R[],
  now: Date,
  keepsHistory: boolean,
): R[] {
  if (keepsHistory) return [...rows];
  const held = new Set<R>(rows.filter((row) => row.validFrom > now));
  const current = inForceAt(rows, now);
  if (current) held.add(current);
  let newest: R | null = null;
  for (const row of rows) if (!newest || row.validFrom > newest.validFrom) newest = row;
  if (newest) held.add(newest);
  return rows.filter((row) => held.has(row));
}

export function createItemCache(deps: {
  db: Db;
  counter: ConfigRevisionCounter;
  clock: Clock;
  /** Whether a kind's superseded revisions keep their bodies in memory; every kind by default. */
  keepsHistory?: ((kind: string) => boolean) | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, counter, clock, logger } = deps;
  const keepsHistory = deps.keepsHistory ?? (() => true);
  let byKind: ReadonlyMap<string, ReadonlyMap<string, readonly TimelineRow[]>> | null = null;
  let byId: ReadonlyMap<string, TimelineRow> = new Map();
  /** The bodies held, by revision id, frozen; a revision without one is read on demand. */
  let bodies: ReadonlyMap<string, unknown> = new Map();
  let revision: bigint | null = null;
  let checkedAt: Date | null = null;
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  /** The bodies of `ids` not held yet, read in batches. */
  async function readBodies(ids: readonly string[]): Promise<Map<string, unknown>> {
    const read = new Map<string, unknown>();
    for (let i = 0; i < ids.length; i += BODY_BATCH) {
      const rows = await db
        .select({ id: configItems.id, body: configItems.body })
        .from(configItems)
        .where(inArray(configItems.id, ids.slice(i, i + BODY_BATCH)));
      // Shared by every reader, so frozen all the way down (as settings' values, L6).
      for (const row of rows) read.set(row.id, deepFreeze(row.body));
    }
    return read;
  }

  /** Reads the timeline again; the counter first, so a change committed meanwhile reloads later. */
  async function loadOnce(): Promise<void> {
    const seen = await counter.revisionIn(db);
    const rows = await db
      .select({
        id: configItems.id,
        kind: configItems.kind,
        key: configItems.key,
        revision: configItems.revision,
        status: configItems.status,
        validFrom: configItems.validFrom,
        closedAt: configItems.closedAt,
      })
      .from(configItems)
      .where(isNotNull(configItems.activatedAt));
    const timelines = new Map<string, Map<string, RowMeta[]>>();
    for (const row of rows) {
      const keys = timelines.get(row.kind) ?? new Map<string, RowMeta[]>();
      keys.set(row.key, [...(keys.get(row.key) ?? []), { ...row, validFrom: row.validFrom! }]);
      timelines.set(row.kind, keys);
    }
    const now = clock.now();
    const wanted = [...timelines].flatMap(([kind, keys]) =>
      [...keys.values()].flatMap((list) => heldRevisions(list, now, keepsHistory(kind))),
    );
    const fresh = await readBodies(wanted.map((r) => r.id).filter((id) => !bodies.has(id)));
    const held = new Map<string, unknown>();
    for (const { id } of wanted) {
      if (bodies.has(id)) held.set(id, bodies.get(id));
      else if (fresh.has(id)) held.set(id, fresh.get(id));
    }
    const kinds = new Map<string, Map<string, TimelineRow[]>>();
    const ids = new Map<string, TimelineRow>();
    for (const [kind, keys] of timelines) {
      const out = new Map<string, TimelineRow[]>();
      for (const [key, list] of keys) {
        out.set(
          key,
          list.map((meta) => {
            const cached: TimelineRow = Object.freeze({ ...meta, body: held.get(meta.id) });
            ids.set(meta.id, cached);
            return cached;
          }),
        );
      }
      kinds.set(kind, out);
    }
    byKind = kinds;
    byId = ids;
    bodies = held;
    revision = seen;
    checkedAt = new Date();
  }

  /** One load at a time; callers arriving meanwhile share one more load after it. */
  function load(): Promise<void> {
    if (!running) {
      running = loadOnce().finally(() => {
        running = null;
      });
      return running;
    }
    queued ??= running
      .catch(() => undefined)
      .then(() => {
        queued = null;
        return load();
      });
    return queued;
  }

  /** Reloads when the counter moved: another instance's change, or a settings change. */
  async function refresh(): Promise<void> {
    if ((await counter.revisionIn(db)) !== revision) return load();
    checkedAt = new Date();
  }

  const loaded = () => {
    if (!byKind) throw new Error('Definitions are read before they were loaded.');
    return byKind;
  };

  return {
    load,
    refresh,
    /**
     * One kind and key's activated revisions. A row whose body is not held (`holds`) carries
     * `undefined` for it: read it with `bodyOf`.
     */
    rowsOf: (kind: string, key: string): readonly TimelineRow[] =>
      loaded().get(kind)?.get(key) ?? [],
    /** The keys of a kind that were ever activated. */
    keysOf: (kind: string): string[] => [...(loaded().get(kind)?.keys() ?? [])],
    /** An activated revision by id (a document's pinned one, A3). */
    byId: (id: string): TimelineRow | undefined => {
      loaded();
      return byId.get(id);
    },
    /** Whether a revision's body is in memory. */
    holds: (id: string): boolean => bodies.has(id),
    /** Whether the first load has run (an instance before its boot holds nothing yet). */
    isLoaded: (): boolean => byKind !== null,
    /** A revision's body: the one held, or read from the database (frozen, not kept). */
    async bodyOf(id: string): Promise<unknown> {
      if (bodies.has(id)) return bodies.get(id);
      const [row] = await db
        .select({ body: configItems.body })
        .from(configItems)
        .where(eq(configItems.id, id));
      return row ? deepFreeze(row.body) : undefined;
    },
    health: () => ({
      checkedAt,
      ageMs: checkedAt && Date.now() - checkedAt.getTime(),
      bodiesHeld: bodies.size,
    }),
    async start(): Promise<void> {
      await load();
      timer ??= setInterval(() => {
        refresh().catch((err: unknown) => {
          if (logger) logger.error({ err }, 'definitions refresh failed');
        });
      }, REFRESH_MS);
      timer.unref();
    },
    stop(): void {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

export type ItemCache = ReturnType<typeof createItemCache>;
