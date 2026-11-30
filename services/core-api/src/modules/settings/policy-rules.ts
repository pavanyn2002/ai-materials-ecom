// Published policies on the register (docs/design/configuration.md §5, §6, C7): each policy's
// version is the setting `policy.<slug>.version`, and activating a key bound to a policy activates
// the policy's next version from the same instant, so the page, the consent record and the
// enforcing code read the same number on any date. Pure.
import { istDate } from '@platform/kernel';
import { POLICIES } from '@platform/contracts/policies';
import { defineSetting, type SettingDefinition } from './registry';
import { resolveValue, type ActiveRow } from './resolve';
import { text } from './types';

/** The policies whose numbers are settings; Identity records the privacy notice's with consents. */
export const BOUND_POLICIES = ['terms', 'refunds', 'ranking', 'privacy'] as const;
export type BoundPolicy = (typeof BOUND_POLICIES)[number];

const VERSION = /^(\d{4}-\d{2})-v([1-9]\d{0,3})$/;

export const policyVersionKey = (slug: BoundPolicy) => `policy.${slug}.version`;

const TITLES: Record<BoundPolicy, string> = {
  terms: 'Terms of use',
  refunds: 'Refunds and cancellation',
  ranking: 'How we rank',
  privacy: 'Privacy notice',
};

/** One version key per policy; its shipped default is the version in `@platform/contracts`. */
export const policyVersionSettings = BOUND_POLICIES.map((slug) =>
  defineSetting({
    key: policyVersionKey(slug),
    type: text(12, VERSION.source),
    unit: 'text',
    default: POLICIES[slug].version,
    kind: 'commercial',
    timing: 'dated',
    approval: 'two',
    edit: 'config:manage',
    scopes: ['default'],
    public: true,
    group: 'Policies',
    label: `${TITLES[slug]}: version`,
    help: 'Recorded with consents (YYYY-MM-vN). A change to a number this policy publishes sets the next version by itself.',
  }),
);

/**
 * C7: the version a change from `at` publishes: `v1` in the IST month of `at`, or one more than
 * the highest version of that month already taken (scheduled ones included), so no two instants
 * share a version.
 */
export function nextPolicyVersion(taken: readonly unknown[], at: Date): string {
  const month = istDate(at).slice(0, 7);
  const highest = taken.reduce<number>((max, version) => {
    const match = typeof version === 'string' ? VERSION.exec(version) : null;
    return match?.[1] === month ? Math.max(max, Number(match[2])) : max;
  }, 0);
  return `${month}-v${highest + 1}`;
}

/** The keys a policy's version follows. */
export const boundTo = (definitions: Iterable<SettingDefinition>, slug: BoundPolicy): string[] =>
  [...definitions].filter((d) => d.policy === slug).map((d) => d.key);

/** A policy version a value would publish from its start (adaptability.md §10.2, R3-37). */
export interface PolicyBump {
  key: string;
  policy: BoundPolicy;
  at: Date;
  /** The version in force at that instant, and the one the change would publish. */
  from: string;
  to: string;
}

/**
 * C7, for a preview: the version each value would publish from its start, as its activation would
 * (`publishPolicyVersion`); none for a key bound to no policy, or for a start that already has a
 * version (one version when several of a policy's numbers change together).
 */
export function policyBumps(
  definitionOf: (key: string) => SettingDefinition | undefined,
  rowsOf: (key: string) => readonly ActiveRow[],
  values: readonly { key: string; validFrom: Date }[],
): PolicyBump[] {
  return values.flatMap((value) => {
    const slug = definitionOf(value.key)?.policy;
    const versionKey = slug ? policyVersionKey(slug) : '';
    const definition = definitionOf(versionKey);
    if (!slug || !definition) return [];
    const versions = rowsOf(versionKey);
    if (versions.some((v) => v.validFrom.getTime() === value.validFrom.getTime())) return [];
    return [
      {
        key: value.key,
        policy: slug,
        at: value.validFrom,
        from: String(resolveValue(definition, versions, value.validFrom).value),
        to: nextPolicyVersion(
          [definition.default, ...versions.map((v) => v.value)],
          value.validFrom,
        ),
      },
    ];
  });
}
