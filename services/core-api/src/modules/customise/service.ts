// The definition register (docs/design/adaptability.md §3, A1–A5, D-ADAPT-2, D-ADAPT-3): structural
// definitions drafted and activated under the ITEM machine, each step audited and announced in its
// transaction and the register's one counter bumped (shared with settings, so every cache
// reloads), and the synchronous reads the kinds' modules call.
import { createHash } from 'node:crypto';
import { ConfigItemActivatedV1, type CONFIG_ITEM_ACTIONS } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { ConfigRevisionCounter } from '../settings';
import {
  assertCurrent,
  assertDraftable,
  assertMayActivate,
  assertMayEdit,
  assertMayReject,
  assertMayWithdraw,
  assertStartsLater,
  isRetireRequest,
  ITEM,
  RETIRE_REQUEST,
  retireNeedsTwo,
  retireRequestBody,
  SYSTEM,
  type ItemActor,
  type ItemStatus,
} from './activation-rules';
import { disablePlan, type ChangedItem, type Disabling, type OpenRow } from './boot-rules';
import { createItemCache } from './cache';
import {
  canonicalJson,
  createKindRegistry,
  keyProblems,
  MAX_BODY_BYTES,
  needsTwo,
  parseBody,
  refusalCode,
  type ItemContext,
  type ItemDependency,
  type ItemKind,
} from './kinds';
import type { PreviewGate } from './preview-gate';
import { itemDraftKey, itemNeedsPreview } from './preview-rules';
import { inForceAt, nextAfter, refOf, type ItemRef, type TimelineRow } from './resolve';
import { configItems, type ConfigItem } from './schema';
import type { VersionedItem, VersionRecorder } from './version-rules';

/**
 * A check a kind's owner adds before a draft of that kind activates, in the activation's
 * transaction (R3-32: a provider instance needs a passed test of that revision). Throws to refuse.
 */
export interface ActivationGuard {
  kind: string;
  check(tx: Tx, row: ConfigItem, now: Date): Promise<void>;
}

export interface ItemInput {
  kind: string;
  key: string;
  body: unknown;
  /** Dated kinds only: when it starts (C4). */
  validFrom?: Date | undefined;
  citation?: string | undefined;
  note?: string | undefined;
}

/** A revision in force, typed by its kind. */
export interface InForceItem<B = unknown> extends ItemRef {
  validFrom: Date;
  body: B;
}

/**
 * A kind's drafting check that reads another module (a template a body names, …): asynchronous,
 * so it runs when a revision is drafted only, never at boot or activation (A5's checks there stay
 * the kind's own, pure `validate`). It sees the author (an automation may set only fields its
 * author may write, R3-28). The problems, in words; none when the body is fine.
 */
export type DraftCheck = (body: unknown, key: string, author: ItemActor) => Promise<string[]>;

/** A revision checked as a draft (`prepare`), ready to be saved in a transaction (`draftIn`). */
export interface PreparedDraft {
  kind: ItemKind;
  input: ItemInput;
  /** The kind's schema output. */
  body: unknown;
}

type Action = (typeof CONFIG_ITEM_ACTIONS)[number];

const LIST_LIMIT = 500;
const HISTORY_LIMIT = 200;
/** A page of the approvals queue. */
export const ITEM_APPROVALS_PAGE = 50;
/** As settings' L1: one author's drafts of one key waiting at once. */
export const MAX_OPEN_ITEM_DRAFTS = 20;

const invalid = (problems: string[]) => {
  const code = refusalCode(problems);
  const message =
    code === 'ITEM_INVALID'
      ? 'That definition does not fit its kind.'
      : problems.find((p) => p.startsWith(`${code}: `))!.slice(code.length + 2);
  return new AppError(code, 422, message, { problems });
};
const notFound = () => new AppError('NOT_FOUND', 404, 'No such definition.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const sha256 = (body: unknown) => createHash('sha256').update(canonicalJson(body)).digest('hex');
const systemActor: ItemActor = { id: SYSTEM, permissions: [] };

export function createCustomise(deps: {
  db: Db;
  clock: Clock;
  /** Every kind this release declares (`defineItemKind`); boot disables items of any other. */
  kinds: readonly ItemKind[];
  /** The register's counter, from settings (D-ADAPT-2). */
  counter: ConfigRevisionCounter;
  /** Drafting checks by kind, wired by the app over other modules (`DraftCheck`). */
  draftChecks?: Readonly<Record<string, DraftCheck>> | undefined;
  /** A6 (§10.2): the fresh preview of a draft; unset (tools, unit tests), none is asked for. */
  previewGate?: PreviewGate | undefined;
  /** Checks a kind's owner adds before its drafts activate. */
  guards?: readonly ActivationGuard[] | undefined;
  /** Configuration versions (§10.3): unset (tools, unit tests), none is recorded. */
  versions?: VersionRecorder | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, counter, logger } = deps;
  const kinds = createKindRegistry(deps.kinds);
  // A kind with bodies larger than the default (translation packs) keeps only the bodies in force
  // in memory; its superseded ones are read on demand. Small kinds keep their history, so a
  // document's pinned revision (A3) and a dated kind's past revision are read synchronously.
  const cache = createItemCache({
    db,
    counter,
    clock,
    keepsHistory: (name) => (kinds.get(name)?.maxBodyBytes ?? MAX_BODY_BYTES) <= MAX_BODY_BYTES,
    logger,
  });

  const kindOf = (name: string): ItemKind => {
    const kind = kinds.get(name);
    if (!kind) throw invalid([`${name} is not a kind of definition in this release`]);
    return kind;
  };

  /** Whether an item of `kind` names the kind and key (`dependsOn`, given its own key). */
  const names = (k: ItemKind, body: unknown, itemKey: string, kind: string, key: string) => {
    const parsed = parseBody(k, body);
    return (
      parsed.ok &&
      (k.dependsOn?.(parsed.body, itemKey) ?? []).some((d) => d.kind === kind && d.key === key)
    );
  };
  /** The kinds whose items may name others. */
  const naming = () => [...kinds.values()].filter((k) => k.dependsOn !== undefined);

  /**
   * What `validate` reads for an item's key: the cache's revisions in force now, and `previous`,
   * the newest body ever activated for the key (activation reads it from the table, under the
   * counter's lock).
   */
  const contextFrom = (
    key: string,
    previous: unknown,
    rowsOf: (kind: string, key: string) => readonly TimelineRow[],
    keysOf: (kind: string) => string[],
  ): ItemContext => {
    const now = clock.now();
    return {
      now,
      key,
      inForce: (kind, k) => inForceAt(rowsOf(kind, k), now)?.body ?? null,
      keysInForce: (kind) => keysOf(kind).filter((k) => inForceAt(rowsOf(kind, k), now) !== null),
      previous,
      // A draft or an activation: never an item in force checked again (that is boot's, A5).
      standing: false,
      namedBy: (kind, k) =>
        naming().flatMap((n) =>
          keysOf(n.kind).flatMap((itemKey): ItemDependency[] => {
            const row = inForceAt(rowsOf(n.kind, itemKey), now);
            return row && names(n, row.body, itemKey, kind, k)
              ? [{ kind: n.kind, key: itemKey }]
              : [];
          }),
        ),
    };
  };
  const context = (key: string, previous: unknown): ItemContext =>
    contextFrom(key, previous, cache.rowsOf, cache.keysOf);

  /**
   * Activation's context: the item's own kind read from the table in the caller's transaction,
   * under the counter's lock, so limits across a kind's items (ten filterable fields a record
   * type, …) count what another instance committed before; other kinds from the cache. A kind
   * kept while named (a custom field) reads the kinds that name others from the table too, so a
   * policy another instance has just activated is seen (`namedBy`, ADAPT-2).
   */
  async function contextIn(tx: Tx, kindName: string, key: string): Promise<ItemContext> {
    const named = kinds.get(kindName)?.keptWhileNamed === true;
    const read = [...new Set([kindName, ...(named ? naming().map((k) => k.kind) : [])])];
    const rows = await tx
      .select({
        id: configItems.id,
        kind: configItems.kind,
        key: configItems.key,
        revision: configItems.revision,
        status: configItems.status,
        body: configItems.body,
        validFrom: configItems.validFrom,
        closedAt: configItems.closedAt,
      })
      .from(configItems)
      .where(and(inArray(configItems.kind, read), isNotNull(configItems.activatedAt)));
    const byKind = new Map(read.map((k) => [k, new Map<string, TimelineRow[]>()]));
    for (const row of rows) {
      const byKey = byKind.get(row.kind)!;
      byKey.set(row.key, [...(byKey.get(row.key) ?? []), { ...row, validFrom: row.validFrom! }]);
    }
    return contextFrom(
      key,
      await lastActivatedBodyIn(tx, kindName, key),
      (kind, k) => byKind.get(kind)?.get(k) ?? (byKind.has(kind) ? [] : cache.rowsOf(kind, k)),
      (kind) => {
        const own = byKind.get(kind);
        return own ? [...own.keys()] : cache.keysOf(kind);
      },
    );
  }

  /**
   * The newest body the cache holds for a kind and key: the one that started last (each
   * activation starts after the revision before it). A draft's early check; activation reads the
   * table.
   */
  const cachedPrevious = (kind: string, key: string): unknown => {
    // Before the instance's first load there is nothing to compare with: activation still reads
    // the table, so a draft taken then is only checked a little later.
    if (!cache.isLoaded()) return null;
    let newest: { validFrom: Date; body: unknown } | null = null;
    for (const row of cache.rowsOf(kind, key)) {
      if (!newest || row.validFrom > newest.validFrom) newest = row;
    }
    return newest?.body ?? null;
  };

  const audit = (
    tx: Tx,
    actor: ItemActor,
    action: string,
    row: ConfigItem,
    before?: unknown,
    /** A retirement's request and requester, or the revision a request retires. */
    extra?: Record<string, unknown>,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor.id === SYSTEM ? { type: 'system' } : { type: 'staff', id: actor.id },
        action: `customise.item.${action}`,
        aggregate: { type: 'config_item', id: row.id },
        ...(before === undefined ? {} : { before }),
        // Never the body (A7 keeps secrets out of it anyway): its hash identifies it.
        after: {
          kind: row.kind,
          key: row.key,
          revision: row.revision,
          status: row.status,
          bodySha256: row.bodySha256,
          validFrom: row.validFrom?.toISOString() ?? null,
          ...(row.disabledReason ? { reason: row.disabledReason } : {}),
          ...(row.previewId ? { previewId: row.previewId } : {}),
          ...extra,
        },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const announce = (tx: Tx, row: ConfigItem, action: Action, actor: ItemActor) =>
    enqueueEvent(
      tx,
      ConfigItemActivatedV1,
      {
        data: {
          kind: row.kind,
          key: row.key,
          itemId: row.id,
          revision: row.revision,
          action,
          validFrom: action === 'activated' ? row.validFrom!.toISOString() : null,
        },
        producer: 'core-api',
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * §10.3: a configuration version of what this transaction activated or retired by itself (a
   * package records one version for all its items).
   */
  async function recordIn(tx: Tx, actor: ItemActor, item: VersionedItem): Promise<void> {
    if (!deps.versions) return;
    await deps.versions(tx, { source: 'draft', actor, values: [], items: [item] });
  }

  /** Runs a change and reloads this instance's copy at once (C9); a clash answers 409. */
  async function change<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    let result: T;
    try {
      result = await db.transaction(work);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          'ITEM_CONFLICT',
          409,
          'Someone changed this definition at the same moment; reload and try again.',
        );
      }
      throw error;
    }
    try {
      await cache.load();
    } catch (err) {
      // Committed: the periodic check reloads once the database answers again.
      if (logger) logger.error({ err }, 'definitions reload after a change failed');
    }
    return result;
  }

  async function locked(tx: Tx, id: string): Promise<ConfigItem> {
    const [row] = await tx.select().from(configItems).where(eq(configItems.id, id)).for('update');
    if (!row) throw notFound();
    return row;
  }

  /**
   * The kind and key's active revision, read in the transaction; locked when `lock` (after the
   * counter's lock only, so two changes never wait on each other in turn).
   */
  async function activeIn(
    tx: Tx,
    kind: string,
    key: string,
    lock: boolean,
  ): Promise<ConfigItem | null> {
    const query = tx
      .select()
      .from(configItems)
      .where(
        and(eq(configItems.kind, kind), eq(configItems.key, key), eq(configItems.status, 'active')),
      );
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  /**
   * D-ADAPT-3's `previous`: the newest body ever activated for the kind and key, whether active,
   * superseded, retired or disabled since, so retiring a revision and drafting again is compared
   * with what was in force, not with nothing (a two-person rule is not bypassed that way).
   */
  async function lastActivatedBodyIn(tx: Tx, kind: string, key: string): Promise<unknown> {
    const [row] = await tx
      .select({ body: configItems.body })
      .from(configItems)
      .where(
        and(
          eq(configItems.kind, kind),
          eq(configItems.key, key),
          isNotNull(configItems.activatedAt),
        ),
      )
      .orderBy(desc(configItems.activatedAt), desc(configItems.revision))
      .limit(1);
    return row?.body ?? null;
  }

  /**
   * D-ADAPT-3 against the newest activated body, read by the kind's schema: one an earlier release
   * shaped that no longer parses cannot say what the change drops, so it takes two people.
   */
  function twoPersonIn(kind: ItemKind, body: unknown, previous: unknown): boolean {
    if (previous === null) return needsTwo(kind, body, null);
    const parsed = parseBody(kind, previous);
    return parsed.ok ? needsTwo(kind, body, parsed.body) : true;
  }

  const decided = () =>
    new AppError('INVALID_TRANSITION', 409, 'This draft has already been decided.');

  /**
   * A5 in the caller's transaction, under the counter's lock: open rows the release no longer
   * takes are disabled. At boot (`'boot'`) every open row is checked and rows of kinds this
   * instance does not know are disabled; after an activation or a retirement only the active rows
   * naming the changed item, in turn, are checked, so an instance of another release in a rolling
   * deploy never disables items shaped for its own. Nothing is locked to read: active rows change
   * only under the counter's lock, and a draft decided meanwhile is skipped by the update's guard.
   */
  async function sweepIn(tx: Tx, scope: 'boot' | ChangedItem): Promise<Disabling[]> {
    const open = await tx
      .select({
        id: configItems.id,
        kind: configItems.kind,
        key: configItems.key,
        status: configItems.status,
        body: configItems.body,
      })
      .from(configItems)
      .where(inArray(configItems.status, ['active', 'draft']));
    const now = clock.now();
    const plan = disablePlan(
      open as OpenRow[],
      kinds,
      now,
      scope === 'boot' ? { unknownKinds: 'disable' } : { unknownKinds: 'keep', changed: scope },
    );
    for (const { id, reason } of plan) {
      const [disabled] = await tx
        .update(configItems)
        .set({ status: 'disabled', disabledReason: reason, closedBy: SYSTEM, closedAt: now })
        .where(and(eq(configItems.id, id), inArray(configItems.status, ['active', 'draft'])))
        .returning();
      if (!disabled) continue;
      const was = open.find((r) => r.id === id)!.status;
      await audit(tx, systemActor, 'disabled', disabled, { status: was });
      if (was === 'active') await announce(tx, disabled, 'disabled', systemActor);
      if (logger) logger.warn({ itemId: id, kind: disabled.kind, reason }, 'definition disabled');
    }
    return plan;
  }

  /**
   * §3: draft → active, superseding the revision before, in the caller's transaction. The
   * counter's lock is taken first (by the caller when it has locked a row already), so changes go
   * one at a time until commit and never wait on each other in turn. With what a configuration
   * version keeps of it (§10.3), which the caller records.
   */
  async function activateIn(
    tx: Tx,
    row: ConfigItem,
    actor: ItemActor,
    counted = false,
    /** The preview it is activated after (A6); null when none was needed. */
    previewId: string | null = null,
  ): Promise<{ active: ConfigItem; versioned: VersionedItem }> {
    if (!counted) await counter.bumpRevisionIn(tx);
    const kind = kindOf(row.kind);
    // A retire request never comes into force (`confirmRetireIn` decides it).
    if (isRetireRequest(row.body)) throw invalid([`${RETIRE_REQUEST} retires; it is no body`]);
    const now = clock.now();
    const parsed = parseBody(kind, row.body);
    const problems = parsed.ok
      ? (kind.validate?.(parsed.body, await contextIn(tx, row.kind, row.key)) ?? [])
      : parsed.problems;
    if (problems.length > 0) throw invalid(problems);
    if (parsed.ok) await assertDependenciesIn(tx, kind, parsed.body, row.key);
    for (const guard of deps.guards ?? []) {
      if (guard.kind === row.kind) await guard.check(tx, row, now);
    }
    const current = await activeIn(tx, row.kind, row.key, true);
    assertCurrent(row, current);
    let validFrom: Date;
    if (kind.dated) {
      assertStartsLater(row.validFrom, now);
      if (current?.validFrom && row.validFrom! <= current.validFrom) {
        throw new AppError(
          'ITEM_DATE_ORDER',
          409,
          'A new revision starts after the one before it; choose a later start.',
        );
      }
      validFrom = row.validFrom!;
    } else {
      // In force now, or just after the revision before (another instance's clock ahead).
      const after = current?.validFrom ? current.validFrom.getTime() + 1 : 0;
      validFrom = new Date(Math.max(now.getTime(), after));
    }
    if (current) {
      const [superseded] = await tx
        .update(configItems)
        .set({ status: 'superseded', closedBy: actor.id, closedAt: now })
        .where(and(eq(configItems.id, current.id), eq(configItems.status, 'active')))
        .returning();
      await audit(tx, actor, 'superseded', superseded!, { status: 'active' });
    }
    const [active] = await tx
      .update(configItems)
      .set({
        status: 'active',
        validFrom,
        activatedBy: actor.id,
        activatedAt: now,
        ...(previewId ? { previewId } : {}),
      })
      .where(and(eq(configItems.id, row.id), eq(configItems.status, 'draft')))
      .returning();
    if (!active) throw decided();
    await audit(tx, actor, 'activated', active, { status: row.status });
    await announce(tx, active, 'activated', actor);
    // A5 "on activation": an item naming this one that no longer fits goes with the reason.
    await sweepIn(tx, { kind: active.kind, key: active.key });
    return {
      active,
      versioned: {
        itemId: active.id,
        kind: active.kind,
        key: active.key,
        revision: active.revision,
        action: 'activated',
        before: current ? { itemId: current.id, revision: current.revision } : null,
      },
    };
  }

  /**
   * A6: a second person's activation of a money, tax, policy or approval revision needs a fresh
   * preview of it (checked after who may activate it); its id, or null when none is needed.
   */
  async function previewOf(tx: Tx, kind: ItemKind, row: ConfigItem): Promise<string | null> {
    if (!deps.previewGate || !itemNeedsPreview(kind, row)) return null;
    return deps.previewGate(tx, itemDraftKey(row.id));
  }

  /** Each item the body names is active, read in the transaction (the copy may be behind). */
  async function assertDependenciesIn(
    tx: Tx,
    kind: ItemKind,
    body: unknown,
    key: string,
  ): Promise<void> {
    const named = kind.dependsOn?.(body, key) ?? [];
    const missing: string[] = [];
    for (const d of named) {
      const [hit] = await tx
        .select({ id: configItems.id })
        .from(configItems)
        .where(
          and(
            eq(configItems.kind, d.kind),
            eq(configItems.key, d.key),
            eq(configItems.status, 'active'),
          ),
        )
        .limit(1);
      if (!hit) missing.push(`${d.kind} "${d.key}"`);
    }
    if (missing.length > 0) {
      throw new AppError(
        'ITEM_DEPENDENCY_MISSING',
        409,
        `This definition names ${missing.join(', ')}, which is not in force.`,
        { missing },
      );
    }
  }

  /**
   * The items in force that name a kind and key, read in the transaction under the counter's
   * lock (only rows of the kinds that name anything are read).
   */
  async function namersIn(tx: Tx, kind: string, key: string): Promise<ItemDependency[]> {
    const kindsNaming = naming().map((k) => k.kind);
    if (kindsNaming.length === 0) return [];
    const rows = await tx
      .select({ kind: configItems.kind, key: configItems.key, body: configItems.body })
      .from(configItems)
      .where(and(eq(configItems.status, 'active'), inArray(configItems.kind, kindsNaming)));
    return rows.flatMap((r) =>
      names(kinds.get(r.kind)!, r.body, r.key, kind, key) ? [{ kind: r.kind, key: r.key }] : [],
    );
  }

  /**
   * R3-11 ADAPT-1: an item of a kind kept while named (a custom field) is not retired while an
   * item in force names it; retiring it would quietly change or disable what reads it (A5).
   */
  async function assertNotNamedIn(tx: Tx, kind: ItemKind, row: ConfigItem): Promise<void> {
    if (!kind.keptWhileNamed) return;
    const usedBy = await namersIn(tx, row.kind, row.key);
    if (usedBy.length === 0) return;
    throw new AppError(
      'ITEM_IN_USE',
      409,
      `${usedBy.map((d) => `${d.kind} "${d.key}"`).join(', ')} reads this; change or retire that first.`,
      { usedBy },
    );
  }

  /**
   * §3: the revision in force retired (no revision in force, the shipped default applies),
   * announced as `retired`, and the items naming it checked again (A5).
   */
  async function retireIn(
    tx: Tx,
    row: ConfigItem,
    actor: ItemActor,
    extra?: Record<string, unknown>,
  ): Promise<ConfigItem> {
    const [retired] = await tx
      .update(configItems)
      .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
      .where(and(eq(configItems.id, row.id), eq(configItems.status, 'active')))
      .returning();
    if (!retired) throw decided();
    await audit(tx, actor, 'retired', retired, { status: 'active' }, extra);
    await announce(tx, retired, 'retired', actor);
    await sweepIn(tx, { kind: row.kind, key: row.key });
    // §10.3: no revision in force after it; a rollback past it restores the one retired.
    const at = { itemId: retired.id, revision: retired.revision };
    await recordIn(tx, actor, {
      ...at,
      kind: retired.kind,
      key: retired.key,
      action: 'retired',
      before: at,
    });
    return retired;
  }

  /**
   * R3-11 ADAPT-1: retiring a revision that took two people (`retireNeedsTwo`) is asked for here
   * and confirmed by another holder of `config:activate`: a retire request, a two-person draft
   * over the revision in force (A1). One waits per revision; asking again answers it.
   */
  async function requestRetireIn(tx: Tx, row: ConfigItem, actor: ItemActor): Promise<ConfigItem> {
    const [waiting] = await tx
      .select()
      .from(configItems)
      .where(
        and(
          eq(configItems.kind, row.kind),
          eq(configItems.key, row.key),
          eq(configItems.status, 'draft'),
          eq(configItems.baseRevision, row.revision),
          sql`${configItems.body} ? ${RETIRE_REQUEST}::text`,
        ),
      )
      .limit(1);
    if (waiting) return waiting;
    const [latest] = await tx
      .select({ revision: sql<number | null>`max(${configItems.revision})::int` })
      .from(configItems)
      .where(and(eq(configItems.kind, row.kind), eq(configItems.key, row.key)));
    const body = retireRequestBody(row.revision);
    const [request] = await tx
      .insert(configItems)
      .values({
        id: newId('cfi'),
        kind: row.kind,
        key: row.key,
        revision: (latest?.revision ?? 0) + 1,
        baseRevision: row.revision,
        body,
        bodySha256: sha256(body),
        status: 'draft',
        twoPerson: true,
        validFrom: null,
        citation: null,
        note: `Retires revision ${row.revision}.`,
        createdBy: actor.id,
        createdAt: clock.now(),
      })
      .returning();
    await audit(tx, actor, 'retire_requested', request!, undefined, { retires: row.revision });
    return request!;
  }

  /**
   * R3-11 ADAPT-1: a second person activates a retire request: the revision it names is retired
   * if it is still the one in force (A1, `ITEM_STALE` otherwise) and may still be retired, and the
   * request closes with it (withdrawn by the one who confirmed).
   */
  async function confirmRetireIn(
    tx: Tx,
    kind: ItemKind,
    request: ConfigItem,
    actor: ItemActor,
  ): Promise<ConfigItem> {
    const current = await activeIn(tx, request.kind, request.key, true);
    assertCurrent(request, current);
    if (!current) throw decided();
    assertMayWithdraw(kind, current, actor, clock.now());
    await assertNotNamedIn(tx, kind, current);
    await retireIn(tx, current, actor, { request: request.id, requestedBy: request.createdBy });
    const [closed] = await tx
      .update(configItems)
      .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
      .where(and(eq(configItems.id, request.id), eq(configItems.status, 'draft')))
      .returning();
    if (!closed) throw decided();
    await audit(
      tx,
      actor,
      'retire_confirmed',
      closed,
      { status: 'draft' },
      { retired: current.id },
    );
    return closed;
  }

  /**
   * A revision as the synchronous readers hand it out. Its body is held: a large kind's revision
   * in force, scheduled or newest always is; one superseded is read with `inForceItemLoaded`.
   */
  const inForceItem = <B>(row: TimelineRow): InForceItem<B> => {
    if (!cache.holds(row.id)) {
      throw new Error(
        `${row.kind} "${row.key}" revision ${row.revision} is not held in memory; read it asynchronously.`,
      );
    }
    return { ...refOf(row), validFrom: row.validFrom, body: row.body as B };
  };

  /** A revision with its body, read from the database when it is not held. */
  const inForceItemLoaded = async <B>(row: TimelineRow): Promise<InForceItem<B>> => ({
    ...refOf(row),
    validFrom: row.validFrom,
    body: (cache.holds(row.id) ? row.body : await cache.bodyOf(row.id)) as B,
  });

  /** Every key of a kind with a revision in force at `at`. */
  const inForceOf = (kind: string, at: Date): InForceItem[] =>
    cache
      .keysOf(kind)
      .sort()
      .flatMap((key) => {
        const row = inForceAt(cache.rowsOf(kind, key), at);
        return row ? [inForceItem(row)] : [];
      });

  /**
   * A5: every active item whose kind this release lacks, whose body no longer fits, or that names
   * an item no longer in force, and every draft of a missing kind, disabled with the reason by the
   * system. Boot runs it; it changes nothing when there is nothing to do.
   */
  async function disableUnavailable(): Promise<Disabling[]> {
    const open = await db
      .select({
        id: configItems.id,
        kind: configItems.kind,
        key: configItems.key,
        status: configItems.status,
        body: configItems.body,
      })
      .from(configItems)
      .where(inArray(configItems.status, ['active', 'draft']));
    if (disablePlan(open as OpenRow[], kinds, clock.now()).length === 0) return [];
    return change(async (tx) => {
      await counter.bumpRevisionIn(tx);
      return sweepIn(tx, 'boot');
    });
  }

  /**
   * §3: a revision checked as a draft is (the author's permission, the key, the body, the kind's
   * checks and its drafting checks), before any transaction, so a drafting check that reads
   * another module never waits on a lock.
   */
  async function prepare(input: ItemInput, actor: ItemActor): Promise<PreparedDraft> {
    const kind = kindOf(input.kind);
    assertMayEdit(kind, actor);
    const parsed = parseBody(kind, input.body);
    const previous = cachedPrevious(input.kind, input.key);
    const problems = [
      ...keyProblems(kind, input.key, parsed.ok ? parsed.body : undefined),
      ...(parsed.ok
        ? (kind.validate?.(parsed.body, context(input.key, previous)) ?? [])
        : parsed.problems),
    ];
    if (problems.length > 0 || !parsed.ok) throw invalid(problems);
    // A retire request is made by retiring (ADAPT-1), never drafted as a body.
    if (isRetireRequest(parsed.body)) throw invalid([`${RETIRE_REQUEST} is not a body member`]);
    const drafting = (await deps.draftChecks?.[kind.kind]?.(parsed.body, input.key, actor)) ?? [];
    if (drafting.length > 0) throw invalid(drafting);
    assertDraftable(kind, input, clock.now());
    return { kind, input, body: parsed.body };
  }

  /**
   * A prepared revision saved as a draft in the caller's transaction, over the revision active
   * now (its `base_revision`), audited; `packageId` names the configuration import that drafted
   * it (§10.1). Never activated here.
   */
  async function insertDraftIn(
    tx: Tx,
    prepared: PreparedDraft,
    actor: ItemActor,
    packageId: string | null,
  ): Promise<ConfigItem> {
    const { kind, input, body } = prepared;
    const [latest] = await tx
      .select({ revision: sql<number | null>`max(${configItems.revision})::int` })
      .from(configItems)
      .where(and(eq(configItems.kind, input.kind), eq(configItems.key, input.key)));
    const current = await activeIn(tx, input.kind, input.key, false);
    const two = twoPersonIn(kind, body, await lastActivatedBodyIn(tx, input.kind, input.key));
    const [draft] = await tx
      .insert(configItems)
      .values({
        id: newId('cfi'),
        kind: input.kind,
        key: input.key,
        revision: (latest?.revision ?? 0) + 1,
        baseRevision: current?.revision ?? null,
        body,
        bodySha256: sha256(body),
        status: 'draft',
        twoPerson: two,
        validFrom: input.validFrom ?? null,
        citation: input.citation?.trim() || null,
        note: input.note?.trim() || null,
        createdBy: actor.id,
        createdAt: clock.now(),
        packageId,
      })
      .returning();
    await audit(tx, actor, 'drafted', draft!);
    return draft!;
  }

  /** One key's revision in force at `at` (default now); null: the shipped default applies. */
  function itemAt<S extends z.ZodType>(
    kind: ItemKind<S>,
    key: string,
    at?: Date,
  ): InForceItem<z.output<S>> | null {
    kindOf(kind.kind);
    const row = inForceAt(cache.rowsOf(kind.kind, key), at ?? clock.now());
    return row ? inForceItem<z.output<S>>(row) : null;
  }

  return {
    /** Loads the register, disables what the release no longer takes (A5), keeps it current. */
    async start(): Promise<Disabling[]> {
      await cache.start();
      return disableUnavailable();
    },
    stop: () => cache.stop(),
    /** Reads the register again now: tests, and after a bulk change. */
    reload: () => cache.load(),
    /** Reloads when the counter moved (another instance, or settings). */
    refresh: () => cache.refresh(),
    health: () => cache.health(),

    disableUnavailable,

    // ---- Reads (§3) -----------------------------------------------------------------------

    /** Every item of a kind in force at `at` (default now), typed by its schema. */
    active<S extends z.ZodType>(kind: ItemKind<S>, at?: Date): InForceItem<z.output<S>>[] {
      kindOf(kind.kind);
      return inForceOf(kind.kind, at ?? clock.now()) as InForceItem<z.output<S>>[];
    },

    at: itemAt,

    /** A3: what a document keeps of the revision it is made under; null when none is in force. */
    ref(kind: ItemKind, key: string, at?: Date): ItemRef | null {
      const item = itemAt(kind, key, at);
      return (
        item && { kind: item.kind, key: item.key, itemId: item.itemId, revision: item.revision }
      );
    },

    /**
     * A3: the revision a document was made under, whatever is in force now; null for a ref that
     * names no activated revision of that kind and key.
     */
    pinned<S extends z.ZodType>(kind: ItemKind<S>, ref: ItemRef): InForceItem<z.output<S>> | null {
      const row = cache.byId(ref.itemId);
      if (!row || row.kind !== kind.kind || row.key !== ref.key || row.revision !== ref.revision) {
        return null;
      }
      return inForceItem<z.output<S>>(row);
    },

    /**
     * §3, for `GET /internal/customise/items`: each known kind's items in force at `at`, with a
     * dated item's next revision; kinds this release does not know are listed, not refused.
     */
    async forServices(kindNames: readonly string[], at?: Date) {
      const instant = at ?? clock.now();
      const known = kindNames.filter((k) => kinds.has(k));
      const items: (InForceItem & { next?: InForceItem })[] = [];
      for (const kind of known) {
        for (const key of cache.keysOf(kind).sort()) {
          const rows = cache.rowsOf(kind, key);
          const row = inForceAt(rows, instant);
          if (!row) continue;
          // A past instant may name a large kind's superseded revision: read on demand.
          const item = await inForceItemLoaded(row);
          const next = nextAfter(rows, instant);
          items.push(next ? { ...item, next: await inForceItemLoaded(next) } : item);
        }
      }
      return { items, unknown: kindNames.filter((k) => !kinds.has(k)) };
    },

    // ---- The console (§3) -----------------------------------------------------------------

    /** Every kind this release declares. */
    kinds: (): ItemKind[] => [...kinds.values()],

    /** Rows that are not history: drafts, active and disabled, by kind and status. */
    async list(filter: { kind?: string | undefined; status?: ItemStatus | undefined }) {
      const statuses: ItemStatus[] = filter.status
        ? [filter.status]
        : ['draft', 'active', 'disabled'];
      return db
        .select()
        .from(configItems)
        .where(
          and(
            filter.kind ? eq(configItems.kind, filter.kind) : undefined,
            inArray(configItems.status, statuses),
          ),
        )
        .orderBy(asc(configItems.kind), asc(configItems.key), desc(configItems.revision))
        .limit(LIST_LIMIT);
    },

    /** Every revision of a key, newest first. */
    history: (kind: string, key: string) =>
      db
        .select()
        .from(configItems)
        .where(and(eq(configItems.kind, kind), eq(configItems.key, key)))
        .orderBy(desc(configItems.revision))
        .limit(HISTORY_LIMIT),

    /** Drafts waiting for a decision, oldest first, a page from `offset`. */
    async approvals(offset = 0) {
      const drafts = await db
        .select()
        .from(configItems)
        .where(eq(configItems.status, 'draft'))
        .orderBy(asc(configItems.createdAt), asc(configItems.id))
        .offset(offset)
        .limit(ITEM_APPROVALS_PAGE + 1);
      return {
        drafts: drafts.slice(0, ITEM_APPROVALS_PAGE),
        more: drafts.length > ITEM_APPROVALS_PAGE,
      };
    },

    /**
     * §3: a new revision. Validated by its kind; a one-person revision is active at once, a
     * two-person one waits as a draft for a second person (A2).
     */
    async create(input: ItemInput, actor: ItemActor): Promise<ConfigItem> {
      const prepared = await prepare(input, actor);
      return change(async (tx) => {
        const [open] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(configItems)
          .where(
            and(
              eq(configItems.kind, input.kind),
              eq(configItems.key, input.key),
              eq(configItems.createdBy, actor.id),
              eq(configItems.status, 'draft'),
            ),
          );
        if ((open?.count ?? 0) >= MAX_OPEN_ITEM_DRAFTS) {
          throw new AppError(
            'ITEM_DRAFTS_LIMIT',
            409,
            `You have ${MAX_OPEN_ITEM_DRAFTS} drafts of this definition waiting; withdraw one first.`,
          );
        }
        const draft = await insertDraftIn(tx, prepared, actor, null);
        if (draft.twoPerson) return draft;
        const { active, versioned } = await activateIn(tx, draft, actor);
        await recordIn(tx, actor, versioned);
        return active;
      });
    },

    // ---- Configuration packages (§10.1, R3-36): the register's steps in a package's
    // transaction. The package checks its own rules; each item keeps the register's (A1, A2, A5).

    /** A body checked as a draft would be, without saving it: an import's view of its item. */
    check(input: { kind: string; key: string; body: unknown }): {
      problems: string[];
      twoPerson: boolean | null;
    } {
      const kind = kinds.get(input.kind);
      if (!kind) {
        return {
          problems: [`${input.kind} is not a kind of definition in this release`],
          twoPerson: null,
        };
      }
      const parsed = parseBody(kind, input.body);
      if (!parsed.ok) return { problems: parsed.problems, twoPerson: null };
      const previous = cachedPrevious(input.kind, input.key);
      const problems = [
        ...keyProblems(kind, input.key, parsed.body),
        ...(kind.validate?.(parsed.body, context(input.key, previous)) ?? []),
      ];
      return { problems, twoPerson: twoPersonIn(kind, parsed.body, previous) };
    },

    /** A package's revision checked as a draft (permission, key, body, drafting checks). */
    prepare,

    /**
     * A prepared revision saved as a draft in the caller's transaction: an import's (`packageId`)
     * or a rollback's (null, §10.3).
     */
    draftIn: (tx: Tx, prepared: PreparedDraft, actor: ItemActor, packageId: string | null) =>
      insertDraftIn(tx, prepared, actor, packageId),

    /**
     * A package's draft activated in the caller's transaction, as `activate` does (A2: a two-person
     * revision by someone other than its author; A6: after a fresh preview where its kind asks).
     * The caller has taken the counter's lock first, and records one version for the package.
     */
    async activateDraftIn(
      tx: Tx,
      id: string,
      actor: ItemActor,
    ): Promise<{ active: ConfigItem; versioned: VersionedItem }> {
      const row = await locked(tx, id);
      const kind = kinds.get(row.kind);
      if (!kind) throw new AppError('ITEM_KIND_UNKNOWN', 409, 'This kind is not in this release.');
      assertMayActivate(kind, row, actor);
      return activateIn(tx, row, actor, true, await previewOf(tx, kind, row));
    },

    /**
     * An import's own draft taken back when its item is excluded or the import discarded: by the
     * person deciding the import, not only the draft's author. A draft decided meanwhile is left.
     */
    async withdrawDraftIn(tx: Tx, id: string, actor: ItemActor, packageId: string): Promise<void> {
      const [row] = await tx
        .select()
        .from(configItems)
        .where(and(eq(configItems.id, id), eq(configItems.packageId, packageId)))
        .for('update');
      if (!row || row.status !== 'draft') return;
      const [withdrawn] = await tx
        .update(configItems)
        .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
        .where(and(eq(configItems.id, id), eq(configItems.status, 'draft')))
        .returning();
      if (withdrawn) await audit(tx, actor, 'withdrawn', withdrawn, { status: 'draft' });
    },

    /**
     * A2: a draft becomes active; a two-person one by someone other than its author, and a money,
     * tax, policy or approval revision after a fresh preview of it (A6). A retire request
     * (ADAPT-1) retires the revision it names instead, and closes.
     */
    activate: (id: string, actor: ItemActor) =>
      change(async (tx) => {
        // The counter before the row, as every change that may touch an active row.
        await counter.bumpRevisionIn(tx);
        const row = await locked(tx, id);
        const kind = kinds.get(row.kind);
        if (!kind)
          throw new AppError('ITEM_KIND_UNKNOWN', 409, 'This kind is not in this release.');
        assertMayActivate(kind, row, actor);
        if (isRetireRequest(row.body)) return confirmRetireIn(tx, kind, row, actor);
        const { active, versioned } = await activateIn(
          tx,
          row,
          actor,
          true,
          await previewOf(tx, kind, row),
        );
        await recordIn(tx, actor, versioned);
        return active;
      }),

    /** §3: a draft is turned down. */
    reject: (id: string, actor: ItemActor) =>
      change(async (tx) => {
        const row = await locked(tx, id);
        ITEM.assert(row.status, 'rejected');
        const kind = kinds.get(row.kind);
        if (!kind)
          throw new AppError('ITEM_KIND_UNKNOWN', 409, 'This kind is not in this release.');
        assertMayReject(kind, row, actor);
        const [rejected] = await tx
          .update(configItems)
          .set({ status: 'rejected', closedBy: actor.id, closedAt: clock.now() })
          .where(eq(configItems.id, id))
          .returning();
        await audit(tx, actor, 'rejected', rejected!, { status: row.status });
        return rejected!;
      }),

    /**
     * A draft withdrawn by its author; an active revision retired (no revision in force, the
     * shipped default applies), announced as `retired`. Retiring a revision that took two people
     * answers a retire request (a draft) for a second person instead (ADAPT-1); a custom field an
     * item in force reads is not retired.
     */
    withdraw: (id: string, actor: ItemActor) =>
      change(async (tx) => {
        // The counter before the row: retiring changes an active row (a draft's is harmless).
        await counter.bumpRevisionIn(tx);
        const row = await locked(tx, id);
        const kind = kinds.get(row.kind);
        assertMayWithdraw(kind, row, actor, clock.now());
        if (row.status === 'active') {
          await assertNotNamedIn(tx, kind!, row);
          return retireNeedsTwo(kind!, row)
            ? requestRetireIn(tx, row, actor)
            : retireIn(tx, row, actor);
        }
        const [withdrawn] = await tx
          .update(configItems)
          .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
          .where(eq(configItems.id, id))
          .returning();
        await audit(tx, actor, 'withdrawn', withdrawn!, { status: row.status });
        return withdrawn!;
      }),

    /** One revision by id, any status. */
    async item(id: string): Promise<ConfigItem> {
      const [row] = await db.select().from(configItems).where(eq(configItems.id, id));
      if (!row) throw notFound();
      return row;
    },
  };
}

export type Customise = ReturnType<typeof createCustomise>;
/** What a kind's module reads (§3): items in force, a document's ref, a pinned revision. */
export type CustomiseReader = Pick<Customise, 'active' | 'at' | 'ref' | 'pinned'>;
