// Comparing a configuration package with this deployment (docs/design/adaptability.md §10.4,
// R3-39): the drift report behind `pnpm config:diff`. Each item of the package against what is in
// force here (new, unchanged, changed or conflict, with the field-level diff), and the items in
// force here of the package's kinds that the package lacks. Every item here says who made it: an
// import (the `package_id` R3-36 keeps on revisions and values), a seed, or a person here, so a
// difference made by hand stands out. Nothing is stored and nothing is drafted.
import { AppError } from '@platform/kernel';
import { inArray } from 'drizzle-orm';
import type { ItemActor } from './activation-rules';
import type { ItemKind } from './kinds';
import { packageContext, settingsInForce, type PackageDeps } from './package-context';
import {
  changeOf,
  checksumOf,
  environmentSpecific,
  fieldDiff,
  packageRefusals,
  parsePackage,
  SETTING_KIND,
  settingCarriage,
  slotOf,
  type EntryChange,
  type FieldChange,
} from './package-rules';
import { configItems } from './schema';

/** Who made what is in force here. */
export const ORIGINS = ['import', 'seed', 'person'] as const;
export type Origin = (typeof ORIGINS)[number];

export interface Provenance {
  origin: Origin;
  /** The configuration import (`cpi_…`) that drafted it, when an import did. */
  importId: string | null;
  /** The staff id that drafted it, or `system`. */
  createdBy: string;
}

/**
 * A revision's or value's maker: an import when it carries the import's id, a seed when the
 * platform wrote it (`system`), else a person here, by hand. Pure.
 */
export function provenanceOf(row: { createdBy: string; packageId: string | null }): Provenance {
  if (row.packageId) return { origin: 'import', importId: row.packageId, createdBy: row.createdBy };
  return {
    origin: row.createdBy === 'system' ? 'seed' : 'person',
    importId: null,
    createdBy: row.createdBy,
  };
}

/** What is in force here for an item. */
export interface HereState {
  /** Null for a setting. */
  revision: number | null;
  checksum: string;
  provenance: Provenance;
}

/** One item of the package against this deployment. */
export interface DriftEntry {
  kind: string;
  key: string;
  change: EntryChange;
  /** Why it is a conflict. */
  reason: string | null;
  here: HereState | null;
  diff: { changes: FieldChange[]; truncated: boolean };
}

/** An item in force here, of a kind the package carries, that the package lacks. */
export interface OnlyHere extends HereState {
  kind: string;
  key: string;
}

export interface DriftReport {
  package: {
    packageId: string;
    packageVersion: number;
    producedAt: string;
    release: string;
    environment: string;
    kinds: string[];
    includesEnvironment: boolean;
  };
  /** This deployment. */
  here: { version: string; environment: string };
  entries: DriftEntry[];
  onlyHere: OnlyHere[];
  /** Differences whose side here was made by a person here (an entry or an item only here). */
  byHand: number;
}

const has = (actor: ItemActor, permission: string) =>
  (actor.permissions as readonly string[]).includes(permission);

/** Whether an item counts as a difference made by hand here. */
export const madeByHand = (here: HereState | null): boolean => here?.provenance.origin === 'person';

export function createPackageCompare(deps: PackageDeps) {
  const { db, clock, customise, settings } = deps;
  const release = deps.release ?? { version: 'local', environment: 'development' };
  const { kindOf, lookup, localStates, stateOf } = packageContext(deps);

  /** Definitions in force of these kinds that the package lacks, as an export would carry them. */
  async function itemsOnlyHere(
    kindNames: readonly string[],
    inPackage: ReadonlySet<string>,
    includeEnvironment: boolean,
  ): Promise<OnlyHere[]> {
    const kinds = kindNames
      .map((name) => kindOf(name))
      .filter((k): k is ItemKind => !!k && !k.statutory && k.packaging?.exportable !== false);
    if (kinds.length === 0) return [];
    const { items } = await customise.forServices(kinds.map((k) => k.kind));
    const look = lookup();
    const extra = items.filter(
      (item) =>
        !inPackage.has(slotOf(item)) &&
        (includeEnvironment || !environmentSpecific(kindOf(item.kind), item.body)) &&
        packageRefusals([item], look).length === 0,
    );
    if (extra.length === 0) return [];
    const rows = await db
      .select({
        id: configItems.id,
        createdBy: configItems.createdBy,
        packageId: configItems.packageId,
      })
      .from(configItems)
      .where(
        inArray(
          configItems.id,
          extra.map((item) => item.itemId),
        ),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    return extra.map((item) => ({
      kind: item.kind,
      key: item.key,
      revision: item.revision,
      checksum: checksumOf(item.body),
      provenance: provenanceOf(byId.get(item.itemId) ?? { createdBy: 'system', packageId: null }),
    }));
  }

  /** Commercial and brand settings in force here that the package lacks. */
  async function settingsOnlyHere(inPackage: ReadonlySet<string>): Promise<OnlyHere[]> {
    const carried = settings.definitions().filter((d) => settingCarriage(d).carried);
    const rows = await settings.packageStateIn(
      db,
      carried.map((d) => d.key),
    );
    const look = lookup();
    const found: OnlyHere[] = [];
    const inForce = [...settingsInForce(rows, clock.now())].sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [itemKey, row] of inForce) {
      if (inPackage.has(slotOf({ kind: SETTING_KIND, key: itemKey }))) continue;
      const body = { value: row.value };
      if (packageRefusals([{ kind: SETTING_KIND, key: itemKey, body }], look).length > 0) continue;
      found.push({
        kind: SETTING_KIND,
        key: itemKey,
        revision: null,
        checksum: checksumOf(body),
        provenance: provenanceOf(row),
      });
    }
    return found;
  }

  /**
   * §10.4: a package file against what is in force here, item by item and field by field, with
   * what is here only and who made each side here. Settings need `config:read` as an export's do;
   * a file that may never travel is refused as an import refuses it.
   */
  return async function comparePackage(content: string, actor: ItemActor): Promise<DriftReport> {
    const parsed = parsePackage(content);
    if (!parsed.ok) {
      throw new AppError('PACKAGE_INVALID', 422, 'That file is not a configuration package.', {
        problems: parsed.problems,
      });
    }
    const { pkg } = parsed;
    if (pkg.manifest.kinds.includes(SETTING_KIND) && !has(actor, 'config:read')) {
      throw new AppError('FORBIDDEN', 403, 'Comparing settings needs config:read.');
    }
    const refusals = packageRefusals(pkg.items, lookup());
    if (refusals.length > 0) {
      throw new AppError(
        'PACKAGE_REFUSED',
        422,
        'That package holds what may never travel: a secret, a statutory value or personal data.',
        { problems: refusals },
      );
    }
    const states = await localStates(db, pkg.items, null);
    const entries = pkg.items.map((item): DriftEntry => {
      const local = stateOf(states, item);
      const { change, reason } = changeOf(item.checksum, local);
      const inForce = local.inForce;
      return {
        kind: item.kind,
        key: item.key,
        change,
        reason,
        here: inForce && {
          revision: inForce.revision,
          checksum: inForce.checksum,
          provenance: provenanceOf(inForce),
        },
        diff:
          change === 'unchanged'
            ? { changes: [], truncated: false }
            : fieldDiff(inForce?.body ?? null, item.body),
      };
    });
    const inPackage = new Set(pkg.items.map(slotOf));
    const kinds = pkg.manifest.kinds;
    const onlyHere = [
      ...(await itemsOnlyHere(
        kinds.filter((k) => k !== SETTING_KIND),
        inPackage,
        pkg.manifest.includesEnvironment,
      )),
      ...(kinds.includes(SETTING_KIND) ? await settingsOnlyHere(inPackage) : []),
    ];
    const byHand =
      entries.filter((e) => e.change !== 'unchanged' && madeByHand(e.here)).length +
      onlyHere.filter((o) => madeByHand(o)).length;
    return {
      package: {
        packageId: pkg.manifest.packageId,
        packageVersion: pkg.manifest.packageVersion,
        producedAt: pkg.manifest.producedAt,
        release: pkg.manifest.release,
        environment: pkg.manifest.environment,
        kinds: pkg.manifest.kinds,
        includesEnvironment: pkg.manifest.includesEnvironment,
      },
      here: { version: release.version, environment: release.environment },
      entries,
      onlyHere,
      byHand,
    };
  };
}

export type ComparePackage = ReturnType<typeof createPackageCompare>;
