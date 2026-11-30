// The feature catalogue (docs/design/platform-mode.md §6, TP-00): one registry of every optional
// feature, each a boolean `<module>.<feature>.enabled` setting on the register, with what it does,
// which deployment mode it suits, its default per mode (the setting's own `default` and
// `modeDefaults`), whether a business may have its own value (the setting allows `party`), what it
// depends on, and the mode gate it sits behind. Adding a feature is one typed line in
// `src/feature-catalogue.ts`; the checks below run at boot and in the tests. Pure.
import {
  featureOn,
  PLATFORM_MODES,
  type PlatformFeature,
  type PlatformMode,
} from '@platform/kernel';
import { needsTwo, type SettingDefinition } from './registry';

export interface FeatureEntry {
  /** The feature's switch: a boolean setting whose key ends `.enabled`. */
  key: string;
  /** What it does, in a sentence, for Ops' Features page. */
  does: string;
  /** The deployment modes it suits (both, for most). */
  suits: readonly PlatformMode[];
  /** Other features (their keys) it needs on to be of use: Ops are warned, nothing is forced. */
  dependsOn?: readonly string[] | undefined;
  /** A mode gate (the kernel's table) it sits behind: off in a mode where the gate is off. */
  gate?: PlatformFeature | undefined;
  /**
   * A money or contract term (a delay credit, a holdback, workers' terms, price variation): ships
   * off in every mode until the owner's lawyer and CA have reviewed it (plan Phase FN, TP rows).
   */
  reviewFirst?: boolean | undefined;
}

/** One line per feature: `defineFeature('x.y.enabled', { does, suits, ... })`. */
export const defineFeature = (key: string, rest: Omit<FeatureEntry, 'key'>): FeatureEntry => ({
  key,
  ...rest,
});

/**
 * `*.enabled` settings that are not optional features: statutory guards whose switch a company's
 * accountant sets, never a product choice. Every other `*.enabled` key must be in the catalogue.
 */
export const NOT_FEATURES: readonly string[] = [
  'tax.cash_receipts.enabled',
  'tax.labour_levy.enabled',
  'labour.pf.enabled',
  'labour.esi.enabled',
  // FG-03 (msme-payments.md MP1): the MSMED Act's days to pay a Udyam supplier.
  'commerce.msme_payments.enabled',
];

/** Each mode's default of a feature's setting: its `default` (saas) and its `modeDefaults`. */
export function defaultsOf(setting: SettingDefinition): Record<PlatformMode, boolean> {
  const own = setting.modeDefaults ?? {};
  return Object.fromEntries(
    PLATFORM_MODES.map((mode) => [mode, Boolean(mode in own ? own[mode] : setting.default)]),
  ) as Record<PlatformMode, boolean>;
}

/** §6: why the catalogue does not fit the registry; empty when it does. Run at boot. */
export function catalogueProblems(
  entries: readonly FeatureEntry[],
  definitions: readonly SettingDefinition[],
): string[] {
  const byKey = new Map(definitions.map((d) => [d.key, d]));
  const keys = new Set(entries.map((e) => e.key));
  const seen = new Set<string>();
  const problems = entries.flatMap((entry) => {
    const found: string[] = [];
    const setting = byKey.get(entry.key);
    if (seen.has(entry.key)) found.push('is listed twice');
    seen.add(entry.key);
    if (!entry.key.endsWith('.enabled')) found.push('a feature’s key ends .enabled');
    if (!setting) found.push('is not a declared setting');
    else {
      if (setting.type.kind !== 'boolean') found.push('a feature’s setting is a boolean');
      if (setting.kind === 'statutory') found.push('a statutory key is not an optional feature');
      if (entry.reviewFirst && Object.values(defaultsOf(setting)).some(Boolean)) {
        found.push('a money or contract term ships off in every mode');
      }
    }
    if (entry.suits.length === 0) found.push('suits no mode');
    if (entry.does.trim().length < 10) found.push('says what it does');
    for (const dep of entry.dependsOn ?? []) {
      if (!keys.has(dep)) found.push(`depends on ${dep}, which is not a feature`);
      if (dep === entry.key) found.push('depends on itself');
    }
    return found.map((p) => `${entry.key}: ${p}`);
  });
  return [...problems, ...cycleProblems(entries)];
}

/** No feature depends on itself through others. */
function cycleProblems(entries: readonly FeatureEntry[]): string[] {
  const deps = new Map(entries.map((e) => [e.key, e.dependsOn ?? []]));
  const reaches = (from: string, target: string, seen: Set<string>): boolean =>
    (deps.get(from) ?? []).some(
      (next) => next === target || (!seen.has(next) && reaches(next, target, seen.add(next))),
    );
  return entries
    .filter((e) => reaches(e.key, e.key, new Set()))
    .map((e) => `${e.key}: depends on itself through others`);
}

/** Every `*.enabled` boolean setting not in the catalogue nor `NOT_FEATURES`. */
export function uncatalogued(
  entries: readonly FeatureEntry[],
  definitions: readonly SettingDefinition[],
): string[] {
  const listed = new Set([...entries.map((e) => e.key), ...NOT_FEATURES]);
  return definitions
    .filter((d) => d.key.endsWith('.enabled') && d.type.kind === 'boolean' && !listed.has(d.key))
    .map((d) => d.key);
}

/** Throws at boot when the catalogue is unsound or a switch is missing from it. */
export function assertCatalogue(
  entries: readonly FeatureEntry[],
  definitions: readonly SettingDefinition[],
): void {
  const missing = uncatalogued(entries, definitions).map((k) => `${k}: is not in the catalogue`);
  const problems = [...catalogueProblems(entries, definitions), ...missing];
  if (problems.length > 0) throw new Error(`Feature catalogue: ${problems.join('; ')}`);
}

/** A feature as Ops' page and the apps see it, at one instant. */
export interface FeatureView {
  key: string;
  label: string;
  group: string;
  does: string;
  suits: PlatformMode[];
  defaults: Record<PlatformMode, boolean>;
  /** The deployment's value (scope `default`) now. */
  value: boolean;
  /** The value counts: the gate is on in this mode. */
  gateOn: boolean;
  gate: PlatformFeature | null;
  /** On for the deployment: its value and its gate. */
  on: boolean;
  /** A business may have its own value (the setting allows `party`). */
  businessOverride: boolean;
  dependsOn: string[];
  /** Of `dependsOn`, those off now: Ops' warning. */
  missing: string[];
  reviewFirst: boolean;
  /** Ops switch it here (immediate); a dated key changes in the Settings console. */
  immediate: boolean;
  approval: 'one' | 'two';
}

/** §6: each feature's view, from the registry and a read of each value (`valueOf`). */
export function featureViews(
  entries: readonly FeatureEntry[],
  definitionOf: (key: string) => SettingDefinition,
  valueOf: (setting: SettingDefinition) => unknown,
  mode: PlatformMode,
): FeatureView[] {
  const base = entries.map((entry) => {
    const setting = definitionOf(entry.key);
    const value = valueOf(setting) === true;
    const gateOn = entry.gate ? featureOn(mode, entry.gate) : true;
    return { entry, setting, value, gateOn, on: value && gateOn };
  });
  const onByKey = new Map(base.map((b) => [b.entry.key, b.on]));
  return base.map(({ entry, setting, value, gateOn, on }) => ({
    key: entry.key,
    label: setting.label,
    group: setting.group,
    does: entry.does,
    suits: [...entry.suits],
    defaults: defaultsOf(setting),
    value,
    gateOn,
    gate: entry.gate ?? null,
    on,
    businessOverride: setting.scopes.includes('party'),
    dependsOn: [...(entry.dependsOn ?? [])],
    missing: (entry.dependsOn ?? []).filter((dep) => !onByKey.get(dep)),
    reviewFirst: entry.reviewFirst ?? false,
    immediate: setting.timing === 'immediate',
    approval: needsTwo(setting) ? 'two' : 'one',
  }));
}
