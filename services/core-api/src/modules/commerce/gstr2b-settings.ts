// GSTR-2B reconciliation's settings (docs/design/gstr2b-reconciliation.md §7; FG-29): the switch
// per business, the match's tolerances, how far back the books meet a late entry, an import's size,
// the owners' message and the hourly rate. Commerce's, in force once saved, each for the owner (and
// the tolerances for the CA) to confirm. No value here is set by statute.
import {
  boolean,
  bps,
  defineSetting,
  int,
  paise,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { ENTRIES_CEILING } from './gstr2b-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Tax and invoices › GSTR-2B reconciliation';

export const GSTR2B_ENABLED = limit({
  key: 'commerce.gstr2b.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'A business reconciles its purchase invoices with its GSTR-2B',
  // Owner to confirm the default.
  help: 'Off: no new import for the business; what was imported stays readable. Per buying business with the scope party:<org id>.',
});

export const GSTR2B_AMOUNT_TOLERANCE = limit({
  key: 'commerce.gstr2b.amount_tolerance_paise',
  type: paise({ min: 0, max: 100_000 }),
  unit: 'paise',
  default: 100,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Taxable value and tax may differ by',
  // Owner to confirm the default.
  help: 'A 2B document and the books’ match while their taxable values and their taxes each differ by no more than this or the share below, whichever is larger; also the gap allowed between a document’s value and its figures. ₹1 by default, for suppliers rounding. CA to confirm.',
});

export const GSTR2B_AMOUNT_TOLERANCE_BPS = limit({
  key: 'commerce.gstr2b.amount_tolerance_bps',
  type: bps({ min: 0, max: 1000 }),
  unit: 'bps',
  default: 0,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Or by this share of 2B’s figure',
  // Owner to confirm the default.
  help: 'At most 10%. CA to confirm.',
});

export const GSTR2B_DATE_TOLERANCE = limit({
  key: 'commerce.gstr2b.date_tolerance_days',
  type: int({ min: 0, max: 31 }),
  unit: 'days',
  default: 0,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Document dates may differ by',
  // Owner to confirm the default.
  help: 'Days between 2B’s date and the books’ for a match; 0: the same day.',
});

export const GSTR2B_LOOKBACK = limit({
  key: 'commerce.gstr2b.lookback_months',
  type: int({ min: 0, max: 24 }),
  unit: 'count',
  default: 12,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Months before the period the books meet a late document',
  // Owner to confirm the default.
  help: 'A supplier may report an invoice months late: the books are searched this far back for it.',
});

export const GSTR2B_MAX_ENTRIES = limit({
  key: 'commerce.gstr2b.max_entries',
  type: int({ min: 100, max: ENTRIES_CEILING }),
  unit: 'count',
  default: 10_000,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Documents one import may hold',
  // Owner to confirm the default.
  help: `At most ${ENTRIES_CEILING}.`,
});

export const GSTR2B_NOTIFY = limit({
  key: 'commerce.gstr2b.notify_at_risk',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Tell the owners when a period has documents in the books but not in 2B',
  // Owner to confirm the default.
  help: 'Once per import, the count only.',
});

export const GSTR2B_WRITES = limit({
  key: 'commerce.gstr2b.writes_per_hour',
  type: int({ min: 5, max: 10_000 }),
  unit: 'count',
  default: 60,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'GSTR-2B imports and follow-ups a person may make an hour',
  // Owner to confirm the default.
  help: '',
});

export const gstr2bSettings = [
  GSTR2B_ENABLED,
  GSTR2B_AMOUNT_TOLERANCE,
  GSTR2B_AMOUNT_TOLERANCE_BPS,
  GSTR2B_DATE_TOLERANCE,
  GSTR2B_LOOKBACK,
  GSTR2B_MAX_ENTRIES,
  GSTR2B_NOTIFY,
  GSTR2B_WRITES,
] as const;
