// Shared transport's settings (docs/design/shared-transport.md §5; plan TD-24): the pilot's
// switch, per buying business with the scope `party:<org id>`, and every number: how many stops,
// how full a vehicle is loaded and the largest allowed, how long a stop may wait, the pickup
// windows, the charge per further stop, the saving a trip must bring and how its freight is
// shared. Each is a shipped default until someone edits it; each is for the owner to confirm.
// What each vehicle carries is Logistics' (`logistics.vehicles.capacities`).
import {
  boolean,
  bps,
  defineGroup,
  defineSetting,
  duration,
  enumOf,
  hourOfDay,
  int,
  paise,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import { VEHICLE_CLASSES } from '../logistics';
import { ALLOCATION_RULES, DEFAULT_TRIP_RULES, type TripRules } from './shared-transport-rules';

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

const GROUP = 'Orders › Shared transport';
const D = DEFAULT_TRIP_RULES;

export const SHARED_TRANSPORT_ENABLED = limit({
  key: 'commerce.shared_transport.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Shared transport (pilot)',
  // Owner to confirm the default.
  help: 'On: a buyer may choose to have opted-in suppliers’ consignments to one site carried in one vehicle, with its freight shared by the rule below, shown before they choose. Per buying business with the scope party:<org id>. Off by default.',
});

export const SHARED_MAX_STOPS = limit({
  key: 'commerce.shared_transport.max_stops',
  type: int({ min: 2, max: 10 }),
  unit: 'count',
  default: D.maxStops,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Most suppliers one vehicle collects from',
  // Owner to confirm the default.
  help: 'A trip with more stops than this is not offered.',
});

export const SHARED_FILL = limit({
  key: 'commerce.shared_transport.fill_bps',
  type: bps({ min: 1_000, max: 10_000 }),
  unit: 'bps',
  default: D.fillBps,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'How full a shared vehicle is loaded',
  // Owner to confirm the default.
  help: 'The share of a vehicle’s weight and volume a trip may use; its longest piece must fit outright.',
});

export const SHARED_MAX_VEHICLE = limit({
  key: 'commerce.shared_transport.max_vehicle',
  type: enumOf(VEHICLE_CLASSES),
  unit: 'choice',
  default: D.maxVehicle,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Largest vehicle for a shared trip',
  // Owner to confirm the default.
  help: 'A trip that needs a larger vehicle is not offered. What each vehicle carries is logistics.vehicles.capacities.',
});

export const SHARED_MAX_WAIT = limit({
  key: 'commerce.shared_transport.max_wait_days',
  type: duration('days', { min: 0, max: 14 }),
  unit: 'days',
  default: D.maxWaitDays,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Longest a supplier’s goods wait for the slowest',
  // Owner to confirm the default.
  help: 'Working days a consignment may wait beyond its own readiness for the trip’s slowest stop.',
});

export const SHARED_START = limit({
  key: 'commerce.shared_transport.start_hour',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: D.startHour,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'First pickup window opens',
  // Owner to confirm the default.
  help: 'The hour (IST) the trip’s first stop is collected from.',
});

export const SHARED_END = limit({
  key: 'commerce.shared_transport.end_hour',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: D.endHour,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Last pickup window ends',
  // Owner to confirm the default.
  help: 'Every stop’s window ends by this hour (IST); after the first hour.',
});

export const SHARED_STOP_MINUTES = limit({
  key: 'commerce.shared_transport.stop_minutes',
  type: duration('minutes', { min: 15, max: 240 }),
  unit: 'minutes',
  default: D.stopMinutes,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Each stop’s pickup window',
  // Owner to confirm the default.
  help: 'Minutes each supplier has to load, one after another.',
});

export const SHARED_STOP_CHARGE = limit({
  key: 'commerce.shared_transport.stop_charge_paise',
  type: paise({ min: 0, max: 1_000_000 }),
  unit: 'paise',
  default: Number(D.stopChargePaise),
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Charge for each further stop',
  // Owner to confirm the default.
  help: 'Added to the carrier’s freight for the combined load for each stop after the first, before GST.',
});

export const SHARED_MIN_SAVING = limit({
  key: 'commerce.shared_transport.min_saving_bps',
  type: bps({ min: 0, max: 9_000 }),
  unit: 'bps',
  default: D.minSavingBps,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Least saving a shared trip must bring',
  // Owner to confirm the default.
  help: 'A trip is offered only when its freight is at least this much below the consignments’ own freights together.',
});

export const SHARED_ALLOCATION = limit({
  key: 'commerce.shared_transport.allocation',
  type: enumOf(ALLOCATION_RULES),
  unit: 'choice',
  default: D.allocation,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'How a shared trip’s freight is shared',
  // Owner to confirm the default.
  help: 'weight, volume, value (the goods with GST) or equal: each supplier’s consignment pays its part, in whole paise by the largest remainder, adding up to the trip’s freight exactly; shown to the buyer before they choose. Per buying business with the scope party:<org id>.',
});

export const sharedTransportSettings = [
  SHARED_TRANSPORT_ENABLED,
  SHARED_MAX_STOPS,
  SHARED_FILL,
  SHARED_MAX_VEHICLE,
  SHARED_MAX_WAIT,
  SHARED_START,
  SHARED_END,
  SHARED_STOP_MINUTES,
  SHARED_STOP_CHARGE,
  SHARED_MIN_SAVING,
  SHARED_ALLOCATION,
] as const;

/** S7: the first window opens before the last one ends. */
export const sharedTransportSettingGroups = [
  defineGroup({
    keys: [SHARED_START, SHARED_END],
    check: (values) =>
      (values[SHARED_START.key] as number) < (values[SHARED_END.key] as number)
        ? []
        : ['the first pickup window opens before the last one ends'],
  }),
];

/** Every rule in force now, for a buying business or the customer themselves. */
export function tripRules(
  settings: SettingsReader,
  at: Date,
  buyerOrgId: string | null,
): TripRules {
  const party = buyerOrgId ? `party:${buyerOrgId}` : undefined;
  return {
    maxStops: settings.at(SHARED_MAX_STOPS, at),
    fillBps: settings.at(SHARED_FILL, at),
    maxVehicle: settings.at(SHARED_MAX_VEHICLE, at),
    maxWaitDays: settings.at(SHARED_MAX_WAIT, at),
    startHour: settings.at(SHARED_START, at),
    endHour: settings.at(SHARED_END, at),
    stopMinutes: settings.at(SHARED_STOP_MINUTES, at),
    stopChargePaise: BigInt(settings.at(SHARED_STOP_CHARGE, at)),
    minSavingBps: settings.at(SHARED_MIN_SAVING, at),
    allocation: settings.at(SHARED_ALLOCATION, at, party),
  };
}

/** S1: whether the pilot is on for this buyer. */
export const sharedTransportOn = (
  settings: SettingsReader,
  at: Date,
  buyerOrgId: string | null,
): boolean =>
  settings.at(SHARED_TRANSPORT_ENABLED, at, buyerOrgId ? `party:${buyerOrgId}` : undefined);
