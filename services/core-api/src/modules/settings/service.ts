// Settings (docs/design/configuration.md): the register's values, drafted and activated under the
// D33 lifecycle (§3), each step audited in its transaction (C8), and the synchronous read every
// module calls instead of its old constant (§6).
import { ConfigSettingActivatedV1, ConfigSettingWithdrawnV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { POLICIES } from '@platform/contracts/policies';
import {
  AppError,
  DEFAULT_PLATFORM_MODE,
  istDate,
  newId,
  type Clock,
  type PlatformMode,
} from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  assertDraftable,
  assertMayActivate,
  assertMayEdit,
  assertMayReject,
  assertMayWithdraw,
  assertStartsLater,
  SYSTEM,
  VALUE,
  type SettingsActor,
} from './activation-rules';
import { createSettingsCache, type CachedRow } from './cache';
import { END_OF_TIME, groupTimelineProblems } from './group-rules';
import {
  BOUND_POLICIES,
  boundTo,
  nextPolicyVersion,
  policyVersionKey,
  type BoundPolicy,
} from './policy-rules';
import {
  createRegistry,
  definitionsForMode,
  needsTwo,
  previewedChange,
  scopeProblems,
  valueProblems,
  valueScopeProblems,
  type SettingDefinition,
  type SettingGroup,
} from './registry';
import { nextChange, nextScheduled, resolveValue, type ActiveRow } from './resolve';
import { configRevision, configValues, type ConfigValue } from './schema';
import { sameValue, type SettingType, type ValueOf } from './types';

export interface ValueInput {
  scope?: string | undefined;
  value: unknown;
  /** Dated keys only: when it starts (C4). */
  validFrom?: Date | undefined;
  citation?: string | undefined;
  note?: string | undefined;
}

/** What a document stores of a setting it used (C3). */
export interface SettingRef {
  key: string;
  rowId: string | null;
  value: unknown;
  /** The scope it was read in, when a reader must read it there again (`head:<code>`). */
  scope?: string | undefined;
}

const LIST_LIMIT = 200;
/** A page of the approvals queue. */
export const APPROVALS_PAGE = 50;
/** L1: one author's drafts of one key waiting at once; more is a runaway script, not a person. */
export const MAX_OPEN_DRAFTS = 20;

const invalid = (problems: string[]) =>
  new AppError('SETTING_INVALID', 422, 'That value does not fit this setting.', { problems });
const notFound = () => new AppError('NOT_FOUND', 404, 'No such setting value.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

/**
 * A6 (adaptability.md §10.2): the fresh preview of the draft with this key (`setting:<cfv id>`),
 * its id; it refuses (409) without one. Wired by the app over the definition register's previews.
 */
export type SettingPreviewGate = (tx: Tx, key: string) => Promise<string>;

/**
 * What a configuration version keeps of a value it activated (adaptability.md §10.3, R3-38): the
 * row, and the value its scope read just before it started, which a rollback past it restores.
 */
export interface VersionedValue {
  rowId: string;
  key: string;
  scope: string;
  value: unknown;
  validFrom: string;
  /** Null: nothing could be read (a statutory key with no row before it). */
  before: { rowId: string | null; value: unknown } | null;
}

/**
 * Records a configuration version in the activation's own transaction (adaptability.md §10.3):
 * one value activated by itself (`draft`) or several saved together (`batch`). Wired by the app
 * over the definition register's versions; unset (tools, unit tests), none is recorded.
 */
export type SettingVersionRecorder = (
  tx: Tx,
  change: { source: 'draft' | 'batch'; actor: SettingsActor; values: VersionedValue[] },
) => Promise<void>;

export function createSettings(deps: {
  db: Db;
  clock: Clock;
  definitions: readonly SettingDefinition[];
  groups?: readonly SettingGroup[] | undefined;
  /** The deployment mode whose shipped defaults apply (platform-mode.md M4); unset, saas's. */
  mode?: PlatformMode | undefined;
  /** A6: unset (tools, unit tests), no preview is asked for. */
  previewGate?: SettingPreviewGate | undefined;
  /** Configuration versions (adaptability.md §10.3): unset, none is recorded. */
  versions?: SettingVersionRecorder | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock } = deps;
  const registry = createRegistry(
    definitionsForMode(deps.definitions, deps.mode ?? DEFAULT_PLATFORM_MODE),
    deps.groups ?? [],
  );
  // A group reads its keys as the registry holds them, with the mode's defaults (M4).
  const groups = (deps.groups ?? []).map((group) => ({
    ...group,
    keys: group.keys.map((d) => registry.get(d.key) ?? d),
  }));
  const cache = createSettingsCache({ ...deps, registry });

  /**
   * §2: a value checked with the other keys of its groups, in its scope, at its start and at every
   * later start of a row of the group's keys (`group-rules.ts`), so neither an edit made after a
   * scheduled change nor a change scheduled after an edit can cross a group from its date. An
   * immediate value stands at every instant; another immediate key is taken at its latest row.
   */
  const assertFitsGroups = (
    key: string,
    scope: string,
    value: unknown,
    from: Date,
    /** Values written with this one (`createAll`), which stand in for the register's. */
    batch?: ReadonlyMap<string, unknown>,
    /** The active rows to read: this instance's copy, or a transaction's under the lock. */
    rowsOf: (key: string) => readonly ActiveRow[] = (k) => cache.rowsOf(k),
  ) => {
    const dated = definitionOf(key).timing === 'dated';
    const fixed = new Map(batch ?? []);
    if (!dated) fixed.set(key, value);
    // A dated value is a row from its start; listed first, it is the one in force at that instant.
    const own: ActiveRow = { id: '', key, scope, value, validFrom: from };
    const read = (k: string) => (dated && k === key ? [own, ...rowsOf(k)] : rowsOf(k));
    const problems = groups
      .filter((group) => group.keys.some((d) => d.key === key))
      .flatMap((group) => groupTimelineProblems({ group, scope, from, rowsOf: read, fixed }));
    if (problems.length > 0) throw invalid(problems);
  };

  /**
   * §2 again under the revision lock (`bumpRevision`), on the rows this transaction sees, so two
   * activations at once can never cross a group (the copy may be up to 10 seconds old).
   */
  async function assertFitsGroupsIn(
    tx: Tx,
    row: ConfigValue,
    batch?: ReadonlyMap<string, unknown>,
  ): Promise<void> {
    const keys = [
      ...new Set(
        groups
          .filter((group) => group.keys.some((d) => d.key === row.key))
          .flatMap((group) => group.keys.map((d) => d.key)),
      ),
    ];
    if (keys.length === 0) return;
    const rows = await tx
      .select({
        id: configValues.id,
        key: configValues.key,
        scope: configValues.scope,
        value: configValues.value,
        validFrom: configValues.validFrom,
      })
      .from(configValues)
      .where(and(inArray(configValues.key, keys), eq(configValues.status, 'active')));
    const active = rows.filter((r): r is ActiveRow => r.validFrom !== null);
    assertFitsGroups(row.key, row.scope, row.value, row.validFrom ?? clock.now(), batch, (k) =>
      active.filter((r) => r.key === k),
    );
  }

  const definitionOf = (key: string): SettingDefinition => {
    const definition = registry.get(key);
    if (!definition) throw invalid([`${key} is not a setting`]);
    return definition;
  };

  const audit = (
    tx: Tx,
    actor: SettingsActor,
    action: string,
    row: ConfigValue,
    before?: unknown,
    /** The preview an activation was made after (A6). */
    previewId?: string,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor.id === SYSTEM ? { type: 'system' } : { type: 'staff', id: actor.id },
        action: `settings.value.${action}`,
        aggregate: { type: 'config_value', id: row.id },
        ...(before === undefined ? {} : { before }),
        after: {
          key: row.key,
          scope: row.scope,
          value: row.value,
          status: row.status,
          validFrom: row.validFrom?.toISOString() ?? null,
          ...(previewId ? { previewId } : {}),
        },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** C9: every reader compares this to reload. */
  const bumpRevision = (tx: Tx) =>
    tx
      .insert(configRevision)
      .values({ id: 1, revision: 1n })
      .onConflictDoUpdate({
        target: configRevision.id,
        set: { revision: sql`${configRevision.revision} + 1` },
      });

  const announce = (
    tx: Tx,
    event: typeof ConfigSettingActivatedV1 | typeof ConfigSettingWithdrawnV1,
    row: ConfigValue,
    actor: SettingsActor,
  ) =>
    enqueueEvent(
      tx,
      event,
      {
        data: {
          key: row.key,
          rowId: row.id,
          scope: row.scope,
          validFrom: row.validFrom!.toISOString(),
        },
        producer: 'core-api',
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * L2: an immediate row starts now, or just after the latest active row of its key and scope
   * (same instant, or another instance's clock ahead), so the later activation is the one in force.
   */
  async function immediateStart(tx: Tx, row: ConfigValue, now: Date): Promise<Date> {
    const [latest] = await tx
      .select({ validFrom: configValues.validFrom })
      .from(configValues)
      .where(
        and(
          eq(configValues.key, row.key),
          eq(configValues.scope, row.scope),
          eq(configValues.status, 'active'),
        ),
      )
      .orderBy(desc(configValues.validFrom))
      .limit(1);
    const after = latest?.validFrom ? latest.validFrom.getTime() + 1 : 0;
    return new Date(Math.max(now.getTime(), after));
  }

  /**
   * L2 for a batch (`createAll`): one start for all its rows, after the latest active row of any of
   * its keys, so the values change together and each later batch is a change of its own.
   */
  async function batchStart(tx: Tx, keys: readonly string[], now: Date): Promise<Date> {
    const [latest] = await tx
      .select({ validFrom: configValues.validFrom })
      .from(configValues)
      .where(
        and(
          inArray(configValues.key, [...keys]),
          eq(configValues.scope, 'default'),
          eq(configValues.status, 'active'),
        ),
      )
      .orderBy(desc(configValues.validFrom))
      .limit(1);
    const after = latest?.validFrom ? latest.validFrom.getTime() + 1 : 0;
    return new Date(Math.max(now.getTime(), after));
  }

  /** How many times these keys have changed: the distinct starts of their active rows. */
  async function countChanges(exec: Db | Tx, keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const [counted] = await exec
      .select({ n: sql<number>`count(distinct ${configValues.validFrom})::int` })
      .from(configValues)
      .where(and(inArray(configValues.key, [...keys]), eq(configValues.status, 'active')));
    return counted?.n ?? 0;
  }

  /**
   * C9: the values in force read from the register itself, not this instance's copy: immediate keys
   * at their latest row (L2: a batch may start a millisecond on), dated keys at `at`.
   */
  async function refsFrom(
    exec: Db | Tx,
    definitions: readonly SettingDefinition[],
    at: Date,
    scope?: string,
  ): Promise<SettingRef[]> {
    if (definitions.length === 0) return [];
    const rows = await exec
      .select({
        id: configValues.id,
        key: configValues.key,
        scope: configValues.scope,
        value: configValues.value,
        validFrom: configValues.validFrom,
      })
      .from(configValues)
      .where(
        and(
          inArray(
            configValues.key,
            definitions.map((d) => d.key),
          ),
          eq(configValues.status, 'active'),
        ),
      );
    const active = rows.filter((r): r is ActiveRow => r.validFrom !== null);
    return definitions.map((setting) => {
      const definition = definitionOf(setting.key);
      const { value, row } = resolveValue(
        definition,
        active.filter((r) => r.key === setting.key),
        definition.timing === 'immediate' ? END_OF_TIME : at,
        scope,
      );
      return { key: setting.key, rowId: row?.id ?? null, value };
    });
  }

  /**
   * A6: a second person's activation of a money, tax or policy value needs a fresh preview of
   * this draft (checked after who may activate it); its id, or undefined when none is needed.
   */
  async function previewOf(
    tx: Tx,
    definition: SettingDefinition,
    row: ConfigValue,
  ): Promise<string | undefined> {
    if (!deps.previewGate || previewedChange(definition) === null) return undefined;
    return deps.previewGate(tx, `setting:${row.id}`);
  }

  /**
   * adaptability.md §10.3: the value an activated row's scope read just before it started (an
   * immediate key: its latest other active row; a dated one: the row in force an instant before
   * the start), read in the activation's transaction under the revision lock.
   */
  async function valueBeforeIn(
    tx: Tx,
    definition: SettingDefinition,
    row: ConfigValue,
  ): Promise<VersionedValue['before']> {
    const rows = await tx
      .select({
        id: configValues.id,
        key: configValues.key,
        scope: configValues.scope,
        value: configValues.value,
        validFrom: configValues.validFrom,
      })
      .from(configValues)
      .where(and(eq(configValues.key, row.key), eq(configValues.status, 'active')));
    const others = rows.filter((r): r is ActiveRow => r.validFrom !== null && r.id !== row.id);
    const at =
      definition.timing === 'immediate' ? END_OF_TIME : new Date(row.validFrom!.getTime() - 1);
    try {
      const { value, row: from } = resolveValue(definition, others, at, row.scope);
      return { rowId: from?.id ?? null, value };
    } catch (error) {
      if (error instanceof AppError && error.code === 'SETTING_MISSING') return null;
      throw error;
    }
  }

  /** adaptability.md §10.3: a configuration version of the values this transaction activated. */
  async function recordIn(
    tx: Tx,
    actor: SettingsActor,
    values: readonly VersionedValue[],
  ): Promise<void> {
    if (!deps.versions || values.length === 0) return;
    await deps.versions(tx, {
      source: values.length > 1 ? 'batch' : 'draft',
      actor,
      values: [...values],
    });
  }

  /**
   * §3: draft → active, its revision, audit and event in the caller's transaction; with what a
   * configuration version keeps of it (adaptability.md §10.3), which the caller records.
   */
  async function activateIn(
    tx: Tx,
    row: ConfigValue,
    actor: SettingsActor,
    batch?: ReadonlyMap<string, unknown>,
    /** An immediate row's start when a batch shares one (`batchStart`). */
    start?: Date,
    /** The preview it is activated after (A6). */
    previewId?: string,
  ): Promise<{ active: ConfigValue; versioned: VersionedValue }> {
    const now = clock.now();
    const definition = definitionOf(row.key);
    if (definition.timing === 'dated') assertStartsLater(row.validFrom, now);
    const [active] = await tx
      .update(configValues)
      .set({
        status: 'active',
        validFrom:
          definition.timing === 'dated'
            ? row.validFrom
            : (start ?? (await immediateStart(tx, row, now))),
        activatedBy: actor.id,
        activatedAt: now,
      })
      .where(and(eq(configValues.id, row.id), eq(configValues.status, 'draft')))
      .returning();
    await bumpRevision(tx);
    await assertFitsGroupsIn(tx, active!, batch);
    await audit(tx, actor, 'activated', active!, { status: row.status }, previewId);
    await announce(tx, ConfigSettingActivatedV1, active!, actor);
    // bumpRevision above locks the revision row until commit, so policy versions are numbered one
    // activation at a time (keep it first).
    if (definition.policy) await publishPolicyVersion(tx, definition.policy, active!, actor);
    const before = await valueBeforeIn(tx, definition, active!);
    return {
      active: active!,
      versioned: {
        rowId: active!.id,
        key: active!.key,
        scope: active!.scope,
        value: active!.value,
        validFrom: active!.validFrom!.toISOString(),
        before,
      },
    };
  }

  /**
   * C7: the policy's next version from the same instant as the change that caused it; one version
   * when several of its numbers change together.
   */
  async function publishPolicyVersion(
    tx: Tx,
    slug: BoundPolicy,
    cause: ConfigValue,
    actor: SettingsActor,
  ) {
    const key = policyVersionKey(slug);
    const versions = await tx
      .select({ validFrom: configValues.validFrom, value: configValues.value })
      .from(configValues)
      .where(and(eq(configValues.key, key), eq(configValues.status, 'active')));
    if (versions.some((v) => v.validFrom!.getTime() === cause.validFrom!.getTime())) return;
    // Versions of a month count up with their dates: an earlier change after a later one would not.
    const month = istDate(cause.validFrom!).slice(0, 7);
    if (
      versions.some(
        (v) => v.validFrom! > cause.validFrom! && istDate(v.validFrom!).slice(0, 7) === month,
      )
    ) {
      throw new AppError(
        'POLICY_VERSION_ORDER',
        409,
        'This policy already has a later version this month; start this change after it, or withdraw that one first.',
      );
    }
    const now = clock.now();
    const [version] = await tx
      .insert(configValues)
      .values({
        id: newId('cfv'),
        key,
        scope: 'default',
        value: nextPolicyVersion(
          [definitionOf(key).default, ...versions.map((v) => v.value)],
          cause.validFrom!,
        ),
        validFrom: cause.validFrom,
        status: 'active',
        approval: 'two',
        note: `With ${cause.key} (${cause.id})`,
        createdBy: SYSTEM,
        createdAt: now,
        activatedBy: actor.id,
        activatedAt: now,
      })
      .returning();
    await audit(tx, actor, 'activated', version!);
    await announce(tx, ConfigSettingActivatedV1, version!, actor);
  }

  /** C7: a policy version stays while a change of that policy starts with it. */
  async function assertNoChangeNeedsVersion(tx: Tx, row: ConfigValue) {
    const slug = BOUND_POLICIES.find((p) => policyVersionKey(p) === row.key);
    if (!slug || row.status !== 'active') return;
    const [bound] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(configValues)
      .where(
        and(
          inArray(configValues.key, boundTo(registry.values(), slug)),
          eq(configValues.status, 'active'),
          eq(configValues.validFrom, row.validFrom!),
        ),
      );
    if ((bound?.count ?? 0) > 0) {
      throw new AppError(
        'POLICY_VERSION_IN_USE',
        409,
        'A change of this policy starts with this version; withdraw that change instead.',
      );
    }
  }

  /**
   * C7: a withdrawn change takes its policy version with it, unless another change of the same
   * policy still starts at that instant.
   */
  async function withdrawPolicyVersion(
    tx: Tx,
    slug: BoundPolicy,
    cause: ConfigValue,
    actor: SettingsActor,
  ) {
    const [others] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(configValues)
      .where(
        and(
          inArray(configValues.key, boundTo(registry.values(), slug)),
          eq(configValues.status, 'active'),
          eq(configValues.validFrom, cause.validFrom!),
        ),
      );
    if ((others?.count ?? 0) > 0) return;
    const withdrawn = await tx
      .update(configValues)
      .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
      .where(
        and(
          eq(configValues.key, policyVersionKey(slug)),
          eq(configValues.status, 'active'),
          eq(configValues.createdBy, SYSTEM),
          eq(configValues.validFrom, cause.validFrom!),
        ),
      )
      .returning();
    for (const version of withdrawn) {
      await audit(tx, actor, 'withdrawn', version, { status: 'active' });
      await announce(tx, ConfigSettingWithdrawnV1, version, actor);
    }
  }

  /** Runs a change and reloads this instance's copy at once (C9); a clash answers 409 (§7). */
  async function change<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    let result: T;
    try {
      result = await db.transaction(work);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          'SETTING_CONFLICT',
          409,
          'A value of this setting already starts at that moment.',
        );
      }
      throw error;
    }
    try {
      await cache.load();
    } catch (err) {
      // Committed: the periodic check (C9) reloads once the database answers again.
      if (deps.logger) deps.logger.error({ err }, 'settings reload after a change failed');
    }
    return result;
  }

  /** A draft or row, locked for its transition (concurrent activations: §7). */
  async function locked(tx: Tx, id: string) {
    const [row] = await tx.select().from(configValues).where(eq(configValues.id, id)).for('update');
    if (!row) throw notFound();
    return row;
  }

  const view = (
    definition: SettingDefinition,
    rows: readonly CachedRow[],
    at: Date,
    scope: string,
  ) => {
    const { value, row } = resolveValue(definition, rows, at, scope);
    return { scope, value, row, next: nextScheduled(rows, at, scope) ?? null };
  };

  return {
    /** Loads the register (boot fails if it cannot) and keeps it current (C9). */
    start: () => cache.start(),
    stop: () => cache.stop(),
    /** Reads the register again now: tests, and after a bulk change outside this module. */
    reload: () => cache.load(),
    /** Reloads when another instance changed something. */
    refresh: () => cache.refresh(),

    /** §6: the typed value at `at` (default now) in the most specific scope that has one. */
    at<T extends SettingType>(
      setting: SettingDefinition<T>,
      at?: Date,
      scope?: string,
    ): ValueOf<T> {
      const definition = definitionOf(setting.key);
      return resolveValue(definition, cache.rowsOf(setting.key), at ?? clock.now(), scope)
        .value as ValueOf<T>;
    },

    /** §6, C3: what a document stores of the value it used. */
    ref(setting: SettingDefinition, at?: Date, scope?: string): SettingRef {
      const definition = definitionOf(setting.key);
      const { value, row } = resolveValue(
        definition,
        cache.rowsOf(setting.key),
        at ?? clock.now(),
        scope,
      );
      return { key: setting.key, rowId: row?.id ?? null, value };
    },

    /** When the value in force at `at` started; null while the shipped default applies. */
    since(setting: SettingDefinition, at?: Date, scope?: string): Date | null {
      const definition = definitionOf(setting.key);
      return (
        resolveValue(definition, cache.rowsOf(setting.key), at ?? clock.now(), scope).row
          ?.validFrom ?? null
      );
    },

    /** Every definition: what the console renders. */
    definitions: (): SettingDefinition[] => [...registry.values()],

    /** Each key's values at `at`, by scope, with the next change and the drafts waiting. */
    async list(filter: {
      group?: string | undefined;
      q?: string | undefined;
      at?: Date | undefined;
    }) {
      const at = filter.at ?? clock.now();
      const q = filter.q?.trim().toLowerCase();
      const definitions = [...registry.values()].filter(
        (d) =>
          (!filter.group || d.group === filter.group || d.group.startsWith(`${filter.group} › `)) &&
          (!q || [d.key, d.label, d.help].some((s) => s.toLowerCase().includes(q))),
      );
      const drafts = await db
        .select()
        .from(configValues)
        .where(eq(configValues.status, 'draft'))
        .orderBy(asc(configValues.createdAt));
      const listed = definitions.map((definition) => {
        const rows = cache.rowsOf(definition.key);
        const scopes = [...new Set(['default', ...rows.map((r) => r.scope)])];
        return {
          definition,
          scopes: scopes.flatMap((scope) => {
            try {
              return [view(definition, rows, at, scope)];
            } catch (error) {
              // A statutory key without a row: shown as missing, never as a default (C6).
              if (error instanceof AppError && error.code === 'SETTING_MISSING') return [];
              throw error;
            }
          }),
          drafts: drafts.filter((d) => d.key === definition.key),
        };
      });
      return { at, settings: listed };
    },

    /** Every row of a key, newest first. */
    async history(key: string, scope?: string) {
      definitionOf(key);
      return db
        .select()
        .from(configValues)
        .where(and(eq(configValues.key, key), scope ? eq(configValues.scope, scope) : undefined))
        .orderBy(desc(configValues.createdAt), desc(configValues.id))
        .limit(LIST_LIMIT);
    },

    /** Drafts waiting for a second person, oldest first, a page from `offset`. */
    async approvals(offset = 0) {
      const drafts = await db
        .select()
        .from(configValues)
        .where(eq(configValues.status, 'draft'))
        .orderBy(asc(configValues.createdAt), asc(configValues.id))
        .offset(offset)
        .limit(APPROVALS_PAGE + 1);
      return { drafts: drafts.slice(0, APPROVALS_PAGE), more: drafts.length > APPROVALS_PAGE };
    },

    /** §4: a new value. One-person keys become active at once; others wait as drafts. */
    async create(key: string, input: ValueInput, actor: SettingsActor): Promise<ConfigValue> {
      const definition = definitionOf(key);
      assertMayEdit(definition, actor);
      const scope = input.scope ?? 'default';
      const problems = [
        ...scopeProblems(definition, scope),
        ...valueProblems(definition, input.value),
        ...valueScopeProblems(definition, scope, input.value),
      ];
      if (problems.length > 0) throw invalid(problems);
      const now = clock.now();
      assertDraftable(definition, input, now);
      assertFitsGroups(key, scope, input.value, input.validFrom ?? now);
      return change(async (tx) => {
        const [open] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(configValues)
          .where(
            and(
              eq(configValues.key, key),
              eq(configValues.createdBy, actor.id),
              eq(configValues.status, 'draft'),
            ),
          );
        if ((open?.count ?? 0) >= MAX_OPEN_DRAFTS) {
          throw new AppError(
            'SETTING_DRAFTS_LIMIT',
            409,
            `You have ${MAX_OPEN_DRAFTS} drafts of this setting waiting; withdraw one first.`,
          );
        }
        const [draft] = await tx
          .insert(configValues)
          .values({
            id: newId('cfv'),
            key,
            scope,
            value: input.value,
            validFrom: input.validFrom ?? null,
            status: 'draft',
            approval: needsTwo(definition) ? 'two' : 'one',
            citation: input.citation?.trim() || null,
            note: input.note?.trim() || null,
            createdBy: actor.id,
            createdAt: now,
          })
          .returning();
        await audit(tx, actor, 'drafted', draft!);
        if (needsTwo(definition)) return draft!;
        const { active, versioned } = await activateIn(tx, draft!, actor);
        await recordIn(tx, actor, [versioned]);
        return active;
      });
    },

    /**
     * How many times these keys have changed in this instance's copy: the distinct starts of their
     * active rows. A page that saves them together shows it as its version (S3 wrappers).
     */
    changes(keys: readonly SettingDefinition[]): number {
      const starts = new Set(
        keys.flatMap((d) => cache.rowsOf(d.key).map((r) => r.validFrom.getTime())),
      );
      return starts.size;
    },

    /** `changes`, read from the register itself in the caller's transaction (C9). */
    changesIn: (exec: Db | Tx, keys: readonly SettingDefinition[]): Promise<number> =>
      countChanges(
        exec,
        keys.map((d) => d.key),
      ),

    /**
     * §6, C3: what a document stores of these values, read from the register itself in the
     * caller's transaction rather than this instance's copy (up to 10 seconds behind, C9): for a
     * value checked or kept under a lock its writers also take. Immediate keys answer their latest
     * row, dated keys the row in force at `at` (default now).
     */
    refsIn: (
      exec: Db | Tx,
      definitions: readonly SettingDefinition[],
      at?: Date,
      scope?: string,
    ): Promise<SettingRef[]> => refsFrom(exec, definitions, at ?? clock.now(), scope),

    /**
     * Several one-person values in force at once, from one start, checked together against their
     * groups (§2): what a module's old settings route writes (S3 wrappers). All or none. A value
     * equal to its key's row in force (read in the transaction, not this instance's copy) is not
     * written again; a key still at its shipped default is, so the save is recorded. `lock` runs
     * first in the transaction (the module's own lock, which its readers hold while they check).
     * With `unchanged`, refused with 409 `STALE` when those keys changed since the caller read
     * their `changes`, checked under the revision lock.
     */
    async createAll(
      entries: readonly { key: string; value: unknown }[],
      actor: SettingsActor,
      options: {
        lock?: ((tx: Tx) => Promise<unknown>) | undefined;
        unchanged?: { keys: readonly string[]; changes: number } | undefined;
      } = {},
    ): Promise<ConfigValue[]> {
      const now = clock.now();
      const batch = new Map(entries.map((e) => [e.key, e.value]));
      for (const { key, value } of entries) {
        const definition = definitionOf(key);
        assertMayEdit(definition, actor);
        const problems = [
          ...(needsTwo(definition) ? ['needs a second person'] : []),
          ...valueProblems(definition, value),
        ];
        if (problems.length > 0) throw invalid(problems.map((p) => `${key}: ${p}`));
        assertFitsGroups(key, 'default', value, now, batch);
      }
      return change(async (tx) => {
        if (options.lock) await options.lock(tx);
        // The revision row's lock next: batches and activations go one at a time until commit.
        await bumpRevision(tx);
        if (options.unchanged) {
          const changes = await countChanges(tx, options.unchanged.keys);
          if (changes !== options.unchanged.changes) {
            throw new AppError('STALE', 409, 'These settings changed since you opened them.');
          }
        }
        const inForce = await refsFrom(
          tx,
          entries.map((e) => definitionOf(e.key)),
          now,
        );
        const written = entries.filter(
          (e, i) => inForce[i]!.rowId === null || !sameValue(inForce[i]!.value, e.value),
        );
        if (written.length === 0) return [];
        const start = await batchStart(
          tx,
          written.map((e) => e.key),
          now,
        );
        const rows: ConfigValue[] = [];
        const versioned: VersionedValue[] = [];
        for (const { key, value } of written) {
          const [draft] = await tx
            .insert(configValues)
            .values({
              id: newId('cfv'),
              key,
              scope: 'default',
              value,
              validFrom: null,
              status: 'draft',
              approval: 'one',
              createdBy: actor.id,
              createdAt: now,
            })
            .returning();
          await audit(tx, actor, 'drafted', draft!);
          const activated = await activateIn(tx, draft!, actor, batch, start);
          rows.push(activated.active);
          versioned.push(activated.versioned);
        }
        // One version for the values saved together (adaptability.md §10.3).
        await recordIn(tx, actor, versioned);
        return rows;
      });
    },

    /**
     * §3, C5: a draft becomes active; a two-person key's by someone other than its author, and a
     * money, tax or policy value's after a fresh preview of it (A6).
     */
    activate: (id: string, actor: SettingsActor) =>
      change(async (tx) => {
        const row = await locked(tx, id);
        VALUE.assert(row.status, 'active');
        const definition = definitionOf(row.key);
        assertMayActivate(definition, row, actor);
        const previewId = await previewOf(tx, definition, row);
        const { active, versioned } = await activateIn(
          tx,
          row,
          actor,
          undefined,
          undefined,
          previewId,
        );
        await recordIn(tx, actor, [versioned]);
        return active;
      }),

    /** §3: a draft is turned down. */
    reject: (id: string, actor: SettingsActor) =>
      change(async (tx) => {
        const row = await locked(tx, id);
        assertMayReject(definitionOf(row.key), row, actor);
        const [rejected] = await tx
          .update(configValues)
          .set({ status: 'rejected', closedBy: actor.id, closedAt: clock.now() })
          .where(eq(configValues.id, id))
          .returning();
        await audit(tx, actor, 'rejected', rejected!, { status: row.status });
        return rejected!;
      }),

    /** §3: a draft by its author; an active row before it starts, which readers then drop. */
    withdraw: (id: string, actor: SettingsActor) =>
      change(async (tx) => {
        const row = await locked(tx, id);
        assertMayWithdraw(definitionOf(row.key), row, actor, clock.now());
        await assertNoChangeNeedsVersion(tx, row);
        const [withdrawn] = await tx
          .update(configValues)
          .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
          .where(eq(configValues.id, id))
          .returning();
        await audit(tx, actor, 'withdrawn', withdrawn!, { status: row.status });
        if (row.status === 'active') {
          await bumpRevision(tx);
          await announce(tx, ConfigSettingWithdrawnV1, withdrawn!, actor);
          const { policy } = definitionOf(row.key);
          if (policy) await withdrawPolicyVersion(tx, policy, withdrawn!, actor);
        }
        return withdrawn!;
      }),

    // ---- Configuration packages (adaptability.md §10.1, R3-36): values carried between
    // deployments become drafts here, under each key's own rules (C1, C2, C5), and a package
    // activates them in its one transaction.

    /** The active rows and open drafts of these keys, as the register holds them. */
    async packageStateIn(exec: Db | Tx, keys: readonly string[]) {
      if (keys.length === 0) return [];
      return exec
        .select({
          id: configValues.id,
          key: configValues.key,
          scope: configValues.scope,
          value: configValues.value,
          status: configValues.status,
          approval: configValues.approval,
          validFrom: configValues.validFrom,
          createdBy: configValues.createdBy,
          packageId: configValues.packageId,
        })
        .from(configValues)
        .where(
          and(
            inArray(configValues.key, [...keys]),
            inArray(configValues.status, ['active', 'draft']),
          ),
        );
    },

    /** Rows by id with their status and approval: what a package's drafts became. */
    packageDraftsIn: (exec: Db | Tx, ids: readonly string[]) =>
      ids.length === 0
        ? Promise.resolve([])
        : exec
            .select({
              id: configValues.id,
              status: configValues.status,
              approval: configValues.approval,
            })
            .from(configValues)
            .where(inArray(configValues.id, [...ids])),

    /**
     * A package's or a rollback's value (adaptability.md §10.1, §10.3) saved as a draft in the
     * caller's transaction, checked as `create` checks it (the author's permission, the scope, the
     * value, a dated key's start, its groups); never activated here. `packageId` names the import
     * that drafted it; null for a rollback. `batch`: the values drafted with it (a rollback's, of
     * its scope), which stand in for the register's when its groups are checked (§2).
     */
    async draftIn(
      tx: Tx,
      key: string,
      input: {
        scope: string;
        value: unknown;
        /** Dated keys only: when it starts (C4). */
        validFrom?: Date | undefined;
        note?: string | undefined;
        batch?: ReadonlyMap<string, unknown> | undefined;
      },
      actor: SettingsActor,
      packageId: string | null,
    ): Promise<ConfigValue> {
      const definition = definitionOf(key);
      assertMayEdit(definition, actor);
      const problems = [
        ...scopeProblems(definition, input.scope),
        ...valueProblems(definition, input.value),
        ...valueScopeProblems(definition, input.scope, input.value),
      ];
      if (problems.length > 0) throw invalid(problems);
      const now = clock.now();
      assertDraftable(definition, { validFrom: input.validFrom }, now);
      assertFitsGroups(key, input.scope, input.value, input.validFrom ?? now, input.batch);
      const [draft] = await tx
        .insert(configValues)
        .values({
          id: newId('cfv'),
          key,
          scope: input.scope,
          value: input.value,
          validFrom: input.validFrom ?? null,
          status: 'draft',
          approval: needsTwo(definition) ? 'two' : 'one',
          note: input.note?.trim() || null,
          packageId,
          createdBy: actor.id,
          createdAt: now,
        })
        .returning();
      await audit(tx, actor, 'drafted', draft!);
      return draft!;
    },

    /**
     * §2 for a value to be drafted with others (adaptability.md §10.3: a rollback's), checked as
     * `draftIn` checks it, with `batch` standing in for the register's values of those keys: the
     * problems, empty when it fits.
     */
    groupProblems(
      key: string,
      scope: string,
      value: unknown,
      from: Date,
      batch: ReadonlyMap<string, unknown>,
    ): string[] {
      try {
        assertFitsGroups(key, scope, value, from, batch);
        return [];
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'SETTING_INVALID') throw error;
        return (error.details?.problems as string[] | undefined) ?? [error.message];
      }
    },

    /**
     * A package's draft activated in the caller's transaction, under C5 and A6 as `activate` is,
     * with what a configuration version keeps of it: the package records one version for all its
     * items (adaptability.md §10.3).
     */
    async activateDraftIn(
      tx: Tx,
      id: string,
      actor: SettingsActor,
    ): Promise<{ active: ConfigValue; versioned: VersionedValue }> {
      const row = await locked(tx, id);
      VALUE.assert(row.status, 'active');
      const definition = definitionOf(row.key);
      assertMayActivate(definition, row, actor);
      const previewId = await previewOf(tx, definition, row);
      return activateIn(tx, row, actor, undefined, undefined, previewId);
    },

    /** An import's own draft taken back when its value is excluded; a decided draft is left. */
    async withdrawDraftIn(
      tx: Tx,
      id: string,
      actor: SettingsActor,
      packageId: string,
    ): Promise<void> {
      const [withdrawn] = await tx
        .update(configValues)
        .set({ status: 'withdrawn', closedBy: actor.id, closedAt: clock.now() })
        .where(
          and(
            eq(configValues.id, id),
            eq(configValues.packageId, packageId),
            eq(configValues.status, 'draft'),
          ),
        )
        .returning();
      if (withdrawn) await audit(tx, actor, 'withdrawn', withdrawn, { status: 'draft' });
    },

    // ---- Previews (adaptability.md §10.2, R3-37): drafts read and laid over the register, never
    // activated here.

    /** Rows by id, whatever their status: the drafts a preview names. */
    valuesById: (exec: Db | Tx, ids: readonly string[]): Promise<ConfigValue[]> =>
      ids.length === 0
        ? Promise.resolve([])
        : exec
            .select()
            .from(configValues)
            .where(inArray(configValues.id, [...ids])),

    /**
     * A key's active rows in this instance's copy: what a preview lays its drafts over
     * (`overlayReader`), as a pack's golden cases do.
     */
    activeRows: (key: string): readonly ActiveRow[] => cache.rowsOf(key),

    /** §4: the keys marked public, at `at` (now or earlier: scheduled values stay unannounced). */
    publicValues(at?: Date): Record<string, unknown> {
      const now = clock.now();
      if (at && at > now) throw invalid(['at must not be in the future']);
      const instant = at ?? now;
      return Object.fromEntries(
        [...registry.values()]
          .filter((d) => d.public)
          .flatMap((d) => {
            try {
              return [[d.key, resolveValue(d, cache.rowsOf(d.key), instant).value]];
            } catch (error) {
              if (error instanceof AppError && error.code === 'SETTING_MISSING') return [];
              throw error;
            }
          }),
      );
    },

    /**
     * C7: each bound policy's version at `at` and the IST date it took effect: its row's start,
     * or the shipped version's date while no row exists.
     */
    policyVersions(at?: Date): Record<BoundPolicy, { version: string; effective: string }> {
      const instant = at ?? clock.now();
      return Object.fromEntries(
        BOUND_POLICIES.map((slug) => {
          const key = policyVersionKey(slug);
          const { value, row } = resolveValue(definitionOf(key), cache.rowsOf(key), instant);
          const effective = row ? istDate(row.validFrom) : POLICIES[slug].effective;
          return [slug, { version: value as string, effective }];
        }),
      ) as Record<BoundPolicy, { version: string; effective: string }>;
    },

    /** §4: values with their rows, for other services; an unknown key is refused (C1). */
    values(keys: readonly string[], at?: Date, scope?: string): SettingRef[] {
      const instant = at ?? clock.now();
      return keys.map((key) => {
        const definition = definitionOf(key);
        const { value, row } = resolveValue(definition, cache.rowsOf(key), instant, scope);
        return { key, rowId: row?.id ?? null, value };
      });
    },

    /**
     * §4, for `GET /internal/settings/values`: each known key's value and row, with its next
     * scheduled change so a reader switches at that instant; keys this register does not know are
     * listed, not refused, so one key a service asks for a version early never stops its whole read.
     */
    forServices(keys: readonly string[], at?: Date, scope?: string) {
      const instant = at ?? clock.now();
      const known = keys.filter((key) => registry.has(key));
      return {
        values: known.map((key) => {
          const definition = registry.get(key)!;
          const rows = cache.rowsOf(key);
          const { value, row } = resolveValue(definition, rows, instant, scope);
          const next = nextChange(definition, rows, instant, scope);
          return { key, rowId: row?.id ?? null, value, ...(next ? { next } : {}) };
        }),
        unknown: keys.filter((key) => !registry.has(key)),
      };
    },

    /** §4: one active row; drafts, rejected and withdrawn rows are not other services' business. */
    async row(id: string) {
      const [row] = await db
        .select({
          id: configValues.id,
          key: configValues.key,
          scope: configValues.scope,
          value: configValues.value,
          validFrom: configValues.validFrom,
          status: configValues.status,
        })
        .from(configValues)
        .where(and(eq(configValues.id, id), eq(configValues.status, 'active')));
      if (!row) throw notFound();
      return { ...row, validFrom: row.validFrom! };
    },

    /** How current this instance's copy is, and the active rows that no longer fit (M4, L5). */
    health: () => cache.health(),

    /**
     * The register's one counter (C9, adaptability.md D-ADAPT-2), shared with the definition
     * register (`customise`): bumped in its transactions, so every cache reloads, and taking the
     * same lock, so changes to either register go one at a time until commit.
     */
    async bumpRevisionIn(tx: Tx): Promise<void> {
      await bumpRevision(tx);
    },

    /** The counter now, read in the caller's transaction or from the database. */
    async revisionIn(exec: Db | Tx): Promise<bigint> {
      const [row] = await exec.select({ revision: configRevision.revision }).from(configRevision);
      return row?.revision ?? 0n;
    },
  };
}

export type Settings = ReturnType<typeof createSettings>;
/** The counter the definition register shares (adaptability.md §3, D-ADAPT-2). */
export type ConfigRevisionCounter = Pick<Settings, 'bumpRevisionIn' | 'revisionIn'>;
/** What modules read (§6): the value, or the ref a document keeps. */
export type SettingsReader = Pick<Settings, 'at' | 'ref'>;
/** What a module's old settings route needs to write through the register (S3 wrappers). */
export type SettingsEditor = Pick<
  Settings,
  'at' | 'ref' | 'since' | 'changes' | 'changesIn' | 'refsIn' | 'create' | 'createAll'
>;
/** Reads from the register itself inside a transaction (C9): for checks held under a lock. */
export type SettingsTxReader = Pick<Settings, 'refsIn'>;

/**
 * The shipped defaults alone (C6, C10): for a module built without the register, as tests and
 * tools do. A statutory key still refuses with `SETTING_MISSING`.
 */
export const shippedSettings: SettingsReader = {
  at: <T extends SettingType>(setting: SettingDefinition<T>, at?: Date, scope?: string) =>
    resolveValue(setting, [], at ?? new Date(), scope).value as ValueOf<T>,
  ref: (setting: SettingDefinition, at?: Date, scope?: string) => ({
    key: setting.key,
    rowId: null,
    value: resolveValue(setting, [], at ?? new Date(), scope).value,
  }),
};
