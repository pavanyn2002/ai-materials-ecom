// Payment visibility's settings (docs/design/payment-visibility.md §5; plan TD-12): the
// check's waits and grace, the stuck-refund recovery's switch, what a supplier and a buyer see
// (per buying business with the scope `party:<org id>`), and Ops' rechecks. Each is a shipped
// default until someone edits it; each is for the owner to confirm.
import { boolean, defineSetting, int, type SettingDefinition, type SettingType } from '../settings';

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

const GROUP = 'Orders › Payments and payouts';

export const MISMATCH_GRACE_MINUTES = limit({
  key: 'commerce.payments.mismatch_grace_minutes',
  type: int({ min: 5, max: 1440 }),
  unit: 'minutes',
  default: 60,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Minutes a disagreement with Payments lasts before Ops are asked',
  // Owner to confirm the default.
  help: 'A release or refund on its way (an event not yet heard) never opens an exception.',
});

export const RELEASE_WAIT_HOURS = limit({
  key: 'commerce.payments.release_wait_hours',
  type: int({ min: 1, max: 720 }),
  unit: 'hours',
  default: 24,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Hours after its release day an undisputed order may stay unreleased',
  // Owner to confirm the default.
  help: 'Then the check finds it overdue.',
});

export const PAYOUT_WAIT_HOURS = limit({
  key: 'commerce.payments.payout_wait_hours',
  type: int({ min: 1, max: 720 }),
  unit: 'hours',
  default: 48,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Hours a payout may stay unsettled before Ops are asked',
  // Owner to confirm the default.
  help: 'Payments raises Finance’s own PAYOUT_WAITING break at 24 hours; this asks Ops on the order.',
});

export const REFUND_WAIT_DAYS = limit({
  key: 'commerce.payments.refund_wait_days',
  type: int({ min: 1, max: 60 }),
  unit: 'days',
  default: 7,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Days a refund may stay unsettled at the aggregator before Ops are asked',
  // Owner to confirm the default.
  help: 'Aggregators settle refunds in 5 to 7 working days.',
});

export const CHECK_DAYS = limit({
  key: 'commerce.payments.check_days',
  type: int({ min: 7, max: 365 }),
  unit: 'days',
  default: 90,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Days after its last change a settled order is still checked against Payments',
  // Owner to confirm the default.
  help: 'Released and refunded orders older than this are no longer checked.',
});

export const RECOVER_STUCK_REFUNDS = limit({
  key: 'commerce.payments.recover_stuck_refunds',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'A return refund Payments failed while the return still waits is asked again',
  // Owner to confirm the default.
  help: 'On: handed to the returns’ own recovery once, which asks again under a new key. Off: only Ops’ exception.',
});

export const SUPPLIER_SEES_DISPUTE_REASON = limit({
  key: 'commerce.payments.supplier_sees_dispute_reason',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'The supplier sees why its money waits',
  // Owner to confirm the default.
  help: 'On: a claim, a return, the site’s receipt or the platform, with the quantities held or short. Off: only that it is disputed. Per buying business with the scope party:<org id>.',
});

export const BUYER_SEES_EXTRAS = limit({
  key: 'commerce.payments.buyer_sees_extras',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Approved extra charges show as outstanding to the buyer',
  // Owner to confirm the default.
  help: 'Extras the buyer approved are not collected yet; on, the payment shows them beside what is outstanding. Per buying business.',
});

export const RECHECKS_PER_HOUR = limit({
  key: 'commerce.payments.rechecks_per_hour',
  type: int({ min: 1, max: 600 }),
  unit: 'count',
  default: 60,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Checks and recovery decisions one staff member may make an hour',
  // Owner to confirm the default.
  help: '',
});

/** FG-13 (buyer-extras.md §7): payment receipts a person may ask for an hour. */
export const RECEIPTS_PER_HOUR = limit({
  key: 'commerce.receipts.per_hour',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: 10,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Payment receipts a person may ask for an hour',
  help: 'Each asks for a PDF; one asked again within ten minutes is the same.',
});

export const paymentSettings = [
  MISMATCH_GRACE_MINUTES,
  RELEASE_WAIT_HOURS,
  PAYOUT_WAIT_HOURS,
  REFUND_WAIT_DAYS,
  CHECK_DAYS,
  RECOVER_STUCK_REFUNDS,
  SUPPLIER_SEES_DISPUTE_REASON,
  BUYER_SEES_EXTRAS,
  RECHECKS_PER_HOUR,
  RECEIPTS_PER_HOUR,
];
