// Vehicle suitability, store pickup and proof of handover's settings (docs/design/handover.md §6;
// plan TD-19): each feature's switch, per buying business or per supplier with the scope
// `party:<org id>`, and every number. Each is a shipped default until someone edits it; each is
// for the owner to confirm. What each vehicle carries is Logistics' (`logistics.vehicles.*`).
import {
  boolean,
  defineGroup,
  defineSetting,
  duration,
  enumOf,
  hourOfDay,
  int,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { HAND_PIECE_KG, STAIRS_LENGTH_MM, VEHICLE_POLICIES } from './vehicle-rules';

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

const VEHICLE_GROUP = 'Orders › Vehicles';
const PICKUP_GROUP = 'Orders › Store pickup';
const HANDOVER_GROUP = 'Orders › Proof of handover';

export const VEHICLE_CHECKOUT_POLICY = limit({
  key: 'commerce.vehicles.checkout_policy',
  type: enumOf(VEHICLE_POLICIES),
  unit: 'choice',
  default: 'warn',
  public: false,
  scopes: ['default', 'party'],
  group: VEHICLE_GROUP,
  label: 'At checkout, a load no vehicle can bring to the site',
  // Owner to confirm the default.
  help: 'off: not checked. warn: each consignment shows whether a vehicle carries it and reaches the site, and what needs a look. refuse: a checkout with a consignment known not to fit is refused. Per buying business with the scope party:<org id>.',
});

export const VEHICLE_DISPATCH_POLICY = limit({
  key: 'commerce.vehicles.dispatch_policy',
  type: enumOf(VEHICLE_POLICIES),
  unit: 'choice',
  default: 'warn',
  public: false,
  scopes: ['default', 'party'],
  group: VEHICLE_GROUP,
  label: 'Before a supplier’s own vehicle leaves',
  // Owner to confirm the default.
  help: 'off: not checked. warn: the load (or the part) is checked against the vehicle named and the site, and the check is recorded. refuse: a vehicle known not to fit is refused, and missing facts need the supplier to confirm it looked. Per supplier with the scope party:<seller org id>.',
});

export const HAND_PIECE = limit({
  key: 'commerce.vehicles.hand_piece_kg',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: HAND_PIECE_KG,
  public: false,
  scopes: ['default'],
  group: VEHICLE_GROUP,
  label: 'Heaviest piece unloaded by hand (kg)',
  // Owner to confirm the default.
  help: 'A piece heavier than this needs a crew or equipment to unload: the check asks for a review.',
});

export const STAIRS_LENGTH = limit({
  key: 'commerce.vehicles.stairs_length_mm',
  type: int({ min: 300, max: 20_000 }),
  unit: 'count',
  default: STAIRS_LENGTH_MM,
  public: false,
  scopes: ['default'],
  group: VEHICLE_GROUP,
  label: 'Longest piece carried up stairs (mm)',
  // Owner to confirm the default.
  help: 'A longer piece going to a floor without a goods lift asks for a review.',
});

export const PICKUP_BOOKING_REQUIRED = limit({
  key: 'commerce.pickup.booking_required',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: PICKUP_GROUP,
  label: 'A pickup needs a booked slot',
  // Owner to confirm the default.
  help: 'On: the counter hands goods over only once the buyer booked a slot and named who collects. Per supplier with the scope party:<seller org id>.',
});

export const PICKUP_SLOT_DAYS = limit({
  key: 'commerce.pickup.slot_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: 14,
  public: false,
  scopes: ['default'],
  group: PICKUP_GROUP,
  label: 'Furthest a pickup may be booked ahead',
  // Owner to confirm the default.
  help: 'Days from today (IST) within which a buyer books a pickup slot.',
});

export const COUNTER_OPENS = limit({
  key: 'commerce.pickup.counter_opens_hour',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: 9,
  public: false,
  scopes: ['default', 'party'],
  group: PICKUP_GROUP,
  label: 'Counter opens',
  // Owner to confirm the default.
  help: 'The hour (IST) from which pickup slots are offered; per supplier with the scope party:<seller org id>.',
});

export const COUNTER_CLOSES = limit({
  key: 'commerce.pickup.counter_closes_hour',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: 19,
  public: false,
  scopes: ['default', 'party'],
  group: PICKUP_GROUP,
  label: 'Counter closes',
  // Owner to confirm the default.
  help: 'The hour (IST) by which a pickup slot ends; after the opening hour.',
});

export const PICKUP_REBOOKINGS = limit({
  key: 'commerce.pickup.rebookings',
  type: int({ min: 0, max: 20 }),
  unit: 'count',
  default: 3,
  public: false,
  scopes: ['default'],
  group: PICKUP_GROUP,
  label: 'Changes to a pickup booking',
  // Owner to confirm the default.
  help: 'How many times a buyer may move the slot or change who collects after booking.',
});

export const PICKUP_ID_CHECK = limit({
  key: 'commerce.pickup.id_check',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: PICKUP_GROUP,
  label: 'The counter checks the collector’s identity',
  // Owner to confirm the default.
  help: 'On: when the buyer names someone else to collect, the counter records the kind of identity document shown and its last four characters, and they must match what the buyer gave; a mismatch counts as a wrong code. Per buying business with the scope party:<org id>.',
});

export const SIGNATURE_REQUIRED = limit({
  key: 'commerce.handover.signature_required',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: HANDOVER_GROUP,
  label: 'A supplier’s own delivery needs the receiver’s signature',
  // Owner to confirm the default.
  help: 'On: besides photos, the receiver signs (an image the supplier uploads) before a delivery or a part is recorded. Per buying business with the scope party:<org id>.',
});

export const DISPUTE_HOURS = limit({
  key: 'commerce.handover.dispute_hours',
  type: duration('hours', { min: 1, max: 720 }),
  unit: 'hours',
  default: 72,
  public: false,
  scopes: ['default'],
  group: HANDOVER_GROUP,
  label: 'A handover may be disputed within',
  // Owner to confirm the default.
  help: 'Hours from a recorded handover in which the buyer may say it is not theirs or not right; Ops then own it.',
});

export const HANDOVER_WRITES = limit({
  key: 'commerce.handover.writes_per_hour',
  type: int({ min: 10, max: 10_000 }),
  unit: 'count',
  default: 120,
  public: false,
  scopes: ['default'],
  group: HANDOVER_GROUP,
  label: 'Pickup and handover changes a person may make an hour',
  // Owner to confirm the default.
  help: 'Bookings, failed pickups and disputes by one person; their vehicle checks are counted apart, to the same number.',
});

export const vehicleSettings = [
  VEHICLE_CHECKOUT_POLICY,
  VEHICLE_DISPATCH_POLICY,
  HAND_PIECE,
  STAIRS_LENGTH,
  PICKUP_BOOKING_REQUIRED,
  PICKUP_SLOT_DAYS,
  COUNTER_OPENS,
  COUNTER_CLOSES,
  PICKUP_REBOOKINGS,
  PICKUP_ID_CHECK,
  SIGNATURE_REQUIRED,
  DISPUTE_HOURS,
  HANDOVER_WRITES,
] as const;

/** P1: the counter opens before it closes. */
export const vehicleSettingGroups = [
  defineGroup({
    keys: [COUNTER_OPENS, COUNTER_CLOSES],
    check: (values) =>
      (values[COUNTER_OPENS.key] as number) < (values[COUNTER_CLOSES.key] as number)
        ? []
        : ['the counter opens before it closes'],
  }),
];
