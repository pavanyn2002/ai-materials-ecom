// The in-memory copy of every active row (docs/design/configuration.md §6, C9): loaded at boot,
// reloaded when `config_revision` has moved (checked every 10 seconds) and at once after a local
// activation, so reads stay synchronous.
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { SettingDefinition } from './registry';
import type { ActiveRow } from './resolve';
import { configRevision, configValues } from './schema';
import { problemsOf } from './types';

/** An active row with who activated it, for the console (§4). */
export interface CachedRow extends ActiveRow {
  activatedBy: string;
  activatedAt: Date;
}

/** An active row whose value no longer fits its key's type: kept in force, shown to the console. */
export interface InvalidRow {
  id: string;
  key: string;
  scope: string;
  problems: string[];
}

/** C9: how often an instance looks for another instance's changes. */
export const REFRESH_MS = 10_000;

export function createSettingsCache(deps: {
  db: Db;
  registry: ReadonlyMap<string, SettingDefinition>;
  logger?: Logger | false | undefined;
}) {
  const { db, registry, logger } = deps;
  let byKey: ReadonlyMap<string, readonly CachedRow[]> | null = null;
  let revision: bigint | null = null;
  let invalid: readonly InvalidRow[] = [];
  /** When this instance last knew it was current: a load, or a check that found no change. */
  let checkedAt: Date | null = null;
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const currentRevision = async () =>
    (await db.select({ revision: configRevision.revision }).from(configRevision))[0]?.revision ??
    0n;

  /** Reads everything again; the revision first, so a change committed meanwhile reloads later. */
  async function loadOnce(): Promise<void> {
    const seen = await currentRevision();
    const rows = await db
      .select({
        id: configValues.id,
        key: configValues.key,
        scope: configValues.scope,
        value: configValues.value,
        validFrom: configValues.validFrom,
        activatedBy: configValues.activatedBy,
        activatedAt: configValues.activatedAt,
      })
      .from(configValues)
      .where(eq(configValues.status, 'active'));
    const next = new Map<string, CachedRow[]>();
    const bad: InvalidRow[] = [];
    for (const row of rows) {
      const definition = registry.get(row.key);
      if (!definition) {
        if (logger) logger.warn({ rowId: row.id, key: row.key }, 'setting row of an unknown key');
        continue;
      }
      const problems = problemsOf(definition.type, row.value);
      if (problems.length > 0) {
        if (logger) logger.error({ rowId: row.id, key: row.key, problems }, 'setting row invalid');
        bad.push({ id: row.id, key: row.key, scope: row.scope, problems });
      }
      // The CHECK holds both for every active row; frozen, as every reader shares it (L6).
      const cached = Object.freeze({
        ...row,
        value: Object.freeze(row.value),
        validFrom: row.validFrom!,
        activatedBy: row.activatedBy!,
        activatedAt: row.activatedAt!,
      });
      next.set(row.key, [...(next.get(row.key) ?? []), cached]);
    }
    byKey = next;
    revision = seen;
    invalid = bad;
    checkedAt = new Date();
  }

  /**
   * One load at a time; a caller arriving while one runs (which may predate its change) waits for
   * one more after it, shared with everyone else who arrives meanwhile.
   */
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

  /** Reloads when another instance has activated or withdrawn something. */
  async function refresh(): Promise<void> {
    if ((await currentRevision()) !== revision) return load();
    checkedAt = new Date();
  }

  return {
    load,
    refresh,
    /** A key's active rows. Reading before the boot's load is a wiring mistake. */
    rowsOf(key: string): readonly CachedRow[] {
      if (!byKey) throw new Error('Settings are read before they were loaded.');
      return byKey.get(key) ?? [];
    },
    /** How current this copy is, and the rows that no longer fit (M4, L5). */
    health() {
      return {
        checkedAt,
        ageMs: checkedAt && Date.now() - checkedAt.getTime(),
        invalid,
      };
    },
    /** Loads (boot fails if it cannot, §7) and starts the periodic check. */
    async start(): Promise<void> {
      await load();
      timer ??= setInterval(() => {
        refresh().catch((err: unknown) => {
          if (logger) logger.error({ err }, 'settings refresh failed');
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

export type SettingsCache = ReturnType<typeof createSettingsCache>;
