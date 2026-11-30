// Running bills' settings (docs/design/running-bills.md §7, FG-20): the switch and each term's
// default and bound, per vendor business (scope `party:<org id>`). A money and contract term: off
// until the owner's lawyer and CA have reviewed it; every statutory value (TDS, the labour cess)
// is a setting marked for the CA and lawyer to confirm. Each is read when a vendor proposes an
// item-rate basis and kept on its contract, so changing one never moves a contract already made.
import {
  boolean,
  bps,
  defineSetting,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';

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
    group: 'Projects and payments › Running bills',
    ...d,
  });

const CA = 'CA/lawyer to confirm (engineering reading, not legal advice).';

export const RUNNING_BILLS_ENABLED = term({
  key: 'projects.running_bills.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'Item-rate contracts and running bills',
  // Owner to confirm before turning on.
  help: 'On: a vendor may propose an item-rate basis (a schedule of items) on a signed project; once its client accepts, the work is measured and paid through running-account bills. Per vendor business with scope party:<org id>. Lawyer and CA to confirm before turning on.',
});

export const RETENTION_BPS = term({
  key: 'projects.running_bills.retention_bps',
  type: bps({ min: 0, max: 1000 }),
  unit: 'bps',
  default: 500,
  label: 'Retention on each bill',
  // Owner to confirm the default.
  help: 'The share of each bill’s gross kept back until the final bill (a proposal’s default; the contract keeps its own, 0% to 10%).',
});

export const ADVANCE_MAX_BPS = term({
  key: 'projects.running_bills.advance_max_bps',
  type: bps({ min: 0, max: 2500 }),
  unit: 'bps',
  default: 1000,
  label: 'Largest mobilisation advance',
  // Owner to confirm the default.
  help: 'The most a proposal may ask as a mobilisation advance, as a share of the schedule’s value with GST.',
});

export const ADVANCE_RECOVERY_BPS = term({
  key: 'projects.running_bills.advance_recovery_bps',
  type: bps({ min: 100, max: 10_000 }),
  unit: 'bps',
  default: 1000,
  label: 'Advance recovered on each bill',
  // Owner to confirm the default.
  help: 'A proposal’s default share of each bill’s gross recovered against the advance paid, until it is recovered; the final bill recovers the rest.',
});

export const TDS_MAX_BPS = term({
  key: 'projects.running_bills.tds_max_bps',
  type: bps({ min: 0, max: 500 }),
  unit: 'bps',
  default: 200,
  label: 'Most TDS a bill may record',
  help: `Without escrow the client deducts TDS on a works contract (Income-tax Act 1961 s.194C: 1% for an individual or HUF, 2% for others; Income-tax Act 2025 s.393 from 1 April 2026) and the bill records it; this bounds what may be recorded. With escrow the platform's 194-O head applies at release instead. ${CA}`,
});

export const LABOUR_CESS_ENABLED = term({
  key: 'projects.running_bills.labour_cess_enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'Labour cess on bills without escrow',
  help: `On: contracts accepted from then on deduct the building and other construction workers' cess from each bill paid directly (BOCW Welfare Cess Act 1996 s.3; Code on Social Security 2020 s.100). With escrow the labour-levy register's BOCW head applies at release instead. ${CA}`,
});

export const LABOUR_CESS_BPS = term({
  key: 'projects.running_bills.labour_cess_bps',
  type: bps({ min: 0, max: 200 }),
  unit: 'bps',
  default: 100,
  label: 'Labour cess rate',
  help: `The cess on each bill's gross, 1% to 2% under s.3. ${CA}`,
});

export const runningBillSettings = [
  RUNNING_BILLS_ENABLED,
  RETENTION_BPS,
  ADVANCE_MAX_BPS,
  ADVANCE_RECOVERY_BPS,
  TDS_MAX_BPS,
  LABOUR_CESS_ENABLED,
  LABOUR_CESS_BPS,
] as const;

/** The terms in force for a vendor now (read at a proposal and at its acceptance). */
export function runningBillTerms(settings: SettingsReader, vendorOrgId: string, at: Date) {
  const scope = `party:${vendorOrgId}`;
  return {
    enabled: settings.at(RUNNING_BILLS_ENABLED, at, scope),
    retentionBps: settings.at(RETENTION_BPS, at, scope),
    advanceMaxBps: settings.at(ADVANCE_MAX_BPS, at, scope),
    advanceRecoveryBps: settings.at(ADVANCE_RECOVERY_BPS, at, scope),
    tdsMaxBps: settings.at(TDS_MAX_BPS, at, scope),
    cessBps: settings.at(LABOUR_CESS_ENABLED, at, scope)
      ? settings.at(LABOUR_CESS_BPS, at, scope)
      : 0,
  };
}
