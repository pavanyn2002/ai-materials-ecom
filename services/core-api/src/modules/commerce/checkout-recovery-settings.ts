// Checkout recovery's settings (docs/design/marketplace-orders.md §11; plan TD-07): the grace
// a checkout's stock is held past its time to pay, and when and how often a payment Commerce
// could not turn into an order is looked at again. Each shipped default is the constant it
// replaced or the value built, so nothing changes until someone edits (configuration.md C10).
import {
  defineGroup,
  defineSetting,
  duration,
  int,
  PAYMENT_WINDOW,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { STOCK_HOLD_GRACE_MINUTES } from './checkout-rules';
import {
  CHECKOUT_CANCELS_PER_HOUR,
  RECOVERY_BATCH,
  RECOVERY_MAX_ATTEMPTS,
  RECOVERY_RETRY_MINUTES,
  RECOVERY_UNCONFIRMED_AFTER_MINUTES,
} from './checkout-recovery-rules';
import { STOCK_HOLD_MAX } from './settings';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'group' | 'label' | 'help'
>;
/** A limit Commerce edits alone, in force once saved; none is shown to the public. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    scopes: ['default'],
    public: false,
    ...d,
  });

const GROUP = 'Orders › Payment recovery';

/** Q4: how long past its time to pay a checkout's stock stays held, for the payment's event. */
export const STOCK_HOLD_GRACE = limit({
  key: 'commerce.checkout.stock_hold_grace_minutes',
  // Never below the shipped five minutes: the longest stock hold's own floor counts on it.
  type: duration('minutes', { min: STOCK_HOLD_GRACE_MINUTES, max: 120 }),
  unit: 'minutes',
  default: STOCK_HOLD_GRACE_MINUTES,
  group: GROUP,
  label: 'Stock held after the time to pay',
  help: 'Minutes a checkout’s stock stays held after its time to pay ends, so a payment made in the last moments still finds it. A payment whose stock has gone is refunded.',
});

export const RECOVERY_UNCONFIRMED_AFTER = limit({
  key: 'commerce.checkout.recovery.unconfirmed_after_minutes',
  type: duration('minutes', { min: 1, max: 1_440 }),
  unit: 'minutes',
  default: RECOVERY_UNCONFIRMED_AFTER_MINUTES,
  group: GROUP,
  label: 'Ask Payments about a silent checkout after',
  help: 'Minutes after a checkout’s time to pay ended with no word from Payments before Commerce asks whether it was paid or lapsed, and applies the answer.',
});

export const RECOVERY_RETRY = limit({
  key: 'commerce.checkout.recovery.retry_minutes',
  type: duration('minutes', { min: 1, max: 1_440 }),
  unit: 'minutes',
  default: RECOVERY_RETRY_MINUTES,
  group: GROUP,
  label: 'Try a recovery again after',
  help: 'Minutes between two tries to cancel and refund a paid order whose stock had gone, and between two questions to Payments about the same silent checkout.',
});

export const RECOVERY_ATTEMPTS = limit({
  key: 'commerce.checkout.recovery.max_attempts',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: RECOVERY_MAX_ATTEMPTS,
  group: GROUP,
  label: 'Tries before Ops review',
  help: 'How many failed tries to recover a paid order before it is handed to Ops for review. A try that failed because Payments or the carrier was down is not counted.',
});

export const RECOVERY_SWEEP_BATCH = limit({
  key: 'commerce.checkout.recovery.batch',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: RECOVERY_BATCH,
  group: GROUP,
  label: 'Recoveries looked at per run',
  help: 'The most silent checkouts, and the most open recoveries, one run of the sweep looks at.',
});

export const CHECKOUT_CANCELS = limit({
  key: 'commerce.checkout.recovery.cancels_per_hour',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: CHECKOUT_CANCELS_PER_HOUR,
  group: GROUP,
  label: 'Orders given up per hour',
  help: 'How many times an hour one customer may give up an order waiting for payment; each asks Payments to close its payment.',
});

export const checkoutRecoverySettings = [
  STOCK_HOLD_GRACE,
  RECOVERY_UNCONFIRMED_AFTER,
  RECOVERY_RETRY,
  RECOVERY_ATTEMPTS,
  RECOVERY_SWEEP_BATCH,
  CHECKOUT_CANCELS,
] as const;

/** Q4: the time to pay and the grace in force fit within the longest stock hold. */
export const checkoutRecoverySettingGroups = [
  defineGroup({
    keys: [PAYMENT_WINDOW, STOCK_HOLD_GRACE, STOCK_HOLD_MAX],
    check: (values) =>
      (values[PAYMENT_WINDOW.key] as number) + (values[STOCK_HOLD_GRACE.key] as number) >
      (values[STOCK_HOLD_MAX.key] as number)
        ? ['the time to pay and the stock’s grace must fit within the longest stock hold']
        : [],
  }),
];
