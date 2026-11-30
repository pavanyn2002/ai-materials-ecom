// A deposit at checkout and the balance later: its settings (docs/design/partial-payments.md §5;
// plan TD-16). The feature's switch ships off until its gate passes; all but the audience and
// the time to pay may be set per buying business (`party:<org id>`). Each is for the owner to
// confirm.
import {
  bps,
  boolean,
  defineSetting,
  enumOf,
  int,
  paise,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { BALANCE_DUE_RULES, DEPOSIT_BUYERS } from './deposit-rules';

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

const GROUP = 'Orders › Deposit and balance';
const PER_BUYER = ['default', 'party'] as const;

export const DEPOSIT_ENABLED = limit({
  key: 'commerce.checkout.deposit.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Material orders may be placed with a deposit',
  // Owner to confirm the default.
  help: 'On: the buyer may pay part of each large enough supplier order at checkout and the rest later. Per buying business with the scope party:<org id>. Off until its gate passes.',
});

export const DEPOSIT_BUYERS_SETTING = limit({
  key: 'commerce.checkout.deposit.buyers',
  type: enumOf(DEPOSIT_BUYERS),
  unit: 'choice',
  default: 'businesses',
  scopes: ['default'],
  group: GROUP,
  label: 'Who may pay a deposit',
  // Owner to confirm the default.
  help: 'businesses: only a checkout bought for a verified business. everyone: individuals too.',
});

export const DEPOSIT_PERCENT = limit({
  key: 'commerce.checkout.deposit.percent_bps',
  type: bps({ min: 100, max: 9_900 }),
  unit: 'bps',
  default: 2_000,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Deposit, as a share of each supplier order',
  // Owner to confirm the default.
  help: 'In basis points (2000 is 20%): the deposit when the buyer names none, of what the order costs them, rounded up to a rupee. Per buying business.',
});

export const DEPOSIT_MIN_PERCENT = limit({
  key: 'commerce.checkout.deposit.min_percent_bps',
  type: bps({ min: 100, max: 9_900 }),
  unit: 'bps',
  default: 1_000,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Smallest deposit a buyer may choose',
  // Owner to confirm the default.
  help: 'In basis points (1000 is 10%): the floor of the percentage a buyer may ask. Per buying business.',
});

export const DEPOSIT_MAX_PERCENT = limit({
  key: 'commerce.checkout.deposit.max_percent_bps',
  type: bps({ min: 100, max: 9_900 }),
  unit: 'bps',
  default: 5_000,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Largest deposit a buyer may choose',
  // Owner to confirm the default.
  help: 'In basis points (5000 is 50%): the ceiling of the percentage a buyer may ask. Per buying business.',
});

export const DEPOSIT_MIN_ORDER = limit({
  key: 'commerce.checkout.deposit.min_order_paise',
  type: paise({ min: 100, max: 10_000_000_000 }),
  unit: 'paise',
  default: 2_500_000,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Smallest supplier order that takes a deposit',
  // Owner to confirm the default.
  help: 'In paise (₹25,000 as shipped): a supplier order costing the buyer less is paid whole at checkout. Per buying business.',
});

export const BALANCE_DUE = limit({
  key: 'commerce.checkout.deposit.balance_due',
  type: enumOf(BALANCE_DUE_RULES),
  unit: 'choice',
  default: 'before_dispatch',
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'When the balance falls due',
  // Owner to confirm the default.
  help: 'before_dispatch: nothing leaves the supplier until the balance is paid. on_delivery: the goods travel on the deposit and the supplier is paid only once the balance is. Per buying business.',
});

export const BALANCE_DAYS = limit({
  key: 'commerce.checkout.deposit.balance_days',
  type: int({ min: 1, max: 90 }),
  unit: 'days',
  default: 7,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Days to pay a balance due before dispatch',
  // Owner to confirm the default.
  help: 'Counted from the deposit; after them Ops are told the balance is overdue. Per buying business.',
});

export const DELIVERY_BALANCE_DAYS = limit({
  key: 'commerce.checkout.deposit.delivery_balance_days',
  type: int({ min: 1, max: 30 }),
  unit: 'days',
  default: 3,
  scopes: [...PER_BUYER],
  group: GROUP,
  label: 'Days to pay a balance due on delivery',
  // Owner to confirm the default.
  help: 'Counted from delivery; after them Ops are told the balance is overdue. Per buying business.',
});

export const BALANCE_PAY_MINUTES = limit({
  key: 'commerce.checkout.deposit.balance_pay_minutes',
  type: int({ min: 5, max: 1_440 }),
  unit: 'minutes',
  default: 30,
  scopes: ['default'],
  group: GROUP,
  label: 'Minutes to finish a balance payment once begun',
  // Owner to confirm the default.
  help: 'A balance payment begun and not finished lapses after these minutes and may be begun again.',
});

export const depositSettings = [
  DEPOSIT_ENABLED,
  DEPOSIT_BUYERS_SETTING,
  DEPOSIT_PERCENT,
  DEPOSIT_MIN_PERCENT,
  DEPOSIT_MAX_PERCENT,
  DEPOSIT_MIN_ORDER,
  BALANCE_DUE,
  BALANCE_DAYS,
  DELIVERY_BALANCE_DAYS,
  BALANCE_PAY_MINUTES,
] as const;
