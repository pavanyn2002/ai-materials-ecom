// The settings registry (docs/design/configuration.md §2, §5, C1, C5): every setting declared once,
// in code, by the module that reads it; the console is generated from these definitions. Checked
// at boot. Pure.
import type { Permission } from '@platform/authz';
import { DEFAULT_PLATFORM_MODE, PLATFORM_MODES, type PlatformMode } from '@platform/kernel';
import type { BoundPolicy } from './policy-rules';
import { problemsOf, type RecordsType, type SettingType, type ValueOf } from './types';

export const SETTING_KINDS = ['statutory', 'commercial', 'brand'] as const;
export const SETTING_TIMINGS = ['dated', 'immediate'] as const;
export const SETTING_APPROVALS = ['one', 'two'] as const;
/** The dimensions a value may be scoped by (§2); `default` is the unscoped value. */
export const SCOPE_DIMENSIONS = [
  'default',
  'state',
  'category',
  'service',
  'party',
  'code',
  'tier',
  'purpose',
  /** A withholding head (`head:ECOM_TDS`, adaptability.md §4.3). */
  'head',
] as const;
export const SETTING_UNITS = [
  'count',
  'minutes',
  'hours',
  'days',
  'hourOfDay',
  'bps',
  'paise',
  'text',
  'flag',
  'choice',
  'colour',
] as const;

export type SettingKind = (typeof SETTING_KINDS)[number];
export type SettingTiming = (typeof SETTING_TIMINGS)[number];
export type SettingApproval = (typeof SETTING_APPROVALS)[number];
export type ScopeDimension = (typeof SCOPE_DIMENSIONS)[number];
export type SettingUnit = (typeof SETTING_UNITS)[number];

export interface SettingDefinition<T extends SettingType = SettingType> {
  /** `<module>.<area>.<name>`, lowercase. */
  key: string;
  type: T;
  unit: SettingUnit;
  /** The value while no active row exists (C6); the constant it replaced (C10). */
  default: ValueOf<T>;
  /**
   * The shipped default in another deployment mode (platform-mode.md M4, TV-01), where it differs
   * from `default` (which is saas's). Never on a statutory key: those have no silent default (C6).
   * Checked against the type at boot (`registryProblems`), as `default` is.
   */
  modeDefaults?: Partial<Record<PlatformMode, unknown>> | undefined;
  kind: SettingKind;
  timing: SettingTiming;
  approval: SettingApproval;
  /** Who may draft a value; activation also needs `config:activate` when two people decide. */
  edit: Permission;
  scopes: readonly ScopeDimension[];
  /** Served to the apps by `GET /v1/settings/public`. */
  public: boolean;
  /** A published policy whose next version is activated with each of its values (C7). */
  policy?: BoundPolicy | undefined;
  tags?: readonly string[] | undefined;
  /**
   * Scopes this key does not hold yet, each with where its value is (adaptability.md §4.3): a
   * withholding head's rate is still its old key for one release. A value in one is refused.
   */
  held?: Readonly<Record<string, string>> | undefined;
  /** The console's section, `Area › Group`, and the field's label and help. */
  group: string;
  label: string;
  help: string;
  /**
   * C1: why a value that fits the type still does not fit this key (a records list's own rules);
   * empty when it does. Run wherever a value is checked against the registry: a draft, a batch,
   * a rule pack's row at import and at activation, and the default at boot.
   */
  valueCheck?: ((value: unknown) => string[]) | undefined;
}

/** Declares a setting; the default's type follows from the value type. */
export const defineSetting = <const T extends SettingType>(
  definition: SettingDefinition<T>,
): SettingDefinition<T> => definition;

/**
 * §2: settings that must fit together (vehicle bands in order, a plan's shares, a privacy floor's
 * vendors within its contracts). A value of any of them is checked with the others in force at its
 * start, when it is drafted and again when it is activated.
 */
export interface SettingGroup {
  keys: readonly SettingDefinition[];
  /** Why these values, by key, do not fit together; empty when they do. */
  check: (values: Readonly<Record<string, unknown>>) => string[];
}

export const defineGroup = (group: SettingGroup): SettingGroup => group;

/** C1: why a value does not fit a key: its type, then (when the type fits) the key's own check. */
export function valueProblems(
  definition: Pick<SettingDefinition, 'type' | 'valueCheck'>,
  value: unknown,
): string[] {
  const problems = problemsOf(definition.type, value);
  return problems.length > 0 || !definition.valueCheck ? problems : definition.valueCheck(value);
}

const KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/;

/** C5: statutory, dated and `brand.legal.*` keys always need a second person. */
export const mustHaveTwo = (d: Pick<SettingDefinition, 'kind' | 'timing' | 'key'>): boolean =>
  d.kind === 'statutory' || d.timing === 'dated' || d.key.startsWith('brand.legal.');

export const needsTwo = (d: SettingDefinition): boolean => d.approval === 'two' || mustHaveTwo(d);

/**
 * A6 (adaptability.md §10.2, R3-37): the change a two-person key makes that a second person
 * activates only after a fresh preview of it: tax (statutory keys), policy (bound to a published
 * policy, C7) or money (an amount or a rate). Null for any other key, and for every one-person key.
 */
export function previewedChange(d: SettingDefinition): 'tax' | 'policy' | 'money' | null {
  if (!needsTwo(d)) return null;
  if (d.kind === 'statutory') return 'tax';
  if (d.policy) return 'policy';
  return d.unit === 'bps' || d.unit === 'paise' ? 'money' : null;
}

/** §4, Q3: who drafts a key. Statutory keys are Finance's, whatever permission they declare. */
export const editPermission = (d: Pick<SettingDefinition, 'kind' | 'edit'>): Permission =>
  d.kind === 'statutory' ? 'config:tax:manage' : d.edit;

/** §5: a group's keys are declared, and their defaults fit together. */
export function groupProblems(
  groups: readonly SettingGroup[],
  definitions: readonly SettingDefinition[],
): string[] {
  const keys = new Set(definitions.map((d) => d.key));
  return groups.flatMap((group) => {
    const names = group.keys.map((d) => d.key).join(', ');
    const missing = group.keys.filter((d) => !keys.has(d.key));
    if (missing.length > 0) return [`group ${names}: ${missing[0]!.key} is not declared`];
    // The registry's own defaults (a mode's, platform-mode.md M4), not the group's copies.
    const defaults = Object.fromEntries(
      group.keys.map((d) => [d.key, definitions.find((r) => r.key === d.key)!.default]),
    );
    return group.check(defaults).map((p) => `group ${names}: the defaults ${p}`);
  });
}

/** A records type's unique fields (its key first) are among its fields. */
const recordsKeyed = (type: RecordsType): boolean =>
  type.unique.length > 0 && type.unique.every((u) => type.fields.some((f) => f.name === u));

/** §5: the checks run at boot; empty when the registry is sound. */
export function registryProblems(definitions: readonly SettingDefinition[]): string[] {
  const seen = new Set<string>();
  const keys = new Set(definitions.map((d) => d.key));
  return definitions.flatMap((d) => {
    const problems: string[] = [];
    if (!KEY.test(d.key)) problems.push('the key is not <module>.<area>.<name>');
    if (seen.has(d.key)) problems.push('the key is declared twice');
    seen.add(d.key);
    problems.push(...valueProblems(d, d.default).map((p) => `the default ${p}`));
    for (const [mode, value] of Object.entries(d.modeDefaults ?? {})) {
      if (!(PLATFORM_MODES as readonly string[]).includes(mode)) {
        problems.push(`${mode} is not a deployment mode`);
      }
      problems.push(...valueProblems(d, value).map((p) => `the ${mode} default ${p}`));
    }
    if (d.modeDefaults && d.kind === 'statutory') {
      problems.push('a statutory key has no default to vary by mode (C6)');
    }
    if (d.approval === 'one' && mustHaveTwo(d)) problems.push('must need two people (C5)');
    if (d.type.kind === 'records' && !recordsKeyed(d.type))
      problems.push('a records type names its key among its fields');
    if (d.scopes.length === 0 || d.scopes.some((s) => !SCOPE_DIMENSIONS.includes(s)))
      problems.push('scopes must be known dimensions');
    // Q4: a published policy changes only when two people agree, from a start every reader's
    // cache reaches first (C4), so the page and the enforcing code never disagree.
    if (d.policy && d.approval !== 'two') problems.push('a policy-bound key needs two people (C7)');
    if (d.policy && d.timing !== 'dated') problems.push('a policy-bound key must be dated (C7)');
    if (d.policy && !keys.has(`policy.${d.policy}.version`))
      problems.push(`policy.${d.policy}.version is not declared (C7)`);
    return problems.map((p) => `${d.key}: ${p}`);
  });
}

/**
 * platform-mode.md M4: the definitions as this deployment's mode ships them, each `default` its
 * mode's where one is declared. New objects; the declarations are never changed.
 */
export const definitionsForMode = (
  definitions: readonly SettingDefinition[],
  mode: PlatformMode,
): SettingDefinition[] =>
  definitions.map((d) => {
    if (!d.modeDefaults) return d;
    // Every mode's default stays listed, saas's included, for Ops' page.
    const modeDefaults = { [DEFAULT_PLATFORM_MODE]: d.default, ...d.modeDefaults };
    return { ...d, default: (modeDefaults[mode] ?? d.default) as typeof d.default, modeDefaults };
  });

/** The registry by key; throws at boot when a definition or a group is unsound. */
export function createRegistry(
  definitions: readonly SettingDefinition[],
  groups: readonly SettingGroup[] = [],
): ReadonlyMap<string, SettingDefinition> {
  const problems = [...registryProblems(definitions), ...groupProblems(groups, definitions)];
  if (problems.length > 0) throw new Error(`Settings registry: ${problems.join('; ')}`);
  return new Map(definitions.map((d) => [d.key, d]));
}

/**
 * C2: why a scope does not fit the key: `default`, or `dimension:value` pairs joined with `|` in
 * the registry's order, each dimension one the key allows.
 */
export function scopeProblems(definition: SettingDefinition, scope: string): string[] {
  if (scope === 'default') {
    return definition.scopes.includes('default') ? [] : ['this setting needs a scope'];
  }
  const parts = scope.split('|').map((part) => /^([a-z]+):([A-Za-z0-9_-]{1,40})$/.exec(part));
  const dimensions = parts.map((match) => match?.[1] as ScopeDimension | undefined);
  if (dimensions.some((d) => !d || d === 'default' || !definition.scopes.includes(d)))
    return [`scope must be default or one of ${definition.scopes.join(', ')}`];
  // Readers look a state up by its GST code (an address's letters are converted first).
  if (parts.some((match) => match![1] === 'state' && !/^\d{2}$/.test(match![2]!)))
    return ['a state is its two-digit GST state code, e.g. state:29'];
  if (parts.some((match) => match![1] === 'head' && !/^[A-Z][A-Z0-9_]{1,39}$/.test(match![2]!)))
    return ['a head is its code in capitals, e.g. head:ECOM_TDS'];
  const held = definition.held?.[scope];
  if (held) return [`${scope} is not held here yet: ${held}`];
  const order = dimensions.map((d) => definition.scopes.indexOf(d!));
  return order.every((o, i) => i === 0 || o > order[i - 1]!)
    ? []
    : ['scope dimensions must follow the registry order'];
}

/**
 * Why a value does not fit its scope (docs/design/cities.md C5): a GSTIN scoped to a state is the
 * registration in that state, so its first two digits are that state's code.
 */
export function valueScopeProblems(
  definition: Pick<SettingDefinition, 'key'>,
  scope: string,
  value: unknown,
): string[] {
  const state = /(?:^|\|)state:(\d{2})(?:\||$)/.exec(scope)?.[1];
  if (!state || !definition.key.endsWith('.gstin') || typeof value !== 'string') return [];
  return value.startsWith(state) ? [] : [`a GSTIN for state ${state} starts with ${state}`];
}
