// Financing's settings (docs/design/adaptability.md §7, D-ADAPT-13): the loan terms customers may
// choose, the lender's product. A value scoped `party:<lender>` (the lending adapter's key, e.g.
// `party:mock`) is that lender's range; the default applies to any other. The registry's range is
// the company's; the database keeps only the ceiling (1 to 360 months).
import { defineGroup, defineSetting, int, type SettingsReader } from '../settings';
import { TENURE_CEILING, TENURE_FLOOR, TENURE_MAX, TENURE_MIN } from './rules';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'config:manage',
  scopes: ['default', 'party'],
  public: false,
  group: 'Financing › Project loans',
} as const;

export const FINANCING_MIN_TENURE = defineSetting({
  ...common,
  key: 'financing.tenure.min_months',
  type: int({ min: TENURE_FLOOR, max: TENURE_CEILING }),
  unit: 'count',
  default: TENURE_MIN,
  label: 'Shortest loan, in months',
  help: `The shortest term a customer may ask a lender for; per lender with the scope party:<lender>. ${TENURE_FLOOR} to ${TENURE_CEILING}.`,
});

export const FINANCING_MAX_TENURE = defineSetting({
  ...common,
  key: 'financing.tenure.max_months',
  type: int({ min: TENURE_FLOOR, max: TENURE_CEILING }),
  unit: 'count',
  default: TENURE_MAX,
  label: 'Longest loan, in months',
  help: `The longest term a customer may ask a lender for (a home-improvement loan may run for years); per lender with the scope party:<lender>. At most ${TENURE_CEILING}.`,
});

export const financingSettings = [FINANCING_MIN_TENURE, FINANCING_MAX_TENURE] as const;

/** The shortest term is never longer than the longest. */
export const financingSettingGroups = [
  defineGroup({
    keys: [FINANCING_MIN_TENURE, FINANCING_MAX_TENURE],
    check: (values) =>
      (values[FINANCING_MIN_TENURE.key] as number) > (values[FINANCING_MAX_TENURE.key] as number)
        ? ['the shortest loan is longer than the longest']
        : [],
  }),
];

/** The terms a lender takes now: its own range when one is set, else the default. */
export function tenureRange(
  settings: SettingsReader,
  lender: string | null,
  at?: Date,
): { min: number; max: number } {
  const scope = lender ? `party:${lender}` : undefined;
  return {
    min: settings.at(FINANCING_MIN_TENURE, at, scope),
    max: settings.at(FINANCING_MAX_TENURE, at, scope),
  };
}
