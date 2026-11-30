// Buyer-chosen transport's settings (docs/design/buyer-transport.md §5; TD-30): the switch, per
// buying business with the scope `party:<org id>`, the courier's parcel limits and how often a
// buyer may ask to change a placed order's way. Each is a shipped default until someone edits it;
// each is for the owner to confirm. The rates are each seller's own card; what each vehicle
// carries is Logistics' (`logistics.vehicles.capacities`).
import {
  boolean,
  defineGroup,
  defineSetting,
  int,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import type { ParcelLimits } from './transport-rules';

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

const GROUP = 'Orders › Transport choice';

export const TRANSPORT_CHOICE_ENABLED = limit({
  key: 'commerce.transport_choice.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Buyers choose how goods come',
  // Owner to confirm the default.
  help: 'On: for each seller with a transport card in force, the buyer chooses at checkout between the seller’s own delivery, a courier (parcels), a truck by vehicle type and a store pickup, each with its price and earliest slot. Per buying business with the scope party:<org id>. Off by default: every consignment goes as before.',
});

export const COURIER_MAX_PIECE_KG = limit({
  key: 'commerce.transport_choice.courier_max_piece_kg',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: 30,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Heaviest piece a courier takes',
  // Owner to confirm the default.
  help: 'A consignment with a heavier piece is not offered the courier.',
});

export const COURIER_MAX_TOTAL_KG = limit({
  key: 'commerce.transport_choice.courier_max_total_kg',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: 100,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Heaviest consignment a courier takes',
  // Owner to confirm the default.
  help: 'A heavier consignment is not offered the courier; no less than the heaviest piece.',
});

export const COURIER_MAX_LENGTH_MM = limit({
  key: 'commerce.transport_choice.courier_max_length_mm',
  type: int({ min: 100, max: 3_000 }),
  unit: 'count',
  default: 1_200,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Longest piece a courier takes',
  // Owner to confirm the default.
  help: 'A consignment with a longer piece is not offered the courier.',
});

export const CHANGE_ASKS_PER_ORDER = limit({
  key: 'commerce.transport_choice.change_asks_per_order',
  type: int({ min: 0, max: 10 }),
  unit: 'count',
  default: 3,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Changes a buyer may ask per order',
  // Owner to confirm the default.
  help: 'How many times a buyer may ask the supplier to change how a placed order comes; the supplier agrees or declines each.',
});

export const transportSettings = [
  TRANSPORT_CHOICE_ENABLED,
  COURIER_MAX_PIECE_KG,
  COURIER_MAX_TOTAL_KG,
  COURIER_MAX_LENGTH_MM,
  CHANGE_ASKS_PER_ORDER,
] as const;

/** T5: a whole consignment weighs no less than its heaviest piece. */
export const transportSettingGroups = [
  defineGroup({
    keys: [COURIER_MAX_PIECE_KG, COURIER_MAX_TOTAL_KG],
    check: (values) =>
      (values[COURIER_MAX_PIECE_KG.key] as number) <= (values[COURIER_MAX_TOTAL_KG.key] as number)
        ? []
        : ['a courier’s heaviest consignment is no lighter than its heaviest piece'],
  }),
];

/** T1: whether buyers choose for this buyer now. */
export const transportChoiceOn = (
  settings: SettingsReader,
  at: Date,
  buyerOrgId: string | null,
): boolean =>
  settings.at(TRANSPORT_CHOICE_ENABLED, at, buyerOrgId ? `party:${buyerOrgId}` : undefined);

/** T5: the courier's parcel limits now. */
export const parcelLimits = (settings: SettingsReader, at: Date): ParcelLimits => ({
  maxPieceKg: settings.at(COURIER_MAX_PIECE_KG, at),
  maxTotalKg: settings.at(COURIER_MAX_TOTAL_KG, at),
  maxLengthMm: settings.at(COURIER_MAX_LENGTH_MM, at),
});
