// Yearly rule packs (docs/design/configuration.md §3, §4, §7, §10 S5): Finance imports a pack, decides
// each row and marks it reviewed; another holder of `config:activate` activates it once its golden
// cases pass with the accepted rows laid over the register, and every accepted row becomes active
// in that one transaction (C8: audited, announced). Excluded rows never reach the register. A v2
// pack (adaptability.md §4.5) is read through the row families its modules declare; its `table:`
// rows (Pricing's rates per HSN) are diffed against, checked by and written into their module's
// tables through `PackTables`, and its golden cases must pass at import as well.
import { ConfigRulesDueV1, ConfigSettingActivatedV1 } from '@platform/contracts';
import type { Permission } from '@platform/authz';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { SYSTEM, type SettingsActor } from './activation-rules';
import {
  acceptBlocked,
  changeOf,
  countRows,
  diffPack,
  overlayReader,
  overlayRows,
  PACK,
  packRowProblems,
  parsePack,
  planActivation,
  plannedAsActive,
  runCases,
  uncheckedKeys,
  valueCase,
  yearlyDue,
  type ActivationPlan,
  type CaseResult,
  type CaseRunner,
  type PackManifest,
  type PackRow,
  type PackRowInput,
  type RowDecision,
} from './pack-rules';
import { isTableKey, MAX_PACK_BYTES, packCodes, type PackFamily } from './pack-envelope';
import { configPacks, configReminders, type ConfigPack } from './pack-schema';
import type { SettingDefinition } from './registry';
import type { ActiveRow } from './resolve';
import { configRevision, configValues } from './schema';
import type { Settings, SettingsReader } from './service';

/** The packs listed in the console, newest first. */
export const PACKS_PAGE = 50;
/** The packs in force whose golden cases a preview runs (R3-37): a country's year, and the last. */
const PREVIEW_PACKS = 3;

/** What activating now would do, and the golden cases on it (§5). */
export interface Preview {
  /** Null for an active or rejected pack: nothing more is planned. */
  plan: ActivationPlan | null;
  cases: CaseResult[];
  /** Keys the plan adds that no case reads. */
  unchecked: string[];
}

const forbidden = (message: string) => new AppError('FORBIDDEN', 403, message);
const notFound = () => new AppError('NOT_FOUND', 404, 'No such rule pack.');
const has = (actor: SettingsActor, p: Permission) => actor.permissions.includes(p);
const assertMay = (actor: SettingsActor, p: Permission) => {
  if (!has(actor, p)) throw forbidden(`This needs ${p}.`);
};
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

/**
 * A module's tables a v2 pack's `table:` rows go into (Pricing's GST and levy rates per HSN or
 * SAC, §4.5): read as register rows for the diff and the cases, checked against the settings in
 * force at each row's start, and written at activation in its transaction.
 */
export interface PackTables {
  /** The tables' rows for these HSN or SAC codes, as register rows of their `table:` keys. */
  rows(q: Db | Tx, codes: readonly string[]): Promise<ActiveRow[]>;
  /** Why a row does not fit (C1), read at its start through `reader`; empty when it does. */
  problems(
    row: Pick<PackRow, 'key' | 'scope' | 'value' | 'citation'> & { validFrom: Date },
    reader: SettingsReader,
  ): string[];
  /** Writes an accepted row from its planned start, audited, in the activation's transaction. */
  insert(
    tx: Tx,
    row: Pick<PackRow, 'key' | 'scope' | 'value' | 'citation'> & { validFrom: Date },
    by: {
      packId: string;
      pack: string;
      createdBy: string;
      activatedBy: string;
      requestId?: string | undefined;
    },
    now: Date,
  ): Promise<void>;
}

const caseFailed = (failed: readonly CaseResult[]) =>
  new AppError(
    'PACK_CASE_FAILED',
    422,
    `Golden case "${failed[0]!.name}" fails: ${failed[0]!.problems.join('; ')}`,
    { case: failed[0], failures: failed.length },
  );

/** Every active row by key (or of `keys` only): a few thousand rows, read in one query. */
async function activeRows(
  q: Db | Tx,
  keys?: readonly string[],
): Promise<(key: string) => readonly ActiveRow[]> {
  const rows = await q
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
        eq(configValues.status, 'active'),
        keys ? inArray(configValues.key, [...keys]) : undefined,
      ),
    );
  const byKey = new Map<string, ActiveRow[]>();
  for (const row of rows) {
    byKey.set(row.key, [...(byKey.get(row.key) ?? []), { ...row, validFrom: row.validFrom! }]);
  }
  return (key) => byKey.get(key) ?? [];
}

export function createRulePacks(deps: {
  db: Db;
  clock: Clock;
  settings: Pick<Settings, 'definitions' | 'reload'>;
  /** The golden cases' checks beyond `value`: Pricing's engines (§5). */
  cases?: readonly CaseRunner[] | undefined;
  /** A v2 pack's row families (§4.5), declared by the modules that own their settings. */
  families?: readonly PackFamily[] | undefined;
  /** The tables v2 `table:` rows are written into; without them such rows are refused. */
  tables?: PackTables | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock } = deps;
  const registry: ReadonlyMap<string, SettingDefinition> = new Map(
    deps.settings.definitions().map((d) => [d.key, d]),
  );
  const runners = [valueCase(registry), ...(deps.cases ?? [])];

  /** The register's rows, and the tables' rows of the codes a pack names under their keys. */
  async function registerRows(
    q: Db | Tx,
    pack: { rows: Parameters<typeof packCodes>[0]; cases: Parameters<typeof packCodes>[1] },
  ): Promise<(key: string) => readonly ActiveRow[]> {
    const settingRows = await activeRows(q);
    const codes = packCodes(pack.rows, pack.cases);
    const tableRows = deps.tables && codes.length > 0 ? await deps.tables.rows(q, codes) : [];
    if (tableRows.length === 0) return settingRows;
    return (key) => (isTableKey(key) ? tableRows.filter((r) => r.key === key) : settingRows(key));
  }

  /** §4.5: why accepted `table:` rows do not fit their tables at their starts (null: not added). */
  function tableProblems(
    rows: readonly PackRow[],
    reader: SettingsReader,
    startOf: (row: PackRow) => Date | null,
  ): string[] {
    const table = rows.filter((r) => isTableKey(r.key));
    if (table.length === 0) return [];
    const where = (r: PackRow) => `rows ${r.rowKey ?? r.id} (${r.family ?? r.key})`;
    const tables = deps.tables;
    if (!tables) return table.map((r) => `${where(r)}: this service does not import these rows`);
    return table.flatMap((r) => {
      const validFrom = startOf(r);
      if (!validFrom) return [];
      const row = { key: r.key, scope: r.scope, value: r.value, citation: r.citation, validFrom };
      return tables.problems(row, reader).map((p) => `${where(r)}: ${p}`);
    });
  }

  /**
   * §4.5: a v2 pack's cases at import, on every row it could add (each one a reviewer may accept)
   * laid over the register at the starts activating now would give them.
   */
  function importCases(
    manifest: PackManifest,
    rowsOf: (key: string) => readonly ActiveRow[],
    now: Date,
  ): CaseResult[] {
    const all = manifest.rows.map((r) =>
      acceptBlocked(r) === null ? { ...r, decision: 'accept' as const } : r,
    );
    const planned = plannedAsActive(planActivation(all, rowsOf, now).add);
    return runCases(
      manifest.cases,
      overlayReader(registry, rowsOf, planned),
      runners,
      overlayRows(rowsOf, planned),
    );
  }

  const audit = (
    tx: Tx,
    actor: SettingsActor,
    action: string,
    pack: ConfigPack,
    extra: { before?: unknown; after?: Record<string, unknown> } = {},
  ) =>
    writeAudit(
      tx,
      {
        actor: actor.id === SYSTEM ? { type: 'system' } : { type: 'staff', id: actor.id },
        action: `settings.pack.${action}`,
        aggregate: { type: 'config_pack', id: pack.id },
        ...(extra.before === undefined ? {} : { before: extra.before }),
        after: {
          pack: pack.pack,
          version: pack.version,
          status: pack.status,
          sha256: pack.sha256,
          ...extra.after,
        },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function locked(tx: Tx, id: string): Promise<ConfigPack> {
    const [pack] = await tx.select().from(configPacks).where(eq(configPacks.id, id)).for('update');
    if (!pack) throw notFound();
    return pack;
  }

  /**
   * §5: what activating at `now` would add (each accepted row at the start it would take), and
   * the golden cases run on exactly that over the register; an active or rejected pack's cases on
   * the register alone.
   */
  function preview(
    pack: ConfigPack,
    rowsOf: (key: string) => readonly ActiveRow[],
    now: Date,
  ): Preview {
    if (pack.status === 'active' || pack.status === 'rejected') {
      const cases = runCases(
        pack.manifest.cases,
        overlayReader(registry, rowsOf, []),
        runners,
        rowsOf,
      );
      return { plan: null, cases, unchecked: [] };
    }
    const plan = planActivation(pack.manifest.rows, rowsOf, now);
    const planned = plannedAsActive(plan.add);
    const cases = runCases(
      pack.manifest.cases,
      overlayReader(registry, rowsOf, planned),
      runners,
      overlayRows(rowsOf, planned),
    );
    return { plan, cases, unchecked: uncheckedKeys(plan.add, cases) };
  }

  const view = (pack: ConfigPack, shown: Preview) => ({
    ...pack,
    counts: countRows(pack.manifest.rows),
    caseResults: shown.cases,
    plan: shown.plan,
    unchecked: shown.unchecked,
  });
  const viewNow = async (pack: ConfigPack) =>
    view(pack, preview(pack, await registerRows(db, pack.manifest), clock.now()));

  /** Writes the next state of a pack with its audit row, in the caller's transaction. */
  async function save(
    tx: Tx,
    pack: ConfigPack,
    set: Partial<ConfigPack>,
    actor: SettingsActor,
    action: string,
    after?: Record<string, unknown>,
  ): Promise<ConfigPack> {
    const [next] = await tx
      .update(configPacks)
      .set(set)
      .where(eq(configPacks.id, pack.id))
      .returning();
    await audit(tx, actor, action, next!, { before: { status: pack.status }, after });
    return next!;
  }

  /** A step on a pack in its own transaction, with the case results on the answer. */
  async function step(id: string, work: (tx: Tx, pack: ConfigPack) => Promise<ConfigPack>) {
    const pack = await db.transaction(async (tx) => work(tx, await locked(tx, id)));
    return viewNow(pack);
  }

  return {
    /** Packs, newest first, without their rows. */
    async list() {
      const packs = await db
        .select()
        .from(configPacks)
        .orderBy(desc(configPacks.importedAt), desc(configPacks.id))
        .limit(PACKS_PAGE);
      return packs.map((p) => ({ ...p, counts: countRows(p.manifest.rows) }));
    },

    /** A pack with its diff, decisions and golden cases as they stand. */
    async get(id: string) {
      const [pack] = await db.select().from(configPacks).where(eq(configPacks.id, id));
      if (!pack) throw notFound();
      return viewNow(pack);
    },

    /**
     * A preview's golden cases (adaptability.md §10.2, R3-37): the cases of the packs in force (the
     * newest activated, at most PREVIEW_PACKS), run on the register with these rows laid over it,
     * as a pack's activation runs its own; nothing is written.
     */
    async casesWith(extra: readonly ActiveRow[]) {
      const packs = await db
        .select()
        .from(configPacks)
        .where(eq(configPacks.status, 'active'))
        .orderBy(desc(configPacks.activatedAt), desc(configPacks.id))
        .limit(PREVIEW_PACKS);
      const results: { pack: string; version: number; cases: CaseResult[] }[] = [];
      for (const pack of packs) {
        const rowsOf = await registerRows(db, pack.manifest);
        const cases = runCases(
          pack.manifest.cases,
          overlayReader(registry, rowsOf, extra),
          runners,
          overlayRows(rowsOf, extra),
        );
        results.push({ pack: pack.pack, version: pack.version, cases });
      }
      return results;
    },

    /** §4: a pack file becomes a draft with its diff; nothing reaches the register yet. */
    async importPack(content: string, actor: SettingsActor) {
      assertMay(actor, 'config:tax:manage');
      if (Buffer.byteLength(content, 'utf8') > MAX_PACK_BYTES) {
        throw new AppError('PACK_INVALID', 422, 'That rule pack cannot be imported.', {
          problems: [`the file is over ${MAX_PACK_BYTES / 1024} KB`],
        });
      }
      const file = parsePack(content, registry, deps.families ?? []);
      const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
      const now = clock.now();
      const rowsOf = await registerRows(db, file);
      const manifest = diffPack(
        file,
        file.rows.map(() => newId('cfv')),
        rowsOf,
        now,
      );
      // §4.5: a table row is checked by its module against the settings in force at its date,
      // with the pack's own rows (a levy it lists, the GST rates it allows) laid over them.
      const own = manifest.rows
        .filter((r) => r.change !== 'present')
        .map((r) => ({ ...r, validFrom: new Date(r.validFrom) }));
      const tableIssues = tableProblems(
        manifest.rows,
        overlayReader(registry, rowsOf, own),
        (r) => new Date(r.validFrom),
      );
      if (tableIssues.length > 0) {
        throw new AppError('PACK_INVALID', 422, 'That rule pack cannot be imported.', {
          problems: tableIssues.slice(0, 100),
        });
      }
      // §4.5: a v2 pack whose golden cases fail on its own rows is refused, the case named.
      if (file.envelope) {
        const failed = importCases(manifest, rowsOf, now).filter((c) => !c.pass);
        if (failed.length > 0) throw caseFailed(failed);
      }
      let pack: ConfigPack;
      try {
        pack = await db.transaction(async (tx) => {
          const [draft] = await tx
            .insert(configPacks)
            .values({
              id: newId('cfp'),
              pack: file.pack,
              version: file.version,
              country: file.country,
              title: file.title ?? null,
              note: file.note ?? null,
              sha256,
              manifest,
              status: 'draft',
              importedBy: actor.id,
              importedAt: now,
            })
            .returning();
          await audit(tx, actor, 'imported', draft!, {
            after: { rows: manifest.rows.length, cases: manifest.cases.length },
          });
          return draft!;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError(
            'PACK_DUPLICATE',
            409,
            'This file is already imported; open that pack, or reject it first.',
          );
        }
        throw error;
      }
      return viewNow(pack);
    },

    /** §4: accept or exclude one row, while the pack is a draft. */
    decide: (id: string, rowId: string, decision: RowDecision, actor: SettingsActor) =>
      step(id, async (tx, pack) => {
        assertMay(actor, 'config:tax:manage');
        if (pack.status !== 'draft') {
          throw new AppError(
            'PACK_NOT_DRAFT',
            409,
            'Decisions change only on a draft pack; reopen it first.',
          );
        }
        const row = pack.manifest.rows.find((r) => r.id === rowId);
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such row in this pack.');
        const blocked = decision === 'accept' ? acceptBlocked(row) : null;
        if (blocked) throw new AppError('PACK_ROW_BLOCKED', 409, blocked);
        const decidedAt = clock.now().toISOString();
        const rows = pack.manifest.rows.map((r) =>
          r.id === rowId ? { ...r, decision, decidedBy: actor.id, decidedAt } : r,
        );
        return save(tx, pack, { manifest: { ...pack.manifest, rows } }, actor, 'row_decided', {
          rowId,
          key: row.key,
          scope: row.scope,
          decision,
          previous: row.decision,
        });
      }),

    /** §3: every row decided, at least one accepted; the pack waits for a second person. */
    review: (id: string, actor: SettingsActor) =>
      step(id, async (tx, pack) => {
        assertMay(actor, 'config:tax:manage');
        PACK.assert(pack.status, 'reviewed');
        const counts = countRows(pack.manifest.rows);
        if (counts.undecided > 0) {
          throw new AppError(
            'PACK_UNDECIDED',
            422,
            `${counts.undecided} rows still need a decision.`,
          );
        }
        if (counts.accepted === 0) {
          throw new AppError('PACK_EMPTY', 422, 'No row is accepted; reject the pack instead.');
        }
        return save(
          tx,
          pack,
          { status: 'reviewed', reviewedBy: actor.id, reviewedAt: clock.now() },
          actor,
          'reviewed',
        );
      }),

    /** A reviewed pack goes back to draft to change a decision. */
    reopen: (id: string, actor: SettingsActor) =>
      step(id, async (tx, pack) => {
        assertMay(actor, 'config:tax:manage');
        PACK.assert(pack.status, 'draft');
        return save(
          tx,
          pack,
          { status: 'draft', reviewedBy: null, reviewedAt: null },
          actor,
          'reopened',
        );
      }),

    reject: (id: string, actor: SettingsActor) =>
      step(id, async (tx, pack) => {
        assertMay(actor, 'config:tax:manage');
        PACK.assert(pack.status, 'rejected');
        return save(
          tx,
          pack,
          { status: 'rejected', closedBy: actor.id, closedAt: clock.now() },
          actor,
          'rejected',
        );
      }),

    /**
     * §3, C5: a second person (who neither imported, decided nor reviewed it) activates. At that
     * moment the rows are checked against the registry and the register again, the plan made
     * (a passed date starts at activation only when `acceptLateStart` says the activator saw it),
     * the golden cases run on exactly the rows the plan adds and must read each of their keys;
     * then every planned row becomes active at once.
     */
    async activate(id: string, actor: SettingsActor, options: { acceptLateStart?: boolean } = {}) {
      assertMay(actor, 'config:activate');
      assertMay(actor, 'config:tax:manage');
      const now = clock.now();
      const pack = await db.transaction(async (tx) => {
        const pack = await locked(tx, id);
        PACK.assert(pack.status, 'active');
        const deciders = pack.manifest.rows.map((r) => r.decidedBy).filter((d) => d !== SYSTEM);
        if ([pack.importedBy, pack.reviewedBy, ...deciders].includes(actor.id)) {
          throw new AppError(
            'SECOND_PERSON_REQUIRED',
            403,
            'Someone who neither imported, decided nor reviewed this pack activates it.',
          );
        }
        // C9 and §7: the revision row's lock orders this against every other activation.
        await tx
          .insert(configRevision)
          .values({ id: 1, revision: 1n })
          .onConflictDoUpdate({
            target: configRevision.id,
            set: { revision: sql`${configRevision.revision} + 1` },
          });
        assertStillValid(pack.manifest.rows, registry);
        const rowsOf = await registerRows(tx, pack.manifest);
        assertStillFits(pack.manifest.rows, rowsOf);
        const plan = planActivation(pack.manifest.rows, rowsOf, now);
        const starts = new Map(plan.add.map((a) => [a.row.id, a.validFrom]));
        const tableIssues = tableProblems(
          plan.add.map((a) => a.row),
          overlayReader(registry, rowsOf, plannedAsActive(plan.add)),
          (r) => starts.get(r.id) ?? null,
        );
        if (tableIssues.length > 0) {
          throw new AppError(
            'PACK_INVALID',
            422,
            'Accepted rows no longer fit the settings; reopen the pack and exclude them.',
            { problems: tableIssues },
          );
        }
        if (plan.stale.length > 0) {
          throw new AppError(
            'PACK_STALE',
            409,
            'An invoice series row starts on a 1 April that has passed; exclude it and activate again.',
            { rows: plan.stale.map((r) => r.id) },
          );
        }
        const late = plan.add.filter((a) => a.clamped);
        if (late.length > 0 && !options.acceptLateStart) {
          throw new AppError(
            'PACK_LATE_START',
            409,
            `${late.length} rows start at activation, not on their dates; confirm that to activate.`,
            { rows: late.map((a) => a.row.id) },
          );
        }
        const { cases, unchecked } = preview(pack, rowsOf, now);
        const failed = cases.filter((c) => !c.pass);
        if (failed.length > 0) throw caseFailed(failed);
        if (unchecked.length > 0) {
          throw new AppError(
            'PACK_UNCHECKED',
            422,
            `No golden case reads ${unchecked.join(', ')}; the pack needs a case for each setting it changes.`,
            { keys: unchecked },
          );
        }
        const outcomes = new Map<string, PackRow['outcome']>();
        for (const { row, validFrom, clamped } of plan.add) {
          if (isTableKey(row.key)) {
            // §4.5: a rate per HSN goes into Pricing's table through its port (checked above).
            await deps.tables!.insert(
              tx,
              {
                key: row.key,
                scope: row.scope,
                value: row.value,
                citation: row.citation,
                validFrom,
              },
              {
                packId: pack.id,
                pack: `${pack.pack} v${pack.version}`,
                createdBy: pack.importedBy,
                activatedBy: actor.id,
                ...(actor.requestId ? { requestId: actor.requestId } : {}),
              },
              now,
            );
            outcomes.set(row.id, { kind: 'added', validFrom: validFrom.toISOString(), clamped });
            continue;
          }
          const note = [
            `Rule pack ${pack.pack} v${pack.version}`,
            clamped ? `in force since ${row.validFrom}; on the register from its activation` : null,
            row.note,
          ]
            .filter(Boolean)
            .join('; ')
            .slice(0, 500);
          const [added] = await tx
            .insert(configValues)
            .values({
              id: row.id,
              key: row.key,
              scope: row.scope,
              value: row.value,
              validFrom,
              status: 'active',
              approval: 'two',
              citation: row.citation,
              note,
              packId: pack.id,
              createdBy: pack.importedBy,
              createdAt: now,
              activatedBy: actor.id,
              activatedAt: now,
            })
            .returning();
          await writeAudit(
            tx,
            {
              actor: { type: 'staff', id: actor.id },
              action: 'settings.value.activated',
              aggregate: { type: 'config_value', id: added!.id },
              after: {
                key: added!.key,
                scope: added!.scope,
                value: added!.value,
                status: added!.status,
                validFrom: validFrom.toISOString(),
                packId: pack.id,
              },
              ...(actor.requestId ? { requestId: actor.requestId } : {}),
            },
            clock,
          );
          await enqueueEvent(
            tx,
            ConfigSettingActivatedV1,
            {
              data: {
                key: added!.key,
                rowId: added!.id,
                scope: added!.scope,
                validFrom: validFrom.toISOString(),
              },
              producer: 'core-api',
              ...(actor.requestId ? { requestId: actor.requestId } : {}),
            },
            clock,
          );
          outcomes.set(row.id, { kind: 'added', validFrom: validFrom.toISOString(), clamped });
        }
        for (const { row, reason } of plan.skip) outcomes.set(row.id, { kind: 'skipped', reason });
        const rows = pack.manifest.rows.map((r) =>
          outcomes.has(r.id) ? { ...r, outcome: outcomes.get(r.id) } : r,
        );
        const active = await save(
          tx,
          pack,
          {
            status: 'active',
            activatedBy: actor.id,
            activatedAt: now,
            manifest: { ...pack.manifest, rows },
          },
          actor,
          'activated',
          { added: plan.add.length, skipped: plan.skip.length, late: late.length },
        );
        return active;
      });
      try {
        await deps.settings.reload();
      } catch (err) {
        // Committed: the periodic check (C9) reloads once the database answers again.
        if (deps.logger) deps.logger.error({ err }, 'settings reload after a pack failed');
      }
      // Its cases now on the register alone: what the engines answer from here on.
      return viewNow(pack);
    },

    /**
     * §10 S5: in March, Finance is reminded once a week while a yearly statutory key has no row
     * from the coming 1 April. The reminder row and its event are written together.
     */
    async remindDue(): Promise<number> {
      const now = clock.now();
      // Outside March (or with no yearly key) nothing is read: the job runs every few seconds.
      const asked = yearlyDue(registry.values(), () => [], now);
      if (!asked) return 0;
      const due = yearlyDue(registry.values(), await activeRows(db, asked.keys), now);
      if (!due) return 0;
      return db.transaction(async (tx) => {
        const [sent] = await tx
          .insert(configReminders)
          .values({ id: `${due.financialYear}:w${due.week}`, keys: due.keys, sentAt: now })
          .onConflictDoNothing()
          .returning();
        if (!sent) return 0;
        await enqueueEvent(
          tx,
          ConfigRulesDueV1,
          {
            data: {
              financialYear: due.financialYear,
              startsAt: due.startsAt.toISOString(),
              keys: due.keys,
            },
            producer: 'core-api',
          },
          clock,
        );
        return 1;
      });
    },
  };
}

/**
 * C1 at activation: a release may have tightened a bound or bound a key to a policy since the
 * import, so the accepted rows are checked against today's registry again.
 */
function assertStillValid(
  rows: readonly PackRow[],
  registry: ReadonlyMap<string, SettingDefinition>,
) {
  const problems = rows
    .filter((r) => r.decision === 'accept' && !isTableKey(r.key))
    .flatMap((r) =>
      packRowProblems(registry.get(r.key), {
        key: r.key,
        scope: r.scope,
        value: r.value as PackRowInput['value'],
        validFrom: r.validFrom,
        citation: r.citation,
      }).map((p) => `${r.key} (${r.scope}): ${p}`),
    );
  if (problems.length > 0) {
    throw new AppError(
      'PACK_INVALID',
      422,
      'Accepted rows no longer fit the settings; reopen the pack and exclude them.',
      { problems },
    );
  }
}

/**
 * §7: the register may have moved since review. An accepted row that now repeats a register row,
 * collides with one at its instant, or meets a later row nobody reviewed sends the pack back.
 */
function assertStillFits(rows: readonly PackRow[], rowsOf: (key: string) => readonly ActiveRow[]) {
  const moved = rows
    .filter((r) => r.decision === 'accept')
    .filter((r) => {
      const now = { ...r, ...changeOf(r, rowsOf(r.key)) };
      const seen = new Set(r.conflicts.map((c) => c.rowId));
      return acceptBlocked(now) !== null || now.conflicts.some((c) => !seen.has(c.rowId));
    });
  if (moved.length > 0) {
    throw new AppError(
      'PACK_CONFLICT',
      409,
      'The register changed since this pack was reviewed; reopen it and decide those rows again.',
      { rows: moved.map((r) => r.id) },
    );
  }
}

export type RulePacks = ReturnType<typeof createRulePacks>;
