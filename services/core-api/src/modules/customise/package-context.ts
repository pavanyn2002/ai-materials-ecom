// What configuration packages' export, import and comparison share (docs/design/adaptability.md
// §10.1, R3-36): their dependencies, the kinds and settings this release declares, the audit, and
// what is in force and waiting here for a package's items.
import { writeAudit } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, inArray } from 'drizzle-orm';
import type { SettingDefinition, Settings } from '../settings';
import type { ItemActor } from './activation-rules';
import type { ItemKind } from './kinds';
import {
  checksumOf,
  SETTING_KIND,
  settingItemKey,
  settingKeyOf,
  slotOf,
  type LocalState,
} from './package-rules';
import type { ImportEntry } from './package-schema';
import { configItems } from './schema';
import type { Customise } from './service';
import type { VersionRecorder } from './version-rules';

export interface PackageDeps {
  db: Db;
  clock: Clock;
  customise: Customise;
  settings: Settings;
  /** The image's version and this deployment's name, written into every export's manifest. */
  release?: { version: string; environment: string } | undefined;
  /** Configuration versions (§10.3): an activated import records one; unset, none is recorded. */
  versions?: VersionRecorder | undefined;
  logger?: Logger | false | undefined;
}

export type SettingRow = Awaited<ReturnType<Settings['packageStateIn']>>[number];

/** The value in force for each key and scope: an immediate key's latest active row started. */
export function settingsInForce(rows: readonly SettingRow[], now: Date): Map<string, SettingRow> {
  const latest = new Map<string, SettingRow>();
  for (const row of rows) {
    if (row.status !== 'active' || !row.validFrom || row.validFrom > now) continue;
    const slot = settingItemKey(row.key, row.scope);
    const seen = latest.get(slot);
    if (!seen || seen.validFrom! < row.validFrom) latest.set(slot, row);
  }
  return latest;
}

/** The kinds and settings this release declares, and the package audit, over the deps. */
export function packageContext(deps: PackageDeps) {
  const { db, clock, customise, settings } = deps;
  const kindOf = (name: string): ItemKind | undefined =>
    customise.kinds().find((k) => k.kind === name);
  const definitions = (): Map<string, SettingDefinition> =>
    new Map(settings.definitions().map((d) => [d.key, d]));
  const lookup = () => {
    const byKey = definitions();
    return { kind: kindOf, setting: (key: string) => byKey.get(key) };
  };

  const audit = (
    exec: Db | Tx,
    actor: ItemActor,
    action: string,
    id: string,
    after: Record<string, unknown>,
  ) =>
    writeAudit(
      exec,
      {
        actor: { type: 'staff', id: actor.id },
        action: `customise.package.${action}`,
        aggregate: { type: 'config_import', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * What is in force and waiting here for each entry, by `slotOf`: the active revision or value
   * and the open drafts not made by this import.
   */
  async function localStates(
    exec: Db | Tx,
    entries: readonly Pick<ImportEntry, 'kind' | 'key'>[],
    importId: string | null,
  ): Promise<Map<string, LocalState>> {
    const states = new Map<string, LocalState>();
    const stateAt = (slot: string) => {
      const state = states.get(slot) ?? { inForce: null, drafts: [] };
      states.set(slot, state);
      return state;
    };
    const notOurs = (packageId: string | null) => packageId === null || packageId !== importId;
    const itemEntries = entries.filter((e) => e.kind !== SETTING_KIND);
    if (itemEntries.length > 0) {
      const wanted = new Set(itemEntries.map(slotOf));
      const rows = await exec
        .select({
          id: configItems.id,
          kind: configItems.kind,
          key: configItems.key,
          revision: configItems.revision,
          status: configItems.status,
          body: configItems.body,
          bodySha256: configItems.bodySha256,
          createdBy: configItems.createdBy,
          packageId: configItems.packageId,
        })
        .from(configItems)
        .where(
          and(
            inArray(configItems.kind, [...new Set(itemEntries.map((e) => e.kind))]),
            inArray(configItems.status, ['active', 'draft']),
          ),
        );
      for (const row of rows) {
        const slot = slotOf(row);
        if (!wanted.has(slot)) continue;
        if (row.status === 'active') {
          stateAt(slot).inForce = {
            id: row.id,
            revision: row.revision,
            checksum: row.bodySha256,
            body: row.body,
            createdBy: row.createdBy,
            packageId: row.packageId,
          };
        } else if (notOurs(row.packageId)) {
          stateAt(slot).drafts.push({
            id: row.id,
            createdBy: row.createdBy,
            packageId: row.packageId,
          });
        }
      }
    }
    const settingEntries = entries.filter((e) => e.kind === SETTING_KIND);
    if (settingEntries.length > 0) {
      const keys = new Set(settingEntries.map((e) => settingKeyOf(e.key)?.key ?? ''));
      const rows = await settings.packageStateIn(exec, [...keys]);
      for (const [itemKey, row] of settingsInForce(rows, clock.now())) {
        const body = { value: row.value };
        stateAt(slotOf({ kind: SETTING_KIND, key: itemKey })).inForce = {
          id: row.id,
          revision: null,
          checksum: checksumOf(body),
          body,
          createdBy: row.createdBy,
          packageId: row.packageId,
        };
      }
      for (const row of rows) {
        if (row.status !== 'draft' || !notOurs(row.packageId)) continue;
        const slot = slotOf({ kind: SETTING_KIND, key: settingItemKey(row.key, row.scope) });
        const { id, createdBy, packageId } = row;
        stateAt(slot).drafts.push({ id, createdBy, packageId });
      }
    }
    return states;
  }

  const stateOf = (
    states: ReadonlyMap<string, LocalState>,
    entry: { kind: string; key: string },
  ): LocalState => states.get(slotOf(entry)) ?? { inForce: null, drafts: [] };

  /** The status of the drafts accepted entries became, by draft id. */
  async function draftStatuses(entries: readonly ImportEntry[]): Promise<Map<string, string>> {
    const statuses = new Map<string, string>();
    const itemIds = entries.flatMap((e) => (e.draftId?.startsWith('cfi_') ? [e.draftId] : []));
    if (itemIds.length > 0) {
      const rows = await db
        .select({ id: configItems.id, status: configItems.status })
        .from(configItems)
        .where(inArray(configItems.id, itemIds));
      for (const r of rows) statuses.set(r.id, r.status);
    }
    const valueIds = entries.flatMap((e) => (e.draftId?.startsWith('cfv_') ? [e.draftId] : []));
    if (valueIds.length > 0) {
      for (const r of await settings.packageDraftsIn(db, valueIds)) statuses.set(r.id, r.status);
    }
    return statuses;
  }

  return { kindOf, definitions, lookup, audit, localStates, stateOf, draftStatuses };
}

export type PackageContext = ReturnType<typeof packageContext>;
