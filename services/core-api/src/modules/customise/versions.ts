// Configuration versions and rollback (docs/design/adaptability.md §10.3; R3-38). Every activation
// (one draft, values saved together, an import) records a version in its own transaction, under the
// register's counter lock, so versions are numbered in the order they came into force. Rolling back
// to version N builds drafts, never activations: each item changed since gets a new revision with
// the body in force at N, each commercial setting a new row with N's value (from now; a dated key
// from an hour on, or the start asked for, at least five minutes on, C4). Statutory values are left
// (A8), documents keep what they were made under (A3), and nothing is deleted: the drafts go
// through the usual preview (A6) and second person (A2), each made through its register's own
// drafting step, so its permission and checks apply. Rollbacks go one at a time.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import {
  assertDraftable as assertValueDraftable,
  sameValue,
  scopeProblems,
  valueProblems,
  valueScopeProblems,
  type SettingDefinition,
  type Settings,
  type VersionedValue,
} from '../settings';
import { DATED_LEAD_MS, type ItemActor } from './activation-rules';
import { configItems } from './schema';
import type { Customise, PreparedDraft } from './service';
import {
  followedFallback,
  MAX_ROLLBACK_SPAN,
  restoreTargets,
  rollbackStart,
  statutoryValue,
  versionLabel,
  VERSIONS_PAGE,
  type RollbackSkip,
  type VersionedItem,
  type VersionRecorder,
} from './version-rules';
import { configVersions, type ConfigVersion } from './version-schema';

/** A draft a rollback made. */
export type RollbackDraft =
  | {
      type: 'setting';
      id: string;
      key: string;
      scope: string;
      validFrom: string | null;
      twoPerson: boolean;
    }
  | { type: 'item'; id: string; kind: string; key: string; revision: number; twoPerson: boolean };

/** What a rollback left, and why. */
export interface RollbackLeft {
  type: 'setting' | 'item';
  kind: string | null;
  key: string;
  scope: string | null;
  reason: RollbackSkip;
  note: string;
}

export interface RollbackResult {
  version: { id: string; number: number };
  drafts: RollbackDraft[];
  left: RollbackLeft[];
}

/**
 * The registers' recorder (§10.3): the version's next number under the counter's lock the
 * activation holds, and what it activated. Nothing activated records nothing.
 */
export function createVersionRecorder(clock: Clock): VersionRecorder {
  return async (tx, change) => {
    if (change.values.length + change.items.length === 0) return;
    const [last] = await tx
      .select({ number: sql<number | null>`max(${configVersions.number})::int` })
      .from(configVersions);
    await tx.insert(configVersions).values({
      id: newId('cvr'),
      number: (last?.number ?? 0) + 1,
      label: versionLabel(change),
      source: change.source,
      packageId: change.packageId ?? null,
      settings: [...change.values],
      items: [...change.items],
      createdBy: change.actor.id,
      createdAt: clock.now(),
    });
  };
}

interface ValuePlan {
  key: string;
  scope: string;
  value: unknown;
  validFrom: Date | undefined;
}

interface ItemPlan {
  prepared: PreparedDraft;
  /** The body's hash: an open draft with it is the same restoration. */
  sha256: string;
}

/** A version as the list shows it: its counts, not its entries. */
export type VersionSummaryRow = Omit<ConfigVersion, 'settings' | 'items'> & {
  settingCount: number;
  itemCount: number;
};

const notFound = () => new AppError('NOT_FOUND', 404, 'No such configuration version.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
/** One rollback at a time (a transaction lock): a second sees the first's drafts. */
const ROLLBACK_LOCK = sql`select pg_advisory_xact_lock(hashtext('customise.version.rollback'))`;

/** The planned values of one scope, which stand in for the register's in their groups (§2). */
const batchOf = (plans: readonly ValuePlan[], scope: string): Map<string, unknown> =>
  new Map(plans.filter((p) => p.scope === scope).map((p) => [p.key, p.value]));

const leftValue = (
  v: Pick<ValuePlan, 'key' | 'scope'>,
  reason: RollbackSkip,
  note: string,
): RollbackLeft => ({ type: 'setting', kind: null, key: v.key, scope: v.scope, reason, note });
const leftItem = (
  i: Pick<VersionedItem, 'kind' | 'key'>,
  reason: RollbackSkip,
  note: string,
): RollbackLeft => ({ type: 'item', kind: i.kind, key: i.key, scope: null, reason, note });

const DRAFTED = 'A draft restoring it waits already, under Approvals.';
const OVERRIDE =
  'At that version this scope had no value of its own; a rollback adds none. Its value is set on the setting’s page.';

export function createConfigVersions(deps: {
  db: Db;
  clock: Clock;
  settings: Settings;
  customise: Customise;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, settings, customise } = deps;

  /** The newest version's number; null before any. */
  async function currentNumber(exec: Db | Tx): Promise<number | null> {
    const [last] = await exec
      .select({ number: sql<number | null>`max(${configVersions.number})::int` })
      .from(configVersions);
    return last?.number ?? null;
  }

  /** Whether a draft of this setting scope with this value waits, read in `exec`. */
  async function valueDraftedIn(exec: Db | Tx, plan: ValuePlan): Promise<boolean> {
    const rows = await settings.packageStateIn(exec, [plan.key]);
    return rows.some(
      (r) => r.status === 'draft' && r.scope === plan.scope && sameValue(r.value, plan.value),
    );
  }

  /** Whether a draft of this item with this body waits, read in `exec`. */
  async function itemDraftedIn(
    exec: Db | Tx,
    kind: string,
    key: string,
    sha256: string,
  ): Promise<boolean> {
    const [hit] = await exec
      .select({ id: configItems.id })
      .from(configItems)
      .where(
        and(
          eq(configItems.kind, kind),
          eq(configItems.key, key),
          eq(configItems.status, 'draft'),
          eq(configItems.bodySha256, sha256),
        ),
      )
      .limit(1);
    return hit !== undefined;
  }

  /**
   * Why a setting scope's value at N is not drafted, or null when it is: unknown to this release,
   * statutory (A8), a scope that read another's value then (`override`), a dated key with a later
   * value scheduled after the start, in force already at the instant the draft would start, a
   * draft of it waiting, or a value or start the register would not take now.
   */
  async function valueLeft(
    target: VersionedValue,
    definition: SettingDefinition | undefined,
    context: {
      start: Date;
      now: Date;
      rows: Awaited<ReturnType<Settings['packageStateIn']>>;
      beforeScope: string | null;
    },
  ): Promise<[RollbackSkip, string] | null> {
    if (!definition) return ['unknown', 'This setting is not in this release.'];
    if (statutoryValue(definition)) {
      return ['statutory', 'Statutory values change by a new cited value or a rule pack.'];
    }
    if (target.before === null) return ['unknown', 'No value was read before the change.'];
    if (followedFallback(target.scope, context.beforeScope)) return ['override', OVERRIDE];
    const dated = definition.timing === 'dated';
    const at = dated ? context.start : context.now;
    const own = context.rows.filter((r) => r.key === target.key && r.scope === target.scope);
    const later = own.find(
      (r) => dated && r.status === 'active' && r.validFrom !== null && r.validFrom > at,
    );
    if (later) {
      return [
        'scheduled',
        `A value scheduled from ${later.validFrom!.toISOString()} would follow it; withdraw that one on the setting’s page first.`,
      ];
    }
    const value = target.before.value;
    const [inForce] = await settings.refsIn(db, [definition], at, target.scope);
    if (inForce && sameValue(inForce.value, value)) {
      return ['unchanged', 'The value in force is this version’s already.'];
    }
    if (own.some((r) => r.status === 'draft' && sameValue(r.value, value))) {
      return ['drafted', DRAFTED];
    }
    const problems = [
      ...scopeProblems(definition, target.scope),
      ...valueProblems(definition, value),
      ...valueScopeProblems(definition, target.scope, value),
    ];
    if (problems.length > 0) return ['refused', problems.join('; ')];
    try {
      assertValueDraftable(
        definition,
        { validFrom: dated ? context.start : undefined },
        context.now,
      );
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 422) throw error;
      return ['refused', error.message];
    }
    return null;
  }

  /** Each setting scope's value at N that a rollback drafts; the rest are left with the reason. */
  async function planValues(
    targets: readonly VersionedValue[],
    start: Date,
    now: Date,
    left: RollbackLeft[],
  ): Promise<ValuePlan[]> {
    const byKey = new Map(settings.definitions().map((d) => [d.key, d]));
    const rows = await settings.packageStateIn(db, [...new Set(targets.map((t) => t.key))]);
    const beforeRows = await settings.valuesById(
      db,
      targets.flatMap((t) => (t.before?.rowId ? [t.before.rowId] : [])),
    );
    const scopeOf = new Map(beforeRows.map((r) => [r.id, r.scope]));
    const plans: ValuePlan[] = [];
    for (const target of targets) {
      const definition = byKey.get(target.key);
      const rowId = target.before?.rowId ?? null;
      const beforeScope = rowId ? (scopeOf.get(rowId) ?? null) : null;
      const reason = await valueLeft(target, definition, { start, now, rows, beforeScope });
      if (reason) {
        left.push(leftValue(target, ...reason));
        continue;
      }
      plans.push({
        key: target.key,
        scope: target.scope,
        value: target.before!.value,
        validFrom: definition!.timing === 'dated' ? start : undefined,
      });
    }
    return fitGroups(plans, now, left);
  }

  /**
   * §2: each planned value against its groups, the other planned values of its scope standing in
   * for the register's (so values saved together come back together); one that does not fit is
   * left (`refused`) and the rest are checked again without it.
   */
  function fitGroups(plans: readonly ValuePlan[], now: Date, left: RollbackLeft[]): ValuePlan[] {
    const failing = plans.flatMap((plan) => {
      const problems = settings.groupProblems(
        plan.key,
        plan.scope,
        plan.value,
        plan.validFrom ?? now,
        batchOf(plans, plan.scope),
      );
      return problems.length > 0 ? [{ plan, problems }] : [];
    });
    if (failing.length === 0) return [...plans];
    for (const { plan, problems } of failing) {
      left.push(leftValue(plan, 'refused', problems.join('; ')));
    }
    const failed = new Set(failing.map((f) => f.plan));
    return fitGroups(
      plans.filter((p) => !failed.has(p)),
      now,
      left,
    );
  }

  /**
   * Each item's revision in force at N as a new revision, checked as any draft is (the kind's
   * permission, the body against this release, its drafting checks) before the transaction. A
   * body the register refuses is left with its reason; a permission refused refuses the rollback.
   */
  async function planItems(
    targets: readonly VersionedItem[],
    actor: ItemActor,
    start: Date,
    note: string,
    number: number,
    left: RollbackLeft[],
  ): Promise<ItemPlan[]> {
    const kinds = new Map(customise.kinds().map((k) => [k.kind, k]));
    const plans: ItemPlan[] = [];
    for (const target of targets) {
      const leave = (reason: RollbackSkip, text: string) =>
        left.push(leftItem(target, reason, text));
      const kind = kinds.get(target.kind);
      if (!kind) {
        leave('unknown', 'This kind is not in this release.');
        continue;
      }
      if (kind.statutory) {
        leave('statutory', 'Statutory structure changes by a new cited revision.');
        continue;
      }
      const [current] = await db
        .select({ bodySha256: configItems.bodySha256 })
        .from(configItems)
        .where(
          and(
            eq(configItems.kind, target.kind),
            eq(configItems.key, target.key),
            eq(configItems.status, 'active'),
          ),
        );
      if (target.before === null) {
        if (current) {
          leave('added', `Added after version ${number}; retire it on its page if it should go.`);
        } else {
          leave('unchanged', 'Nothing of it is in force, as at that version.');
        }
        continue;
      }
      const [was] = await db
        .select({ body: configItems.body, bodySha256: configItems.bodySha256 })
        .from(configItems)
        .where(eq(configItems.id, target.before.itemId));
      if (!was) {
        leave('unknown', 'The revision in force then is not in the register.');
        continue;
      }
      if (current?.bodySha256 === was.bodySha256) {
        leave('unchanged', 'The revision in force is this version’s already.');
        continue;
      }
      if (await itemDraftedIn(db, target.kind, target.key, was.bodySha256)) {
        leave('drafted', DRAFTED);
        continue;
      }
      try {
        const prepared = await customise.prepare(
          {
            kind: target.kind,
            key: target.key,
            body: was.body,
            validFrom: kind.dated ? start : undefined,
            note,
          },
          actor,
        );
        plans.push({ prepared, sha256: was.bodySha256 });
      } catch (error) {
        if (!(error instanceof AppError) || error.status !== 422) throw error;
        const problems = (error.details?.problems as string[] | undefined) ?? [error.message];
        leave('refused', problems.join('; '));
      }
    }
    return plans;
  }

  /**
   * The versions after N, counted before any is read whole: refused for the newest version
   * (`VERSION_CURRENT`) and for one more than MAX_ROLLBACK_SPAN back (`ROLLBACK_TOO_FAR`).
   */
  async function laterThan(number: number) {
    const counted = await db
      .select({ number: configVersions.number })
      .from(configVersions)
      .where(gt(configVersions.number, number))
      .limit(MAX_ROLLBACK_SPAN + 1);
    if (counted.length === 0) {
      throw new AppError(
        'VERSION_CURRENT',
        409,
        'This is the version in force; there is nothing to roll back.',
      );
    }
    if (counted.length > MAX_ROLLBACK_SPAN) {
      throw new AppError(
        'ROLLBACK_TOO_FAR',
        422,
        `A rollback reaches back at most ${MAX_ROLLBACK_SPAN} versions.`,
      );
    }
    return db
      .select({ settings: configVersions.settings, items: configVersions.items })
      .from(configVersions)
      .where(gt(configVersions.number, number))
      .orderBy(asc(configVersions.number));
  }

  const nothing = (left: readonly RollbackLeft[]) =>
    new AppError(
      'ROLLBACK_NOTHING',
      409,
      'What this version held is in force already, or cannot be restored by a rollback.',
      { left },
    );

  /**
   * The drafts, made in the caller's transaction under the rollback lock. A value or item a draft
   * restoring it already waits for (another rollback's, made meanwhile) is left as `drafted`.
   */
  async function draftIn(
    tx: Tx,
    plans: { values: readonly ValuePlan[]; items: readonly ItemPlan[] },
    actor: ItemActor,
    note: string,
    left: RollbackLeft[],
  ): Promise<RollbackDraft[]> {
    await tx.execute(ROLLBACK_LOCK);
    const made: RollbackDraft[] = [];
    for (const plan of plans.values) {
      if (await valueDraftedIn(tx, plan)) {
        left.push(leftValue(plan, 'drafted', DRAFTED));
        continue;
      }
      const row = await settings.draftIn(
        tx,
        plan.key,
        {
          scope: plan.scope,
          value: plan.value,
          validFrom: plan.validFrom,
          note,
          batch: batchOf(plans.values, plan.scope),
        },
        actor,
        null,
      );
      made.push({
        type: 'setting',
        id: row.id,
        key: row.key,
        scope: row.scope,
        validFrom: row.validFrom?.toISOString() ?? null,
        twoPerson: row.approval === 'two',
      });
    }
    for (const { prepared, sha256 } of plans.items) {
      const { kind, key } = prepared.input;
      if (await itemDraftedIn(tx, kind, key, sha256)) {
        left.push(leftItem({ kind, key }, 'drafted', DRAFTED));
        continue;
      }
      const row = await customise.draftIn(tx, prepared, actor, null);
      made.push({
        type: 'item',
        id: row.id,
        kind: row.kind,
        key: row.key,
        revision: row.revision,
        twoPerson: row.twoPerson,
      });
    }
    if (made.length === 0) throw nothing(left);
    return made;
  }

  /**
   * §10.3: drafts restoring version N, made in one transaction through each register's own
   * drafting step; never activated here. Refused for the newest version (`VERSION_CURRENT`), one
   * more than MAX_ROLLBACK_SPAN versions back (`ROLLBACK_TOO_FAR`), a start asked for less than
   * five minutes on (`ROLLBACK_START_TOO_SOON`, C4), when nothing is left to restore
   * (`ROLLBACK_NOTHING`, with what was left and why), and when a change made at the same moment
   * clashes with it (`ROLLBACK_CONFLICT`).
   */
  async function rollback(
    id: string,
    actor: ItemActor,
    options: { validFrom?: Date | undefined } = {},
  ): Promise<RollbackResult> {
    const [target] = await db
      .select({ id: configVersions.id, number: configVersions.number })
      .from(configVersions)
      .where(eq(configVersions.id, id));
    if (!target) throw notFound();
    const now = clock.now();
    if (options.validFrom && options.validFrom.getTime() < now.getTime() + DATED_LEAD_MS) {
      throw new AppError(
        'ROLLBACK_START_TOO_SOON',
        422,
        'Dated drafts start at least five minutes from now.',
      );
    }
    const later = await laterThan(target.number);
    const start = rollbackStart(now, options.validFrom);
    const note = `Restores version ${target.number}.`;
    const restore = restoreTargets(later.map((v) => ({ values: v.settings, items: v.items })));
    const left: RollbackLeft[] = [];
    const items = await planItems(restore.items, actor, start, note, target.number, left);
    const values = await planValues(restore.values, start, now, left);
    if (items.length + values.length === 0) throw nothing(left);
    let drafts: RollbackDraft[];
    try {
      drafts = await db.transaction(async (tx) => {
        const made = await draftIn(tx, { values, items }, actor, note, left);
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: actor.id },
            action: 'customise.version.rolled_back',
            aggregate: { type: 'config_version', id: target.id },
            after: {
              number: target.number,
              drafts: made.map((d) => d.id),
              left: left.map(({ type, kind, key, scope, reason }) => ({
                type,
                kind,
                key,
                scope,
                reason,
              })),
            },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        return made;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          'ROLLBACK_CONFLICT',
          409,
          'Something here changed at the same moment; reload and roll back again.',
        );
      }
      throw error;
    }
    return { version: { id: target.id, number: target.number }, drafts, left };
  }

  return {
    /** The newest versions first, a page from `offset`, with their counts, and the newest's. */
    async list(offset = 0): Promise<{
      versions: VersionSummaryRow[];
      more: boolean;
      current: number | null;
    }> {
      const rows = await db
        .select({
          id: configVersions.id,
          number: configVersions.number,
          label: configVersions.label,
          source: configVersions.source,
          packageId: configVersions.packageId,
          createdBy: configVersions.createdBy,
          createdAt: configVersions.createdAt,
          settingCount: sql<number>`jsonb_array_length(${configVersions.settings})::int`,
          itemCount: sql<number>`jsonb_array_length(${configVersions.items})::int`,
        })
        .from(configVersions)
        .orderBy(desc(configVersions.number))
        .offset(offset)
        .limit(VERSIONS_PAGE + 1);
      return {
        versions: rows.slice(0, VERSIONS_PAGE),
        more: rows.length > VERSIONS_PAGE,
        current: await currentNumber(db),
      };
    },
    /** One version whole, and the newest's number. */
    async get(id: string) {
      const [version] = await db.select().from(configVersions).where(eq(configVersions.id, id));
      if (!version) throw notFound();
      return { version, current: await currentNumber(db) };
    },
    rollback,
  };
}

export type ConfigVersions = ReturnType<typeof createConfigVersions>;
