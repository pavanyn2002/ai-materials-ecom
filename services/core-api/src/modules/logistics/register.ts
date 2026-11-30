// Logistics' settings on the register (docs/design/configuration.md §10 S3): the working week and
// the pickup gap the delivery promise counts, and the weight bands that pick the vehicle
// (pickup-otp.md P7), folded in from `logistics_vehicle_bands`. Each default is the constant it
// replaced (C10). The volumetric divisor and weight slab stay code: the carrier works out the
// chargeable weight it bills, and only the mock carrier uses them.
import {
  boolean,
  defineGroup,
  defineSetting,
  enumOf,
  int,
  listOf,
  recordsOf,
  type RecordValue,
} from '../settings';
import {
  DEFAULT_VEHICLE_BANDS,
  MAX_THREE_WHEELER_GRAMS,
  VEHICLE_CLASSES,
  vehicleBandsProblems,
} from './pickup-rules';
import { PICKUP_AFTER_READY_DAYS, WEEKDAYS, WORKING_WEEK } from './rules';
import {
  CAPACITY_MAX_KG,
  CAPACITY_MAX_LENGTH_MM,
  CAPACITY_MAX_LITRES,
  capacitiesOf,
  capacitiesProblems,
  DEFAULT_VEHICLE_CAPACITIES,
} from './vehicle-rules';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'logistics:manage',
  scopes: ['default'],
  public: false,
} as const;

export const WORKING_DAYS = defineSetting({
  ...common,
  key: 'logistics.promise.working_days',
  type: listOf(enumOf(WEEKDAYS), 7),
  unit: 'choice',
  default: [...WORKING_WEEK],
  group: 'Logistics › Delivery promise',
  label: 'Working days',
  help: 'The days sellers dispatch and carriers collect; the holiday list is skipped as well. At least one day.',
});

export const PICKUP_AFTER_READY = defineSetting({
  ...common,
  key: 'logistics.promise.pickup_after_ready_days',
  type: int({ min: 0, max: 5 }),
  unit: 'days',
  default: PICKUP_AFTER_READY_DAYS,
  group: 'Logistics › Delivery promise',
  label: 'Pickup after the goods are ready',
  help: 'Working days from the seller’s ready date to the carrier’s pickup, counted in every delivery promise.',
});

const band = { type: int({ min: 1, max: MAX_THREE_WHEELER_GRAMS }), unit: 'count' } as const;

export const TWO_WHEELER_MAX_GRAMS = defineSetting({
  ...common,
  ...band,
  key: 'logistics.vehicles.two_wheeler_max_grams',
  default: DEFAULT_VEHICLE_BANDS.twoWheelerMaxGrams,
  group: 'Logistics › Vehicles',
  label: 'Two-wheeler: heaviest load (grams)',
  help: 'The heaviest chargeable weight a two-wheeler collects; less than the three-wheeler’s.',
});

export const THREE_WHEELER_MAX_GRAMS = defineSetting({
  ...common,
  ...band,
  key: 'logistics.vehicles.three_wheeler_max_grams',
  default: DEFAULT_VEHICLE_BANDS.threeWheelerMaxGrams,
  group: 'Logistics › Vehicles',
  label: 'Three-wheeler: heaviest load (grams)',
  help: 'The heaviest chargeable weight a three-wheeler collects, at most 2,000 kg; heavier goes by mini truck.',
});

export const VEHICLE_CAPACITIES = defineSetting({
  ...common,
  key: 'logistics.vehicles.capacities',
  // TD-19 (handover.md V2): per supplier with the scope party:<seller org id>, its own fleet.
  scopes: ['default', 'party'],
  type: recordsOf(
    [
      { name: 'vehicle', type: enumOf(VEHICLE_CLASSES) },
      { name: 'maxKg', type: int({ min: 1, max: CAPACITY_MAX_KG }) },
      { name: 'maxLitres', type: int({ min: 1, max: CAPACITY_MAX_LITRES }) },
      { name: 'maxLengthMm', type: int({ min: 100, max: CAPACITY_MAX_LENGTH_MM }) },
      { name: 'available', type: boolean() },
    ],
    { unique: ['vehicle'], maxItems: VEHICLE_CLASSES.length },
  ),
  unit: 'text',
  default: DEFAULT_VEHICLE_CAPACITIES as unknown as readonly RecordValue[],
  group: 'Logistics › Vehicles',
  label: 'What each vehicle carries',
  // Owner to confirm the default.
  help: 'Per vehicle class: the heaviest load (kg), the most volume (litres) and the longest piece (mm) one vehicle carries, and whether it can be sent at all. A class left out is never sent. The default is the carrier’s; a supplier’s own fleet with the scope party:<seller org id>.',
  valueCheck: (value) =>
    capacitiesProblems(capacitiesOf(value as readonly RecordValue[])).concat(
      capacitiesOf(value as readonly RecordValue[]).some((c) => c.available)
        ? []
        : ['at least one vehicle can be sent'],
    ),
});

export const VEHICLE_SIZE_CHECK = defineSetting({
  ...common,
  key: 'logistics.vehicles.size_check',
  type: boolean(),
  unit: 'flag',
  default: true,
  group: 'Logistics › Vehicles',
  label: 'The load’s size picks the carrier’s vehicle too',
  help: 'On: a quote names the larger of the vehicle its weight band calls for and the one its volume and longest piece need. Off: by weight alone, as before.',
});

export const logisticsSettings = [
  WORKING_DAYS,
  PICKUP_AFTER_READY,
  TWO_WHEELER_MAX_GRAMS,
  THREE_WHEELER_MAX_GRAMS,
  VEHICLE_CAPACITIES,
  VEHICLE_SIZE_CHECK,
] as const;

export const logisticsSettingGroups = [
  defineGroup({
    keys: [WORKING_DAYS],
    check: (values) =>
      (values[WORKING_DAYS.key] as unknown[]).length === 0
        ? ['the working week needs at least one day']
        : new Set(values[WORKING_DAYS.key] as unknown[]).size !==
            (values[WORKING_DAYS.key] as unknown[]).length
          ? ['a day is listed twice']
          : [],
  }),
  // P7: a two-wheeler takes less than a three-wheeler.
  defineGroup({
    keys: [TWO_WHEELER_MAX_GRAMS, THREE_WHEELER_MAX_GRAMS],
    check: (values) =>
      vehicleBandsProblems({
        twoWheelerMaxGrams: values[TWO_WHEELER_MAX_GRAMS.key] as number,
        threeWheelerMaxGrams: values[THREE_WHEELER_MAX_GRAMS.key] as number,
      }),
  }),
];
