// Configuration packages (docs/design/adaptability.md §10.1, D-ADAPT-16, R3-36): export the
// definitions and commercial settings in force as a `brand:config-package/1` file; import one as a
// record here (refused whole if it holds a secret, a statutory value or personal data), compared
// field by field with what is in force and waiting here; accept or exclude each item (an accepted
// item becomes a draft over what is in force now, so a change made here meanwhile is never
// overwritten unseen); and activate the import's drafts in one transaction, each under its own
// two-person rule (A2). Every step is audited; each activation announces itself as usual.
import { AppError, newId } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { desc, eq, inArray } from 'drizzle-orm';
import {
  needsTwo as settingNeedsTwo,
  scopeProblems,
  valueProblems,
  valueScopeProblems,
  type SettingDefinition,
  type VersionedValue,
} from '../settings';
import type { ItemActor } from './activation-rules';
import type { ItemDependency } from './kinds';
import { packageContext, settingsInForce, type PackageDeps } from './package-context';
import { createPackageExport } from './package-export';
import {
  activationOrder,
  changeOf,
  environmentSpecific,
  fieldDiff,
  fileSha256,
  packageRefusalsOf,
  parsePackage,
  SETTING_KIND,
  SettingBody,
  settingCarriage,
  settingKeyOf,
  slotOf,
  unmetRequirements,
  type EntryChange,
  type FieldChange,
  type PackageItem,
  type Refusal,
} from './package-rules';
import { configImports, type ConfigImport, type ImportEntry } from './package-schema';
import { configItems } from './schema';
import type { VersionedItem } from './version-rules';

/** Imports listed, newest first. */
export const IMPORTS_PAGE = 50;
/** Findings a refused package's audit lists at most (the count is always there). */
const MAX_AUDITED_REFUSALS = 100;

/** An import's item as the console shows it: the package's item against what is here now. */
export interface EntryView {
  id: string;
  kind: string;
  key: string;
  revision: number;
  checksum: string;
  environmentSpecific: boolean;
  requires: ItemDependency[];
  problems: string[];
  change: EntryChange;
  /** Why it is a conflict. */
  reason: string | null;
  /** What is in force here. */
  local: { id: string; revision: number | null; checksum: string } | null;
  /** Drafts of it made here, waiting. */
  localDrafts: { id: string; createdBy: string }[];
  diff: { changes: FieldChange[]; truncated: boolean };
  /** Whether activating it needs a second person here; null when it cannot be said. */
  twoPerson: boolean | null;
  /** What it names that is neither in force here nor activated with it. */
  unmet: ItemDependency[];
  decision: ImportEntry['decision'];
  draft: { id: string; status: string } | null;
  decidedBy: string | null;
  decidedAt: string | null;
}

export type ImportView = Omit<ConfigImport, 'entries'> & { entries: EntryView[] };

const notFound = () => new AppError('NOT_FOUND', 404, 'No such configuration import.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const closed = () =>
  new AppError('PACKAGE_CLOSED', 409, 'This import has been activated or discarded already.');

export function createConfigPackages(deps: PackageDeps) {
  const { db, clock, customise, settings } = deps;
  const { kindOf, definitions, lookup, audit, localStates, stateOf, draftStatuses } =
    packageContext(deps);
  const exportPackage = createPackageExport(deps);

  /** Whether activating a setting entry needs a second person here. */
  const settingTwo = (entry: ImportEntry, byKey: ReadonlyMap<string, SettingDefinition>) => {
    const definition = byKey.get(settingKeyOf(entry.key)?.key ?? '');
    return definition ? settingNeedsTwo(definition) : null;
  };

  /** Accepted items activated with the import: drafts that are not environment-specific. */
  const activatedWith = (entries: readonly ImportEntry[]) =>
    new Set(
      entries
        .filter((e) => e.decision === 'accepted' && e.draftId && !e.environmentSpecific)
        .map(slotOf),
    );

  /**
   * An import against what is here now, for this reader. Settings' values (here and in the
   * package) are shown only to a holder of `config:read`, as settings' own routes and the export
   * show them: Ops reads Customise (`customise:read`) without them.
   */
  async function view(row: ConfigImport, reader: ItemActor): Promise<ImportView> {
    const readsSettings = (reader.permissions as readonly string[]).includes('config:read');
    const states = await localStates(db, row.entries, row.id);
    const drafts = await draftStatuses(row.entries);
    const byKey = definitions();
    const together = activatedWith(row.entries);
    const inForceHere = (d: ItemDependency) => stateOf(states, d).inForce !== null;
    const entries = row.entries.map((entry): EntryView => {
      const local = stateOf(states, entry);
      const { change, reason } = changeOf(entry.checksum, local);
      const twoPerson =
        entry.kind === SETTING_KIND
          ? settingTwo(entry, byKey)
          : customise.check({ kind: entry.kind, key: entry.key, body: entry.body }).twoPerson;
      return {
        id: entry.id,
        kind: entry.kind,
        key: entry.key,
        revision: entry.revision,
        checksum: entry.checksum,
        environmentSpecific: entry.environmentSpecific,
        requires: entry.requires,
        problems: entry.problems,
        change,
        reason,
        local: local.inForce && {
          id: local.inForce.id,
          revision: local.inForce.revision,
          checksum: local.inForce.checksum,
        },
        localDrafts: local.drafts.map((d) => ({ id: d.id, createdBy: d.createdBy })),
        diff:
          change === 'unchanged' || (entry.kind === SETTING_KIND && !readsSettings)
            ? { changes: [], truncated: false }
            : fieldDiff(local.inForce?.body ?? null, entry.body),
        twoPerson,
        unmet: unmetRequirements(entry.requires, inForceHere, together),
        decision: entry.decision,
        draft: entry.draftId
          ? { id: entry.draftId, status: drafts.get(entry.draftId) ?? 'unknown' }
          : null,
        decidedBy: entry.decidedBy,
        decidedAt: entry.decidedAt,
      };
    });
    const { entries: _stored, ...rest } = row;
    return { ...rest, entries };
  }

  // ---- Import ----------------------------------------------------------------------------

  /** Why a package's item cannot be accepted here; empty when it can be. */
  function entryProblems(item: PackageItem, byKey: ReadonlyMap<string, SettingDefinition>) {
    if (item.kind !== SETTING_KIND) return customise.check(item).problems;
    const parts = settingKeyOf(item.key)!;
    const definition = byKey.get(parts.key);
    if (!definition) return [`${parts.key} is not a setting in this release`];
    const carriage = settingCarriage(definition);
    if (!carriage.carried) return [`not carried: ${carriage.reason}`];
    const body = SettingBody.safeParse(item.body);
    if (!body.success) return ['a setting’s body is {value}'];
    return [
      ...scopeProblems(definition, parts.scope),
      ...valueProblems(definition, body.data.value),
      ...valueScopeProblems(definition, parts.scope, body.data.value),
    ];
  }

  /**
   * A refused package audited and logged (A7): who tried, the file's SHA-256 (the aggregate, as
   * nothing is stored), and each finding's item, code and path; never a value, and a key or field
   * name that is itself a finding reads `[key]`.
   */
  async function recordRefusal(content: string, refusals: readonly Refusal[], actor: ItemActor) {
    const sha256 = fileSha256(content);
    // `reasons`, not `findings`: the audit and the logger mask a key named `findings` whole.
    const reasons = refusals
      .slice(0, MAX_AUDITED_REFUSALS)
      .map(({ kind, key, code, path }) => ({ kind, key, code, path }));
    const after = { sha256, refusals: refusals.length, reasons };
    await audit(db, actor, 'refused', sha256, after);
    if (deps.logger) {
      deps.logger.warn(
        { actorId: actor.id, ...after, requestId: actor.requestId },
        'configuration package refused',
      );
    }
  }

  /** §10.1: a package file stored as an open import, or refused (A7, A8) with every reason. */
  async function importPackage(content: string, actor: ItemActor): Promise<ImportView> {
    const parsed = parsePackage(content);
    if (!parsed.ok) {
      throw new AppError('PACKAGE_INVALID', 422, 'That file is not a configuration package.', {
        problems: parsed.problems,
      });
    }
    const { pkg } = parsed;
    const refusals = packageRefusalsOf(pkg.items, lookup(), pkg.manifest);
    if (refusals.length > 0) {
      await recordRefusal(content, refusals, actor);
      throw new AppError(
        'PACKAGE_REFUSED',
        422,
        'That package holds what may never travel: a secret, a statutory value or personal data.',
        { problems: refusals.map((r) => r.text) },
      );
    }
    const byKey = definitions();
    const entries = pkg.items.map((item, i): ImportEntry => {
      const kind = item.kind === SETTING_KIND ? undefined : kindOf(item.kind);
      const parsedBody = kind?.schema.safeParse(item.body);
      return {
        id: String(i + 1),
        kind: item.kind,
        key: item.key,
        revision: item.revision,
        body: item.body,
        checksum: item.checksum,
        // What this release's kind says the body names; the package's own list otherwise.
        requires:
          kind && parsedBody?.success
            ? (kind.dependsOn?.(parsedBody.data, item.key) ?? [])
            : item.requires,
        environmentSpecific: item.environmentSpecific || environmentSpecific(kind, item.body),
        problems: entryProblems(item, byKey),
        decision: null,
        draftId: null,
        decidedBy: null,
        decidedAt: null,
      };
    });
    const now = clock.now();
    try {
      const row = await db.transaction(async (tx) => {
        const [made] = await tx
          .insert(configImports)
          .values({
            id: newId('cpi'),
            packageId: pkg.manifest.packageId,
            packageVersion: pkg.manifest.packageVersion,
            producedAt: new Date(pkg.manifest.producedAt),
            producedBy: pkg.manifest.producedBy,
            release: pkg.manifest.release,
            environment: pkg.manifest.environment,
            kinds: pkg.manifest.kinds,
            sha256: fileSha256(content),
            entries,
            status: 'open',
            importedBy: actor.id,
            importedAt: now,
          })
          .returning();
        await audit(tx, actor, 'imported', made!.id, {
          packageId: made!.packageId,
          packageVersion: made!.packageVersion,
          release: made!.release,
          environment: made!.environment,
          items: entries.length,
          sha256: made!.sha256,
        });
        return made!;
      });
      return view(row, actor);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          'PACKAGE_ALREADY_OPEN',
          409,
          'This file is already imported and open; decide that import or discard it first.',
        );
      }
      throw error;
    }
  }

  // ---- Decisions -------------------------------------------------------------------------

  async function rowOf(exec: Db | Tx, id: string, lock = false): Promise<ConfigImport> {
    const query = exec.select().from(configImports).where(eq(configImports.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound();
    return row;
  }

  const entryOf = (row: ConfigImport, entryId: string): ImportEntry => {
    const entry = row.entries.find((e) => e.id === entryId);
    if (!entry) throw new AppError('NOT_FOUND', 404, 'No such item in this import.');
    return entry;
  };

  const withEntry = (row: ConfigImport, next: ImportEntry): ImportEntry[] =>
    row.entries.map((e) => (e.id === next.id ? next : e));

  const noteOf = (row: ConfigImport) =>
    `Configuration package ${row.packageId} v${row.packageVersion} from ${row.environment}`.slice(
      0,
      500,
    );

  /** Withdraws the draft an entry became, if it is still a draft. */
  const withdrawIn = (tx: Tx, row: ConfigImport, entry: ImportEntry, actor: ItemActor) =>
    !entry.draftId
      ? Promise.resolve()
      : entry.kind === SETTING_KIND
        ? settings.withdrawDraftIn(tx, entry.draftId, actor, row.id)
        : customise.withdrawDraftIn(tx, entry.draftId, actor, row.id);

  /**
   * An item accepted: it becomes a draft over what is in force here now. A conflict (a change
   * made here) is accepted only when the admin says so; an item already in force unchanged has
   * nothing to draft.
   */
  async function accept(
    id: string,
    entryId: string,
    actor: ItemActor,
    options: { confirmConflict?: boolean | undefined } = {},
  ): Promise<ImportView> {
    const row = await rowOf(db, id);
    if (row.status !== 'open') throw closed();
    const entry = entryOf(row, entryId);
    if (entry.problems.length > 0) {
      throw new AppError('PACKAGE_ENTRY_REFUSED', 409, 'This item cannot be accepted here.', {
        problems: entry.problems,
      });
    }
    const states = await localStates(db, [entry], row.id);
    const { change, reason } = changeOf(entry.checksum, stateOf(states, entry));
    if (change === 'unchanged') {
      throw new AppError('PACKAGE_ENTRY_UNCHANGED', 409, 'This is already in force here.');
    }
    if (change === 'conflict' && !options.confirmConflict) {
      throw new AppError(
        'PACKAGE_CONFLICT',
        409,
        'This was changed here; read the difference and confirm to replace it.',
        { reason },
      );
    }
    const note = noteOf(row);
    const prepared =
      entry.kind === SETTING_KIND
        ? null
        : await customise.prepare(
            { kind: entry.kind, key: entry.key, body: entry.body, note },
            actor,
          );
    try {
      const updated = await db.transaction(async (tx) => {
        const locked = await rowOf(tx, id, true);
        if (locked.status !== 'open') throw closed();
        const current = entryOf(locked, entryId);
        // Accepted again: the draft made before is withdrawn; the new one is over what is in
        // force now.
        await withdrawIn(tx, locked, current, actor);
        const setting = settingKeyOf(entry.key);
        // A setting has no base revision: the value in force now is kept, for activation's check.
        const baseValueId = prepared ? null : await settingInForceIdIn(tx, entry.key);
        const draft = prepared
          ? await customise.draftIn(tx, prepared, actor, locked.id)
          : await settings.draftIn(
              tx,
              setting!.key,
              { scope: setting!.scope, value: (entry.body as { value: unknown }).value, note },
              actor,
              locked.id,
            );
        const next: ImportEntry = {
          ...current,
          decision: 'accepted',
          draftId: draft.id,
          baseValueId,
          decidedBy: actor.id,
          decidedAt: clock.now().toISOString(),
        };
        const [saved] = await tx
          .update(configImports)
          .set({ entries: withEntry(locked, next) })
          .where(eq(configImports.id, id))
          .returning();
        await audit(tx, actor, 'accepted', id, {
          kind: entry.kind,
          key: entry.key,
          change,
          draftId: draft.id,
        });
        return saved!;
      });
      return view(updated, actor);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          'PACKAGE_CONFLICT',
          409,
          'Someone changed this definition at the same moment; reload and try again.',
        );
      }
      throw error;
    }
  }

  /** An item excluded: nothing of it reaches the registers; a draft it became is withdrawn. */
  async function exclude(id: string, entryId: string, actor: ItemActor): Promise<ImportView> {
    const updated = await db.transaction(async (tx) => {
      const locked = await rowOf(tx, id, true);
      if (locked.status !== 'open') throw closed();
      const current = entryOf(locked, entryId);
      await withdrawIn(tx, locked, current, actor);
      const next: ImportEntry = {
        ...current,
        decision: 'excluded',
        draftId: null,
        baseValueId: null,
        decidedBy: actor.id,
        decidedAt: clock.now().toISOString(),
      };
      const [saved] = await tx
        .update(configImports)
        .set({ entries: withEntry(locked, next) })
        .where(eq(configImports.id, id))
        .returning();
      await audit(tx, actor, 'excluded', id, { kind: current.kind, key: current.key });
      return saved!;
    });
    return view(updated, actor);
  }

  /** The import closed without activating: its drafts are withdrawn. */
  async function discard(id: string, actor: ItemActor): Promise<ImportView> {
    const updated = await db.transaction(async (tx) => {
      const locked = await rowOf(tx, id, true);
      if (locked.status !== 'open') throw closed();
      for (const entry of locked.entries) await withdrawIn(tx, locked, entry, actor);
      const [saved] = await tx
        .update(configImports)
        .set({ status: 'discarded', closedBy: actor.id, closedAt: clock.now() })
        .where(eq(configImports.id, id))
        .returning();
      await audit(tx, actor, 'discarded', id, { status: 'discarded' });
      return saved!;
    });
    return view(updated, actor);
  }

  /**
   * §10.1: every accepted draft activated in one transaction, dependencies first, each under its
   * own rule (A1: over the revision it was drafted against; A2: a two-person one by someone other
   * than its author). An import holding any two-person draft is activated by someone other than
   * its importer (D-ADAPT-3). Environment-specific items stay drafts for a person to check here.
   * Anything refused rolls back the whole import.
   */
  async function activate(id: string, actor: ItemActor): Promise<ImportView> {
    const before = await rowOf(db, id);
    if (before.status !== 'open') throw closed();
    const plan = before.entries.filter(
      (e) => e.decision === 'accepted' && e.draftId && !e.environmentSpecific,
    );
    if (plan.length === 0) {
      throw new AppError('PACKAGE_NOTHING_ACCEPTED', 409, 'Accept at least one item first.');
    }
    const states = await localStates(db, plan, before.id);
    const together = activatedWith(before.entries);
    const unmet = plan.flatMap((e) =>
      unmetRequirements(e.requires, (d) => stateOf(states, d).inForce !== null, together).map(
        (d) => `${e.kind} "${e.key}" needs ${d.kind} "${d.key}"`,
      ),
    );
    if (unmet.length > 0) {
      throw new AppError(
        'PACKAGE_REQUIREMENT_MISSING',
        409,
        'Some items name definitions neither in force here nor activated with them.',
        { problems: unmet },
      );
    }
    let updated: ConfigImport;
    try {
      updated = await db.transaction(async (tx) => {
        // The register's counter first, as every change: changes go one at a time until commit.
        await settings.bumpRevisionIn(tx);
        const locked = await rowOf(tx, id, true);
        if (locked.status !== 'open') throw closed();
        const steps = activationOrder(
          locked.entries.filter(
            (e) => e.decision === 'accepted' && e.draftId && !e.environmentSpecific,
          ),
        );
        if (await anyTwoPersonIn(tx, steps)) {
          if (actor.id === locked.importedBy) {
            throw new AppError(
              'SECOND_PERSON_REQUIRED',
              403,
              'This import holds changes a second person activates, not its importer.',
            );
          }
        }
        await assertSettingsCurrentIn(tx, steps);
        const values: VersionedValue[] = [];
        const items: VersionedItem[] = [];
        for (const step of steps) {
          if (step.kind === SETTING_KIND) {
            values.push((await settings.activateDraftIn(tx, step.draftId!, actor)).versioned);
          } else {
            items.push((await customise.activateDraftIn(tx, step.draftId!, actor)).versioned);
          }
        }
        // §10.3: the whole import is one configuration version.
        await deps.versions?.(tx, {
          source: 'package',
          actor,
          values,
          items,
          packageId: id,
          label: `Import of package ${locked.packageId} (version ${locked.packageVersion})`,
        });
        const [saved] = await tx
          .update(configImports)
          .set({ status: 'activated', activatedBy: actor.id, activatedAt: clock.now() })
          .where(eq(configImports.id, id))
          .returning();
        await audit(tx, actor, 'activated', id, {
          items: steps.map((s) => ({ kind: s.kind, key: s.key, draftId: s.draftId })),
        });
        return saved!;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          'PACKAGE_CONFLICT',
          409,
          'Something here changed at the same moment; reload the import and try again.',
        );
      }
      throw error;
    }
    for (const reload of [settings.reload, customise.reload]) {
      try {
        await reload();
      } catch (err) {
        // Committed: the periodic check reloads once the database answers again.
        if (deps.logger) deps.logger.error({ err }, 'reload after a package activation failed');
      }
    }
    return view(updated, actor);
  }

  /** The value in force here now for a setting's item key (`<key>@<scope>`): its id, or null. */
  async function settingInForceIdIn(tx: Tx, itemKey: string): Promise<string | null> {
    const rows = await settings.packageStateIn(tx, [settingKeyOf(itemKey)!.key]);
    return settingsInForce(rows, clock.now()).get(itemKey)?.id ?? null;
  }

  /**
   * A1 for settings, read in the transaction under the counter's lock: the value in force here
   * is still the one each was accepted over, so a value set here meanwhile is never replaced
   * unseen (values have no `base_revision`; items' own step checks theirs).
   */
  async function assertSettingsCurrentIn(tx: Tx, steps: readonly ImportEntry[]): Promise<void> {
    const values = steps.filter((s) => s.kind === SETTING_KIND);
    if (values.length === 0) return;
    const keys = [...new Set(values.map((s) => settingKeyOf(s.key)!.key))];
    const inForce = settingsInForce(await settings.packageStateIn(tx, keys), clock.now());
    const stale = values.filter(
      (s) => (inForce.get(s.key)?.id ?? null) !== (s.baseValueId ?? null),
    );
    if (stale.length > 0) {
      throw new AppError(
        'ITEM_STALE',
        409,
        'A value was changed here since it was accepted; read the difference and accept it again.',
        { problems: stale.map((s) => `setting "${s.key}" changed here since it was accepted`) },
      );
    }
  }

  /** Whether any of these drafts needs a second person (D-ADAPT-3, C5). */
  async function anyTwoPersonIn(tx: Tx, steps: readonly ImportEntry[]): Promise<boolean> {
    const itemIds = steps.filter((s) => s.kind !== SETTING_KIND).map((s) => s.draftId!);
    if (itemIds.length > 0) {
      const rows = await tx
        .select({ twoPerson: configItems.twoPerson })
        .from(configItems)
        .where(inArray(configItems.id, itemIds));
      if (rows.some((r) => r.twoPerson)) return true;
    }
    const valueIds = steps.filter((s) => s.kind === SETTING_KIND).map((s) => s.draftId!);
    if (valueIds.length === 0) return false;
    const values = await settings.packageDraftsIn(tx, valueIds);
    return values.some((v) => v.approval === 'two');
  }

  return {
    export: exportPackage,
    import: importPackage,
    accept,
    exclude,
    discard,
    activate,
    /** One import, compared with what is here now. */
    get: async (id: string, reader: ItemActor) => view(await rowOf(db, id), reader),
    /** The newest imports, without their items. */
    async list() {
      return db
        .select({
          id: configImports.id,
          packageId: configImports.packageId,
          packageVersion: configImports.packageVersion,
          producedAt: configImports.producedAt,
          producedBy: configImports.producedBy,
          release: configImports.release,
          environment: configImports.environment,
          kinds: configImports.kinds,
          sha256: configImports.sha256,
          status: configImports.status,
          importedBy: configImports.importedBy,
          importedAt: configImports.importedAt,
          activatedBy: configImports.activatedBy,
          activatedAt: configImports.activatedAt,
          closedBy: configImports.closedBy,
          closedAt: configImports.closedAt,
        })
        .from(configImports)
        .orderBy(desc(configImports.importedAt))
        .limit(IMPORTS_PAGE);
    },
  };
}

export type ConfigPackages = ReturnType<typeof createConfigPackages>;
