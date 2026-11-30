// Off-platform purchases' settings (docs/design/off-platform-purchases.md §7; FG-23): the
// feature's switch per business, the outside series' number format, the limits and the hourly
// rate (Commerce's, for the owner to confirm); and the statutory values a payment's TDS and cash
// warning read (s.194Q, s.206AA, s.40A(3)): dated, two-person, each for the CA to confirm. These
// are an engineering reading, not legal advice.
import {
  boolean,
  bps,
  defineSetting,
  int,
  paise,
  text,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import {
  PO_NUMBER_DIGITS_CEILING,
  PO_NUMBER_FORMAT_MAX,
  PO_NUMBER_FORMAT_PATTERN,
} from './purchase-order-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A choice Commerce edits alone, in force once saved. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Trade › Outside purchases';
const TAX_GROUP = 'Tax and invoices › Outside purchases';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
  public: false,
  group: TAX_GROUP,
} as const;

export const OUTSIDE_ENABLED = limit({
  key: 'commerce.outside_purchases.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'A business records purchases from suppliers outside the platform',
  // Owner to confirm the default.
  help: 'Off: no new outside supplier or order for the business; what was recorded stays readable. Per buying business with the scope party:<org id>.',
});

export const OUTSIDE_NUMBER_FORMAT = limit({
  key: 'commerce.outside_purchases.number_format',
  type: text(PO_NUMBER_FORMAT_MAX, PO_NUMBER_FORMAT_PATTERN),
  unit: 'text',
  default: 'OPO/{fy}/{seq}',
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Outside order number format',
  // Owner to confirm the default.
  help: 'How a business’s orders to outside suppliers are numbered when issued, in a series apart from the platform’s purchase orders: capitals, digits, / and -, {seq} once and {fy} to start again each financial year.',
});

export const OUTSIDE_NUMBER_DIGITS = limit({
  key: 'commerce.outside_purchases.number_digits',
  type: int({ min: 1, max: PO_NUMBER_DIGITS_CEILING }),
  unit: 'count',
  default: 5,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Digits of an outside order’s running number',
  // Owner to confirm the default.
  help: '{seq} is padded with zeros to this many digits.',
});

export const OUTSIDE_MAX_SUPPLIERS = limit({
  key: 'commerce.outside_purchases.max_suppliers',
  type: int({ min: 10, max: 10_000 }),
  unit: 'count',
  default: 500,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Active outside suppliers a business keeps',
  // Owner to confirm the default.
  help: 'An archived supplier does not count.',
});

export const OUTSIDE_MAX_LINES = limit({
  key: 'commerce.outside_purchases.max_lines',
  type: int({ min: 1, max: 200 }),
  unit: 'count',
  default: 100,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Lines on one outside order',
  // Owner to confirm the default.
  help: 'At most 200.',
});

export const OUTSIDE_WRITES = limit({
  key: 'commerce.outside_purchases.writes_per_hour',
  type: int({ min: 10, max: 10_000 }),
  unit: 'count',
  default: 120,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Outside purchase changes a person may make an hour',
  // Owner to confirm the default.
  help: 'Suppliers, orders, receipts, invoices, overrides and payments by one person.',
});

export const TDS_GOODS_THRESHOLD = defineSetting({
  ...statutory,
  key: 'commerce.outside_purchases.tds_goods_threshold_paise',
  type: paise({ min: 0, max: 100_000_000_000 }),
  unit: 'paise',
  default: 500_000_000,
  label: 'TDS on goods: yearly threshold per supplier',
  help: 'What a business pays one supplier in a financial year beyond this bears TDS on purchase of goods, where the business’s turnover last year passed ₹10 crore: ₹50,00,000 (Income-tax Act 1961 s.194Q). Shown as a suggestion; the business records what it deducted. CA to confirm.',
});

export const TDS_GOODS_RATE = defineSetting({
  ...statutory,
  key: 'commerce.outside_purchases.tds_goods_rate_bps',
  type: bps({ min: 0, max: 10_000 }),
  unit: 'bps',
  default: 10,
  label: 'TDS on goods: rate',
  help: '0.1% of what passes the threshold (s.194Q). CA to confirm.',
});

export const TDS_GOODS_NO_PAN_RATE = defineSetting({
  ...statutory,
  key: 'commerce.outside_purchases.tds_goods_no_pan_rate_bps',
  type: bps({ min: 0, max: 10_000 }),
  unit: 'bps',
  default: 500,
  label: 'TDS on goods: rate without the supplier’s PAN',
  help: '5% where the supplier gave no PAN (s.206AA). CA to confirm.',
});

export const TDS_GOODS_SECTION = defineSetting({
  ...statutory,
  key: 'commerce.outside_purchases.tds_goods_section',
  type: text(40, '^[^<>\\n]+$'),
  unit: 'text',
  default: '194Q',
  label: 'TDS on goods: the provision shown',
  help: 'How the pages name the provision: s.194Q of the 1961 Act, or the 2025 Act’s section once the CA names it. CA to confirm.',
});

export const CASH_PAYMENT_LIMIT = defineSetting({
  ...statutory,
  key: 'commerce.outside_purchases.cash_limit_paise',
  type: paise({ min: 0, max: 100_000_000_000 }),
  unit: 'paise',
  default: 1_000_000,
  label: 'Cash to one supplier in a day, warned above',
  help: 'A cash payment taking a supplier’s day past ₹10,000 is recorded with a warning, never refused: the expense may be disallowed (Income-tax Act 1961 s.40A(3)). CA to confirm.',
});

export const outsidePurchaseSettings = [
  OUTSIDE_ENABLED,
  OUTSIDE_NUMBER_FORMAT,
  OUTSIDE_NUMBER_DIGITS,
  OUTSIDE_MAX_SUPPLIERS,
  OUTSIDE_MAX_LINES,
  OUTSIDE_WRITES,
  TDS_GOODS_THRESHOLD,
  TDS_GOODS_RATE,
  TDS_GOODS_NO_PAN_RATE,
  TDS_GOODS_SECTION,
  CASH_PAYMENT_LIMIT,
] as const;
