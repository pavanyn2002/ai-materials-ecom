// Subcontracts' settings (docs/design/subcontracts.md §7, FG-22): the switch and each term's
// default and bound, per contractor business (scope `party:<org id>`). Off until the owner, lawyer
// and CA have reviewed them; every statutory value (the TDS rates, the day s.393 takes over, the
// MSMED period) is a setting marked for the CA or lawyer to confirm. A work order keeps its own
// terms, so changing one never moves a work order already issued.
import {
  boolean,
  bps,
  defineSetting,
  duration,
  text,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import type { Payee } from './subcontract-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'label' | 'help'
>;

const term = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'two',
    edit: 'projects:plans:configure',
    public: false,
    scopes: ['default', 'party'],
    group: 'Projects and payments › Subcontracts',
    ...d,
  });

const CA = 'CA/lawyer to confirm (engineering reading, not legal advice).';

export const SUBCONTRACTS_ENABLED = term({
  key: 'projects.subcontracts.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'Subcontract work orders',
  // Owner to confirm before turning on.
  help: 'On: a contractor may issue work orders on its projects to another business on the platform or to an outside petty or labour contractor, measure and bill them and record what it pays. Per contractor business with scope party:<org id>. Lawyer and CA to confirm before turning on.',
});

export const SUB_RETENTION_BPS = term({
  key: 'projects.subcontracts.retention_bps',
  type: bps({ min: 0, max: 1000 }),
  unit: 'bps',
  default: 500,
  label: 'Retention on each subcontract bill',
  // Owner to confirm the default.
  help: 'A work order’s default share of each bill’s gross kept back until its final bill (the work order keeps its own, 0% to 10%).',
});

export const SUB_ADVANCE_MAX_BPS = term({
  key: 'projects.subcontracts.advance_max_bps',
  type: bps({ min: 0, max: 2500 }),
  unit: 'bps',
  default: 1000,
  label: 'Largest subcontract advance',
  // Owner to confirm the default.
  help: 'The most a work order may give as an advance, as a share of its value with GST (items with a quantity).',
});

export const SUB_ADVANCE_RECOVERY_BPS = term({
  key: 'projects.subcontracts.advance_recovery_bps',
  type: bps({ min: 100, max: 10_000 }),
  unit: 'bps',
  default: 1000,
  label: 'Advance recovered on each subcontract bill',
  // Owner to confirm the default.
  help: 'A work order’s default share of each bill’s gross recovered against the advance paid; the final bill recovers the rest.',
});

export const SUB_PAY_DAYS = term({
  key: 'projects.subcontracts.pay_days',
  type: duration('days', { min: 0, max: 90 }),
  unit: 'days',
  default: 30,
  label: 'Days to pay a subcontract bill',
  // Owner to confirm the default.
  help: 'A work order’s default: days from a bill’s approval (or, when it is paid when the client pays, from the client’s payment) until it is due.',
});

export const SUB_MSME_MAX_DAYS = term({
  key: 'projects.subcontracts.msme_max_days',
  type: duration('days', { min: 1, max: 45 }),
  unit: 'days',
  default: 45,
  label: 'Latest payment to a micro or small enterprise',
  help: `MSMED Act 2006 s.15: a buyer pays a micro or small enterprise within the agreed period, never more than 45 days from acceptance. Shown beside each bill's due date; a later due date is flagged. ${CA}`,
});

export const SUB_TDS_INDIVIDUAL_BPS = term({
  key: 'projects.subcontracts.tds_individual_bps',
  type: bps({ min: 0, max: 500 }),
  unit: 'bps',
  default: 100,
  label: 'Most TDS on an individual or HUF subcontractor',
  help: `Income-tax Act 1961 s.194C (Income-tax Act 2025 s.393 from 1 April 2026): 1% on a works contract paid to an individual or HUF. Bounds what a bill records. ${CA}`,
});

export const SUB_TDS_OTHER_BPS = term({
  key: 'projects.subcontracts.tds_other_bps',
  type: bps({ min: 0, max: 500 }),
  unit: 'bps',
  default: 200,
  label: 'Most TDS on any other subcontractor',
  help: `Income-tax Act 1961 s.194C (2025 Act s.393): 2% on a works contract paid to anyone else. Bounds what a bill records. ${CA}`,
});

export const SUB_TDS_NO_PAN_BPS = term({
  key: 'projects.subcontracts.tds_no_pan_bps',
  type: bps({ min: 0, max: 2000 }),
  unit: 'bps',
  default: 2000,
  label: 'Most TDS on a subcontractor without a PAN',
  help: `Income-tax Act 1961 s.206AA (2025 Act s.397): 20% when the payee gives no PAN. Bounds what a bill records. ${CA}`,
});

export const SUB_TDS_NEW_ACT_FROM = term({
  key: 'projects.subcontracts.tds_new_act_from',
  type: text(10, '^\\d{4}-\\d{2}-\\d{2}$'),
  unit: 'text',
  default: '2026-04-01',
  label: 'Day s.393 replaces s.194C',
  help: `The Income-tax Act 2025 takes over from the 1961 Act on this day: a bill dated on or after it records its TDS under s.393, an earlier one under s.194C. ${CA}`,
});

export const subcontractSettings = [
  SUBCONTRACTS_ENABLED,
  SUB_RETENTION_BPS,
  SUB_ADVANCE_MAX_BPS,
  SUB_ADVANCE_RECOVERY_BPS,
  SUB_PAY_DAYS,
  SUB_MSME_MAX_DAYS,
  SUB_TDS_INDIVIDUAL_BPS,
  SUB_TDS_OTHER_BPS,
  SUB_TDS_NO_PAN_BPS,
  SUB_TDS_NEW_ACT_FROM,
] as const;

/** The terms in force for a contractor now (read at issue, at each bill and for due dates). */
export function subcontractTerms(settings: SettingsReader, contractorOrgId: string, at: Date) {
  const scope = `party:${contractorOrgId}`;
  return {
    enabled: settings.at(SUBCONTRACTS_ENABLED, at, scope),
    retentionBps: settings.at(SUB_RETENTION_BPS, at, scope),
    advanceMaxBps: settings.at(SUB_ADVANCE_MAX_BPS, at, scope),
    advanceRecoveryBps: settings.at(SUB_ADVANCE_RECOVERY_BPS, at, scope),
    payDays: settings.at(SUB_PAY_DAYS, at, scope),
    msmeMaxDays: settings.at(SUB_MSME_MAX_DAYS, at, scope),
    newActFrom: settings.at(SUB_TDS_NEW_ACT_FROM, at, scope),
    tdsMaxBps: (payee: Payee): number =>
      payee === 'individual_huf'
        ? settings.at(SUB_TDS_INDIVIDUAL_BPS, at, scope)
        : payee === 'other'
          ? settings.at(SUB_TDS_OTHER_BPS, at, scope)
          : settings.at(SUB_TDS_NO_PAN_BPS, at, scope),
  };
}
