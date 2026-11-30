// Supplier-funded buyer credit: its settings (docs/design/supplier-credit.md §5; TD-17).
// The feature's switch ships off until its gate passes; every other value may be set per supplier
// (`party:<supplier org id>`) and none is hard-coded (owner, 2026-11-20: all of the questions are
// customisable, the defaults stand). Each is for the owner to confirm.
import {
  boolean,
  defineSetting,
  enumOf,
  int,
  listOf,
  paise,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { OFFSET_BOUND_DAYS, MAX_OFFSETS, OVER_LIMIT_APPROVERS } from './supplier-credit-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved; none is shown to the public. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    public: false,
    ...d,
  });

const GROUP = 'Orders › Supplier credit';
const PER_SUPPLIER = ['default', 'party'] as const;
const SCOPE_HELP = 'Per supplier with the scope party:<supplier org id>.';

export const CREDIT_ENABLED = limit({
  key: 'commerce.supplier_credit.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Suppliers may sell on credit through the platform',
  // Owner to confirm the default.
  help: 'On: a supplier that has opted in may open a credit account for a verified buying business, which then places checkouts on it. Off until its gate passes.',
});

export const CREDIT_DEFAULT_TERMS = limit({
  key: 'commerce.supplier_credit.default_terms_days',
  type: int({ min: 1, max: 180 }),
  unit: 'days',
  default: 30,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Days a supplier’s credit falls due after delivery',
  // Owner to confirm the default.
  help: `The terms an account opens with when the supplier names none: an order falls due this many days after it was delivered in full. ${SCOPE_HELP}`,
});

export const CREDIT_MAX_LIMIT = limit({
  key: 'commerce.supplier_credit.max_limit_paise',
  type: paise({ min: 100_000, max: 100_000_000_000 }),
  unit: 'paise',
  default: 500_000_000,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Most one credit account may be given',
  // Owner to confirm the default.
  help: `In paise (₹50,00,000 as shipped): a supplier cannot open or raise an account above it. ${SCOPE_HELP}`,
});

export const CREDIT_OVER_LIMIT_APPROVER = limit({
  key: 'commerce.supplier_credit.over_limit_approver',
  type: enumOf(OVER_LIMIT_APPROVERS),
  unit: 'choice',
  default: 'owner',
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Who at the supplier decides an order over the limit',
  // Owner to confirm the default.
  help: `owner: the supplier’s owners. money: any member who manages its money. nobody: no order over the limit is asked. ${SCOPE_HELP}`,
});

export const CREDIT_OVER_LIMIT_HOURS = limit({
  key: 'commerce.supplier_credit.over_limit_valid_hours',
  type: int({ min: 1, max: 720 }),
  unit: 'hours',
  default: 72,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Hours an over-limit approval stays usable',
  // Owner to confirm the default.
  help: `Within these hours one checkout of at most the approved amount goes through; then it lapses. ${SCOPE_HELP}`,
});

export const CREDIT_BLOCK_OVERDUE = limit({
  key: 'commerce.supplier_credit.block_when_overdue',
  type: boolean(),
  unit: 'flag',
  default: true,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'No new order on credit while one is overdue',
  // Owner to confirm the default.
  help: `On: a buyer with an undisputed entry past due cannot place another order on that account until it is paid. ${SCOPE_HELP}`,
});

export const CREDIT_BLOCK_OVERDUE_DAYS = limit({
  key: 'commerce.supplier_credit.block_when_overdue_days',
  type: int({ min: 0, max: 90 }),
  unit: 'days',
  default: 0,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Days past due before an overdue order blocks new credit',
  // Owner to confirm the default.
  help: `An entry blocks once it is more than this many days past its due day; 0 blocks from the day after. ${SCOPE_HELP}`,
});

export const CREDIT_REMINDERS_ENABLED = limit({
  key: 'commerce.supplier_credit.reminders_enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Remind the buyer of what is due',
  // Owner to confirm the default.
  help: `On: the buying business’s owners and purchasers are reminded on the days below. ${SCOPE_HELP}`,
});

export const CREDIT_REMINDER_OFFSETS = limit({
  key: 'commerce.supplier_credit.reminder_offsets_days',
  type: listOf(int({ min: -OFFSET_BOUND_DAYS, max: OFFSET_BOUND_DAYS }), MAX_OFFSETS),
  unit: 'days',
  default: [-3, 0, 3, 7, 14],
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Days from the due day on which the buyer is reminded',
  // Owner to confirm the default.
  help: `Negative is before the due day, 0 the day itself, positive after (as shipped: 3 days before, on the day, and 3, 7 and 14 days after). Each is sent once, with what is owed then. ${SCOPE_HELP}`,
});

export const CREDIT_REQUIRE_ACCEPTANCE = limit({
  key: 'commerce.supplier_credit.require_acceptance',
  type: boolean(),
  unit: 'flag',
  default: true,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'The buyer accepts the limit and days before the first order',
  // Owner to confirm the default.
  help: `On: a buyer’s owner or purchaser accepts the account’s limit and days once, and again when they change, before an order is placed on it. ${SCOPE_HELP}`,
});

export const CREDIT_WRITES_PER_HOUR = limit({
  key: 'commerce.supplier_credit.writes_per_hour',
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: 120,
  scopes: ['default'],
  group: GROUP,
  label: 'Changes to a credit account a person may make in an hour',
  // Owner to confirm the default.
  help: 'Account changes, recorded payments and their reversals, over-limit requests and decisions, by one person.',
});

export const supplierCreditSettings = [
  CREDIT_ENABLED,
  CREDIT_DEFAULT_TERMS,
  CREDIT_MAX_LIMIT,
  CREDIT_OVER_LIMIT_APPROVER,
  CREDIT_OVER_LIMIT_HOURS,
  CREDIT_BLOCK_OVERDUE,
  CREDIT_BLOCK_OVERDUE_DAYS,
  CREDIT_REMINDERS_ENABLED,
  CREDIT_REMINDER_OFFSETS,
  CREDIT_REQUIRE_ACCEPTANCE,
  CREDIT_WRITES_PER_HOUR,
] as const;
