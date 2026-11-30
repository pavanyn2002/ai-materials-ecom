// Invoice matching's settings (docs/design/invoice-matching.md §5; plan TD-15): the feature's
// switch, the tolerances, which findings block and whether they hold the supplier's payout, who
// may override, whether a document needs a second person to confirm, and the check's waits. Each
// policy choice is per buying business with the scope `party:<org id>`; each is a shipped default
// until someone edits it, and each is for the owner to confirm.
import {
  boolean,
  bps,
  defineSetting,
  enumOf,
  int,
  listOf,
  paise,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { DEFAULT_BLOCKING, FINDING_CODES, OVERRIDE_BY } from './invoice-match-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved (settings.ts's `limit`). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Trade › Invoice matching';
const BUSINESS = ['default', 'party'] as const;

export const MATCHING_ENABLED = limit({
  key: 'commerce.matching.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Match invoices with purchase orders and receipts',
  // Owner to confirm the default.
  help: 'On: each seller order bought under a purchase order is matched. Off for a business: nothing is matched or held for it. Per buying business with the scope party:<org id>.',
});

export const QUANTITY_TOLERANCE = limit({
  key: 'commerce.matching.quantity_tolerance_bps',
  type: bps({ min: 0, max: 2_000 }),
  unit: 'bps',
  default: 0,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Tolerance on an invoiced quantity',
  // Owner to confirm the default.
  help: 'The share of the ordered or received quantity an invoice may exceed it by, rounded down to whole units. 0: exact.',
});

export const PRICE_TOLERANCE_PAISE = limit({
  key: 'commerce.matching.price_tolerance_paise',
  type: paise({ min: 0, max: 1_000_000 }),
  unit: 'paise',
  default: 100,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Tolerance on a line’s value (paise)',
  // Owner to confirm the default.
  help: 'How far a line’s taxable value may differ from the purchase order’s rate times its quantity, at least: a supplier’s own software rounding a rate.',
});

export const PRICE_TOLERANCE_BPS = limit({
  key: 'commerce.matching.price_tolerance_bps',
  type: bps({ min: 0, max: 2_000 }),
  unit: 'bps',
  default: 0,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Tolerance on a line’s value (share)',
  // Owner to confirm the default.
  help: 'A share of the expected value a line may differ by, when larger than the paise above.',
});

export const TAX_TOLERANCE_PAISE = limit({
  key: 'commerce.matching.tax_tolerance_paise',
  type: paise({ min: 0, max: 100_000 }),
  unit: 'paise',
  default: 100,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Tolerance on a line’s GST (paise)',
  // Owner to confirm the default.
  help: 'How far a line’s GST may differ from its value at the order’s rate. Another rate is always a finding. CA to confirm.',
});

export const FREIGHT_TOLERANCE_PAISE = limit({
  key: 'commerce.matching.freight_tolerance_paise',
  type: paise({ min: 0, max: 1_000_000 }),
  unit: 'paise',
  default: 100,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Tolerance on the supplier’s freight with its GST (paise)',
  // Owner to confirm the default.
  help: 'Compared only when the supplier’s documents state a freight.',
});

export const BLOCKING_CHECKS = limit({
  key: 'commerce.matching.blocking_checks',
  type: listOf(enumOf(FINDING_CODES), FINDING_CODES.length),
  unit: 'choice',
  default: [...DEFAULT_BLOCKING],
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Findings that block the supplier’s payout',
  // Owner to confirm the default.
  help: 'A blocking finding holds the payout while the money is held, or asks Ops to investigate a refund once it was paid; the others only inform.',
});

export const HOLDS_PAYOUT = limit({
  key: 'commerce.matching.holds_payout',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'A blocking finding holds the supplier’s payout',
  // Owner to confirm the default.
  help: 'On: through the site receipt’s own hold at Payments until the finding is overridden or the documents are put right. Off: Ops are asked, nothing is held.',
});

export const OVERRIDE_BY_SETTING = limit({
  key: 'commerce.matching.override_by',
  type: enumOf(OVERRIDE_BY),
  unit: 'choice',
  default: 'ops',
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Who may override a finding',
  // Owner to confirm the default.
  help: 'ops: Ops with the claims permission only. ops_or_buyer: also the business’s approvers.',
});

export const CONFIRM_BY_OTHER = limit({
  key: 'commerce.matching.confirm_by_other',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'A document is confirmed by someone other than who recorded it',
  // Owner to confirm the default.
  help: 'On: a second person of the same side confirms each invoice, credit note or quotation.',
});

export const RECEIPT_WAIT_DAYS = limit({
  key: 'commerce.matching.receipt_wait_days',
  type: int({ min: 1, max: 60 }),
  unit: 'days',
  default: 3,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Days after delivery before a missing receipt is a finding',
  // Owner to confirm the default.
  help: 'M5.',
});

export const MATCH_GRACE_MINUTES = limit({
  key: 'commerce.matching.grace_minutes',
  type: int({ min: 0, max: 1440 }),
  unit: 'minutes',
  default: 30,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Minutes a finding stands before it counts',
  // Owner to confirm the default.
  help: 'A credit note on its way never asks Ops or holds money.',
});

export const MATCH_CHECK_DAYS = limit({
  key: 'commerce.matching.check_days',
  type: int({ min: 7, max: 365 }),
  unit: 'days',
  default: 90,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Days after its last change a settled order is still matched',
  // Owner to confirm the default.
  help: 'M12.',
});

export const MATCHING_WRITES = limit({
  key: 'commerce.matching.writes_per_hour',
  type: int({ min: 1, max: 600 }),
  unit: 'count',
  default: 60,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Documents, readings, checks and overrides one person may make an hour',
  // Owner to confirm the default.
  help: '',
});

export const matchingSettings = [
  MATCHING_ENABLED,
  QUANTITY_TOLERANCE,
  PRICE_TOLERANCE_PAISE,
  PRICE_TOLERANCE_BPS,
  TAX_TOLERANCE_PAISE,
  FREIGHT_TOLERANCE_PAISE,
  BLOCKING_CHECKS,
  HOLDS_PAYOUT,
  OVERRIDE_BY_SETTING,
  CONFIRM_BY_OTHER,
  RECEIPT_WAIT_DAYS,
  MATCH_GRACE_MINUTES,
  MATCH_CHECK_DAYS,
  MATCHING_WRITES,
];
