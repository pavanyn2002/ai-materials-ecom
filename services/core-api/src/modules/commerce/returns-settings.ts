// Returns' settings (docs/design/returns.md §5; plan TD-11): each feature's switch, per
// supplier or per buying business with the scope `party:<org id>`, and each number. Each is a
// shipped default until someone edits it; each is for the owner to confirm.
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

const GROUP = 'Orders › Returns and credits';

export const RETURNS_PER_ORDER = limit({
  key: 'commerce.returns.count_limit',
  type: int({ min: 1, max: 50 }),
  unit: 'count',
  default: 10,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Returns and credits one order may have',
  // Owner to confirm the default.
  help: 'One at a time, each for some lines and quantities. 1: one return per order, as before. Per supplier with the scope party:<seller org id>.',
});

export const SUPPLIER_AUTHORISES = limit({
  key: 'commerce.returns.supplier_authorises',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'The supplier authorises a return before its pickup',
  // Owner to confirm the default.
  help: 'On: the pickup is booked once the supplier accepts, Ops authorise, or the deadline passes as below. Off: authorised by the platform’s policy at once, as before. Per supplier with the scope party:<seller org id>.',
});

export const RESPONSE_HOURS = limit({
  key: 'commerce.returns.response_hours',
  type: int({ min: 1, max: 720 }),
  unit: 'hours',
  default: 48,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Hours a supplier has to answer a return',
  // Owner to confirm the default.
  help: 'Then Ops’ exception opens. Per supplier.',
});

export const CREDIT_SUPPLIER_AUTHORISES = limit({
  key: 'commerce.returns.credit_supplier_authorises',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'The supplier answers a buyer’s credit for goods not delivered first',
  // Owner to confirm the default.
  help: 'On: a credit the buyer asks rests on the buyer’s own receipt, so the supplier accepts or refuses it first (silence as below). A credit of what the supplier closed unsent, or one Ops ask, needs no answer. Per supplier.',
});

export const SILENCE_AUTHORISES = limit({
  key: 'commerce.returns.silence_authorises',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'A return the supplier did not answer in time is authorised',
  // Owner to confirm the default.
  help: 'On: its pickup is booked at the deadline and Ops are told. Off: it waits for Ops’ decision. Per supplier.',
});

export const INSPECTION_HOURS = limit({
  key: 'commerce.returns.inspection_hours',
  type: int({ min: 0, max: 336 }),
  unit: 'hours',
  default: 0,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Hours a supplier has to inspect goods come back before the refund',
  // Owner to confirm the default.
  help: '0: the refund goes at once when the goods are back, as before. Otherwise it waits for the supplier’s inspection or these hours; an objection waits for Ops. Per supplier.',
});

export const CREDIT_CLOSED_REST = limit({
  key: 'commerce.returns.credit_closed_rest',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Units a supplier closed unsent are credited to the buyer',
  // Owner to confirm the default.
  help: 'On: once the order is delivered, a shortfall credit for what the supplier said it will not send is opened by itself, so the supplier is never paid for it. Per buying business with the scope party:<org id>.',
});

export const CREDIT_CLEARS_SHORTAGE = limit({
  key: 'commerce.returns.credit_clears_shortage',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'A settled credit closes the shortage it covers',
  // Owner to confirm the default.
  help: 'On: once credits cover every unit that never arrived, the order’s shortage exception closes by itself.',
});

export const REFUND_ATTEMPTS = limit({
  key: 'commerce.returns.refund_attempts',
  type: int({ min: 1, max: 10 }),
  unit: 'count',
  default: 3,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Times a failed return refund is asked again',
  // Owner to confirm the default.
  help: 'Then Ops’ exception opens and Ops ask again.',
});

export const REFUND_RETRY_MINUTES = limit({
  key: 'commerce.returns.refund_retry_minutes',
  type: int({ min: 5, max: 1440 }),
  unit: 'minutes',
  default: 60,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Minutes before a failed return refund is asked again',
  // Owner to confirm the default.
  help: '',
});

export const RELEASE_AGREEMENT_UNITS = limit({
  key: 'commerce.returns.release_agreement_units',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Refunded units go back to a rate agreement',
  // Owner to confirm the default.
  help: 'On: units of a call-off refunded by a return or credit may be called off again. Per buying business.',
});

export const RETURN_WRITES = limit({
  key: 'commerce.returns.writes_per_hour',
  type: int({ min: 5, max: 10_000 }),
  unit: 'count',
  default: 60,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Return and credit steps a person may take an hour',
  // Owner to confirm the default.
  help: 'Requests, answers, inspections and decisions by one person.',
});

export const returnsSettings = [
  RETURNS_PER_ORDER,
  SUPPLIER_AUTHORISES,
  RESPONSE_HOURS,
  CREDIT_SUPPLIER_AUTHORISES,
  SILENCE_AUTHORISES,
  INSPECTION_HOURS,
  CREDIT_CLOSED_REST,
  CREDIT_CLEARS_SHORTAGE,
  REFUND_ATTEMPTS,
  REFUND_RETRY_MINUTES,
  RELEASE_AGREEMENT_UNITS,
  RETURN_WRITES,
] as const;
