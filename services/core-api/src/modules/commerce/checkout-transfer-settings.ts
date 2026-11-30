// A material checkout paid by bank transfer: its settings (docs/design/material-bank-transfer.md
// §5; plan TD-13). The feature's switch ships off until its gate passes; each setting may be
// set per buying business (`party:<org id>`). Each is for the owner to confirm.
import {
  boolean,
  CHECKOUT_TRANSFER_WINDOW_MAX_HOURS,
  defineSetting,
  int,
  paise,
  type SettingDefinition,
  type SettingType,
} from '../settings';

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

const GROUP = 'Orders › Bank transfer';

export const TRANSFER_ENABLED = limit({
  key: 'commerce.checkout.bank_transfer.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Material orders may be paid by bank transfer',
  // Owner to confirm the default.
  help: 'On: the buyer may pay a checkout by NEFT, RTGS, IMPS or UPI into an account opened for it alone. Per buying business with the scope party:<org id>. Off until its gate passes.',
});

export const TRANSFER_MIN = limit({
  key: 'commerce.checkout.bank_transfer.min_paise',
  type: paise({ min: 100, max: 10_000_000_000 }),
  unit: 'paise',
  default: 1_000_000,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Smallest order paid by bank transfer',
  // Owner to confirm the default.
  help: 'In paise (₹10,000 as shipped): below it the buyer pays at checkout. Per buying business.',
});

export const TRANSFER_WINDOW_HOURS = limit({
  key: 'commerce.checkout.bank_transfer.window_hours',
  type: int({ min: 1, max: CHECKOUT_TRANSFER_WINDOW_MAX_HOURS }),
  unit: 'hours',
  default: 24,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Hours the transfer account stays open',
  // Owner to confirm the default.
  help: 'The order’s price is kept for these hours and not changed; then an unpaid order lapses and a transfer after it is returned. Per buying business.',
});

export const TRANSFER_HOLD_STOCK = limit({
  key: 'commerce.checkout.bank_transfer.hold_stock',
  type: boolean(),
  unit: 'flag',
  default: true,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Hold the stock while the transfer is on its way',
  // Owner to confirm the default.
  help: 'On: the goods are held for the whole time the account is open. Off: only for the card checkout’s time to pay; a later transfer takes them again if they are still there, else that part is refunded. Per buying business.',
});

export const checkoutTransferSettings = [
  TRANSFER_ENABLED,
  TRANSFER_MIN,
  TRANSFER_WINDOW_HOURS,
  TRANSFER_HOLD_STOCK,
] as const;
