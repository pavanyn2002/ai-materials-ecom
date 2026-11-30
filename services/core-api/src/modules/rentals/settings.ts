// Equipment rental's settings (docs/design/equipment-rental.md §10; TX-06): the feature's switch,
// the kinds of machine, the hire's limits, the deposit, the claim window and the proof. Those a
// machine's owner decides are also set per owner with the scope `party:<owner org id>`. Each is a
// shipped default until someone edits it; each is for the owner to confirm (design §9).
import {
  boolean,
  bps,
  defineSetting,
  int,
  paise,
  recordsOf,
  text,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { DEFAULT_KINDS, KIND_MAX } from './rules';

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

const GROUP = 'Rentals › Equipment hire';
const PER_OWNER = ['default', 'party'] as const;
const DEFAULT_ONLY = ['default'] as const;

export const RENTALS_ENABLED = limit({
  key: 'rentals.hire.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Equipment may be listed and hired',
  // Owner to confirm the default.
  help: 'On: the owner may list machines and take bookings. Off: nothing is listed or booked; bookings already made can be finished. Switch it on per owner with the scope party:<owner org id>. Off until its gate passes.',
});

export const RENTALS_KINDS = limit({
  key: 'rentals.equipment.kinds',
  type: recordsOf(
    [
      { name: 'code', type: text(KIND_MAX, '^[a-z][a-z0-9_]*$') },
      { name: 'label', type: text(80) },
    ],
    { unique: ['code'], maxItems: 60 },
  ),
  unit: 'choice',
  default: DEFAULT_KINDS.map((k) => ({ code: k.code, label: k.label })),
  scopes: [...DEFAULT_ONLY],
  group: GROUP,
  label: 'Kinds of machine',
  // Owner to confirm the default.
  help: 'The kinds an owner picks from, a code and its English label. A kind removed here is not offered again; machines already listed keep theirs.',
});

export const RENTALS_MONTH_DAYS = limit({
  key: 'rentals.pricing.month_days',
  type: int({ min: 28, max: 31 }),
  unit: 'days',
  default: 30,
  scopes: [...DEFAULT_ONLY],
  group: GROUP,
  label: 'Days in a rental month',
  // Owner to confirm the default.
  help: 'A hire billed by the month counts a started month of this many days.',
});

export const RENTALS_MIN_NOTICE_HOURS = limit({
  key: 'rentals.bookings.min_notice_hours',
  type: int({ min: 0, max: 720 }),
  unit: 'hours',
  default: 2,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Least notice before a hire starts',
  // Owner to confirm the default.
  help: 'A hire must start at least this many hours from the request. Per owner.',
});

export const RENTALS_MAX_HIRE_DAYS = limit({
  key: 'rentals.bookings.max_hire_days',
  type: int({ min: 1, max: 365 }),
  unit: 'days',
  default: 90,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Longest hire',
  // Owner to confirm the default.
  help: 'A single booking may last at most this many days. Per owner.',
});

export const RENTALS_HORIZON_DAYS = limit({
  key: 'rentals.bookings.horizon_days',
  type: int({ min: 1, max: 730 }),
  unit: 'days',
  default: 365,
  scopes: [...DEFAULT_ONLY],
  group: GROUP,
  label: 'How far ahead a hire may start',
  // Owner to confirm the default.
  help: 'A booking may start at most this many days from now.',
});

export const RENTALS_DEPOSIT_PERCENT = limit({
  key: 'rentals.deposits.percent_bps',
  type: bps(),
  unit: 'bps',
  default: 2_000,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Deposit as a share of the rent',
  // Owner to confirm the default.
  help: 'For a machine that sets no deposit of its own: this share of the rent, in basis points (2000 is 20%). 0: no deposit. Per owner.',
});

export const RENTALS_DEPOSIT_MIN = limit({
  key: 'rentals.deposits.min_paise',
  type: paise({ min: 0, max: 10_000_000_000 }),
  unit: 'paise',
  default: 100_000,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Smallest deposit',
  // Owner to confirm the default.
  help: 'A deposit worked out from the rent is at least this much. Per owner.',
});

export const RENTALS_DEPOSIT_DUE_HOURS = limit({
  key: 'rentals.deposits.due_hours',
  type: int({ min: 1, max: 168 }),
  unit: 'hours',
  default: 24,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Time to pay the deposit',
  // Owner to confirm the default.
  help: 'Hours from the owner’s confirmation; a deposit unpaid after them lapses and frees the machine. Per owner.',
});

export const RENTALS_AUTO_CONFIRM = limit({
  key: 'rentals.bookings.auto_confirm',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Confirm bookings without the owner',
  // Owner to confirm the default.
  help: 'On: a request for units that are free is confirmed at once and the deposit asked for. Off: the owner confirms each. Per owner.',
});

export const RENTALS_DISPUTE_HOURS = limit({
  key: 'rentals.disputes.window_hours',
  type: int({ min: 24, max: 720 }),
  unit: 'hours',
  default: 72,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Time to accept or dispute a damage claim',
  // Owner to confirm the default.
  help: 'Hours from the return in which the renter may accept or dispute; after them the owner may settle. Per owner.',
});

export const RENTALS_PROOF_PHOTOS_MIN = limit({
  key: 'rentals.handover.proof_photos_min',
  type: int({ min: 0, max: 10 }),
  unit: 'count',
  default: 1,
  scopes: [...PER_OWNER],
  group: GROUP,
  label: 'Photos a handover and a return need',
  // Owner to confirm the default.
  help: 'The fewest photos recorded with each. Per owner.',
});

export const RENTALS_WRITES_PER_HOUR = limit({
  key: 'rentals.hire.writes_per_hour',
  type: int({ min: 5, max: 10_000 }),
  unit: 'count',
  default: 120,
  scopes: [...DEFAULT_ONLY],
  group: GROUP,
  label: 'Rental changes a person may make an hour',
  // Owner to confirm the default.
  help: 'Listings, bookings and records written by one person.',
});

export const rentalSettings = [
  RENTALS_ENABLED,
  RENTALS_KINDS,
  RENTALS_MONTH_DAYS,
  RENTALS_MIN_NOTICE_HOURS,
  RENTALS_MAX_HIRE_DAYS,
  RENTALS_HORIZON_DAYS,
  RENTALS_DEPOSIT_PERCENT,
  RENTALS_DEPOSIT_MIN,
  RENTALS_DEPOSIT_DUE_HOURS,
  RENTALS_AUTO_CONFIRM,
  RENTALS_DISPUTE_HOURS,
  RENTALS_PROOF_PHOTOS_MIN,
  RENTALS_WRITES_PER_HOUR,
] as const;
