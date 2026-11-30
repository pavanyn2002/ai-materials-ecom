// Supplier price levels: their settings (docs/design/price-levels.md §7; TD-28). Each is a
// shipped default until someone edits it, for the owner to confirm. The slabs themselves are each
// seller's own, on its ladders.
import {
  boolean,
  defineSetting,
  int,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import { DISCOUNT_CEILING_BPS, SLABS_CEILING } from './price-level-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help'
>;
/** A limit Commerce edits alone, in force once saved. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    scopes: ['default'],
    ...d,
  });

const GROUP = 'Trade › Price levels';

export const PRICE_LEVELS_ENABLED = limit({
  key: 'commerce.price_levels.enabled',
  // Read each time a cart is priced and at each save; ladders stay readable when off.
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  group: GROUP,
  label: 'Sellers’ price levels',
  help: 'On: a seller’s own price ladders (by quantity and by the buyer’s spend with it) price carts and checkouts. Off: no level prices a line and no ladder is changed; ladders are kept.',
});

export const PRICE_LEVEL_SPEND_DAYS = limit({
  key: 'commerce.price_levels.spend_days',
  type: int({ min: 7, max: 730 }),
  unit: 'days',
  default: 90,
  public: false,
  group: GROUP,
  label: 'Days of a buyer’s spend that count for a price level',
  // Owner to confirm the default.
  help: 'A buyer’s spend with a seller is what it bought from that seller in checkouts paid this many days back, before GST, less orders cancelled or refunded in full.',
});

export const PRICE_LEVEL_SLABS = limit({
  key: 'commerce.price_levels.slabs_per_ladder',
  type: int({ min: 1, max: SLABS_CEILING }),
  unit: 'count',
  default: 10,
  public: false,
  group: GROUP,
  label: 'Slabs per price ladder',
  // Owner to confirm the default.
  help: 'Most slabs a seller sets for one product or one brand.',
});

export const PRICE_LEVEL_LADDERS = limit({
  key: 'commerce.price_levels.ladders_per_seller',
  type: int({ min: 1, max: 5000 }),
  unit: 'count',
  default: 1000,
  public: false,
  group: GROUP,
  label: 'Price ladders per seller',
  // Owner to confirm the default.
  help: 'Most products and brands one seller sets a ladder for; deleting one makes room.',
});

export const PRICE_LEVEL_MAX_DISCOUNT = limit({
  key: 'commerce.price_levels.max_discount_bps',
  type: int({ min: 100, max: DISCOUNT_CEILING_BPS }),
  unit: 'bps',
  default: 5000,
  public: false,
  group: GROUP,
  label: 'Largest discount a price level gives',
  // Owner to confirm the default.
  help: 'In basis points of the offer’s price (5000 is 50%). A slab above it is refused when saved; slabs saved under a higher limit keep pricing.',
});

export const priceLevelSettings = [
  PRICE_LEVELS_ENABLED,
  PRICE_LEVEL_SPEND_DAYS,
  PRICE_LEVEL_SLABS,
  PRICE_LEVEL_LADDERS,
  PRICE_LEVEL_MAX_DISCOUNT,
] as const;

/** The settings a seller's page shows, as they stand. */
export const priceLevelLimits = (settings: SettingsReader) => ({
  enabled: settings.at(PRICE_LEVELS_ENABLED),
  spendDays: settings.at(PRICE_LEVEL_SPEND_DAYS),
  maxSlabs: settings.at(PRICE_LEVEL_SLABS),
  maxLadders: settings.at(PRICE_LEVEL_LADDERS),
  maxDiscountBps: settings.at(PRICE_LEVEL_MAX_DISCOUNT),
});
