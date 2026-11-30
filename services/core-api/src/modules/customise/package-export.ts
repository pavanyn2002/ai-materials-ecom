// Exporting a configuration package (docs/design/adaptability.md §10.1, R3-36): the definitions
// and commercial and brand settings in force, of the kinds asked for, as a
// `brand:config-package/1` file with its SHA-256. Never a secret, personal data, a statutory value
// or a record (A7, A8); environment-specific items only when asked; what is left out is listed
// with the reason.
import { AppError, newId } from '@platform/kernel';
import { inArray } from 'drizzle-orm';
import { needsTwo as settingNeedsTwo } from '../settings';
import type { ItemActor } from './activation-rules';
import type { ItemKind } from './kinds';
import { packageContext, settingsInForce, type PackageDeps } from './package-context';
import {
  checksumOf,
  CONFIG_PACKAGE_FORMAT,
  environmentSpecific,
  fileSha256,
  packageRefusals,
  SETTING_KIND,
  settingCarriage,
  type ConfigPackage,
  type PackageItem,
} from './package-rules';
import { configItems } from './schema';

/** What an export asks for: kinds (`setting` for settings), keys, environment-specific items. */
export interface ExportSelection {
  kinds: readonly string[];
  /** Item keys, or setting keys (any scope) or `<setting key>@<scope>`; all when absent. */
  keys?: readonly string[] | undefined;
  includeEnvironment?: boolean | undefined;
}

/** An item left out of an export, and why. */
export interface LeftOut {
  kind: string;
  key: string;
  reason: string;
}

/** An export: the file's name, its SHA-256 and text, and what was left out. */
export interface ExportedPackage {
  fileName: string;
  sha256: string;
  content: string;
  left: LeftOut[];
}

const has = (actor: ItemActor, permission: string) =>
  (actor.permissions as readonly string[]).includes(permission);

export function createPackageExport(deps: PackageDeps) {
  const { db, clock, customise, settings } = deps;
  const release = deps.release ?? { version: 'local', environment: 'development' };
  const { kindOf, lookup, audit } = packageContext(deps);

  /** Settings in force that travel, as package items. */
  async function settingItems(keys: ReadonlySet<string> | null, left: LeftOut[]) {
    const carried = settings
      .definitions()
      .filter(
        (d) => settingCarriage(d).carried && (!keys || keys.has(d.key) || anyScope(keys, d.key)),
      );
    const byKey = new Map(carried.map((d) => [d.key, d]));
    const state = await settings.packageStateIn(db, [...byKey.keys()]);
    const look = lookup();
    const items: PackageItem[] = [];
    const inForce = [...settingsInForce(state, clock.now())].sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [itemKey, row] of inForce) {
      if (keys && !keys.has(row.key) && !keys.has(itemKey)) continue;
      const body = { value: row.value };
      const refused = packageRefusals([{ kind: SETTING_KIND, key: itemKey, body }], look);
      if (refused.length > 0) {
        left.push({ kind: SETTING_KIND, key: itemKey, reason: refused.join('; ') });
        continue;
      }
      items.push({
        kind: SETTING_KIND,
        key: itemKey,
        revision: 0,
        body,
        checksum: checksumOf(body),
        requires: [],
        twoPerson: settingNeedsTwo(byKey.get(row.key)!),
        environmentSpecific: false,
      });
    }
    return items;
  }

  /** Definitions in force of these kinds, as package items. */
  async function definitionItems(
    kinds: readonly ItemKind[],
    keys: ReadonlySet<string> | null,
    includeEnvironment: boolean,
    left: LeftOut[],
  ) {
    const { items: inForce } = await customise.forServices(kinds.map((k) => k.kind));
    const chosen = inForce.filter((i) => !keys || keys.has(i.key));
    const flags =
      chosen.length === 0
        ? []
        : await db
            .select({ id: configItems.id, twoPerson: configItems.twoPerson })
            .from(configItems)
            .where(
              inArray(
                configItems.id,
                chosen.map((i) => i.itemId),
              ),
            );
    const twoPerson = new Map(flags.map((f) => [f.id, f.twoPerson]));
    const look = lookup();
    const items: PackageItem[] = [];
    for (const item of chosen) {
      const kind = kindOf(item.kind)!;
      const env = environmentSpecific(kind, item.body);
      if (env && !includeEnvironment) {
        left.push({ kind: item.kind, key: item.key, reason: 'environment-specific' });
        continue;
      }
      const refused = packageRefusals([item], look);
      if (refused.length > 0) {
        left.push({ kind: item.kind, key: item.key, reason: refused.join('; ') });
        continue;
      }
      const parsed = kind.schema.safeParse(item.body);
      items.push({
        kind: item.kind,
        key: item.key,
        revision: item.revision,
        body: item.body,
        checksum: checksumOf(item.body),
        requires: parsed.success ? (kind.dependsOn?.(parsed.data, item.key) ?? []) : [],
        twoPerson: twoPerson.get(item.itemId) ?? true,
        environmentSpecific: env,
      });
    }
    return items;
  }

  /**
   * §10.1: the items in force of the chosen kinds as a package file and its SHA-256, with what
   * was left out and why. Settings also need `config:read`; statutory kinds never travel.
   */
  return async function exportPackage(
    selection: ExportSelection,
    actor: ItemActor,
  ): Promise<ExportedPackage> {
    const names = [...new Set(selection.kinds)];
    const unknown = names.filter((n) => n !== SETTING_KIND && !kindOf(n));
    if (unknown.length > 0) {
      throw new AppError('PACKAGE_INVALID', 422, 'Those kinds are not in this release.', {
        problems: unknown.map((n) => `${n} is not a kind in this release`),
      });
    }
    const kinds = names.filter((n) => n !== SETTING_KIND).map((n) => kindOf(n)!);
    const never = kinds.filter((k) => k.statutory || k.packaging?.exportable === false);
    if (never.length > 0) {
      throw new AppError('PACKAGE_INVALID', 422, 'Those kinds never travel in a package.', {
        problems: never.map((k) => `${k.kind}: never carried`),
      });
    }
    if (names.includes(SETTING_KIND) && !has(actor, 'config:read')) {
      throw new AppError('FORBIDDEN', 403, 'Exporting settings needs config:read.');
    }
    const keys = selection.keys && selection.keys.length > 0 ? new Set(selection.keys) : null;
    const left: LeftOut[] = [];
    const items = [
      ...(await definitionItems(kinds, keys, selection.includeEnvironment === true, left)),
      ...(names.includes(SETTING_KIND) ? await settingItems(keys, left) : []),
    ];
    const now = clock.now();
    const pkg: ConfigPackage = {
      format: CONFIG_PACKAGE_FORMAT,
      manifest: {
        packageId: newId('cpk'),
        packageVersion: Number(await settings.revisionIn(db)),
        producedAt: now.toISOString(),
        producedBy: actor.id,
        release: release.version,
        environment: release.environment,
        kinds: names,
        includesEnvironment: selection.includeEnvironment === true,
      },
      items,
    };
    const content = `${JSON.stringify(pkg, null, 2)}\n`;
    const sha256 = fileSha256(content);
    await audit(db, actor, 'exported', pkg.manifest.packageId, {
      kinds: names,
      items: items.length,
      left: left.length,
      sha256,
    });
    const day = now.toISOString().slice(0, 10).replaceAll('-', '');
    return {
      fileName: `config-${release.environment}-${day}-v${pkg.manifest.packageVersion}.json`,
      sha256,
      content,
      left,
    };
  };
}

/** Whether a key list names a setting in some scope (`<key>@<scope>`). */
const anyScope = (keys: ReadonlySet<string>, key: string) =>
  [...keys].some((k) => k.startsWith(`${key}@`));
