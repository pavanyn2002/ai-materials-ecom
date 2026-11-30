// Price watch and the price-variation term: their settings (docs/design/price-watch.md §6; TP-07).
// Each is a shipped default until someone edits it, for the owner to confirm. The variation term
// is a contract term: it ships off in both modes until the owner's lawyer reviews it (V3).
import {
  boolean,
  bps,
  defineSetting,
  int,
  type SettingDefinition,
  type SettingType,
} from '../settings';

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

const GROUP = 'Trade › Price watch';

export const PRICE_WATCH_ENABLED = limit({
  key: 'commerce.price_watch.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  group: GROUP,
  label: 'Price history and price watch',
  help: 'On: a product’s weekly price index from the platform’s own paid orders, watches and their alerts. Off: no index is read and the sweep writes nothing; watches and alerts stay.',
});

export const PRICE_WATCH_MIN_ORDERS = limit({
  key: 'commerce.price_watch.min_orders',
  type: int({ min: 3, max: 100 }),
  unit: 'count',
  default: 3,
  public: false,
  group: GROUP,
  label: 'Orders a week’s price point needs',
  // Owner to confirm the default.
  help: 'Below it the week is withheld, so no point is one sale.',
});

export const PRICE_WATCH_MIN_BUYERS = limit({
  key: 'commerce.price_watch.min_buyers',
  type: int({ min: 2, max: 50 }),
  unit: 'count',
  default: 2,
  public: false,
  group: GROUP,
  label: 'Buyers a week’s price point needs',
  // Owner to confirm the default.
  help: 'Distinct buyers in the week.',
});

export const PRICE_WATCH_MIN_SELLERS = limit({
  key: 'commerce.price_watch.min_sellers',
  type: int({ min: 2, max: 50 }),
  unit: 'count',
  default: 2,
  public: false,
  group: GROUP,
  label: 'Sellers a week’s price point needs',
  // Owner to confirm the default.
  help: 'Distinct sellers in the week, so no seller’s own price is shown alone.',
});

export const PRICE_WATCH_MAX = limit({
  key: 'commerce.price_watch.max_watches',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: 50,
  public: false,
  group: GROUP,
  label: 'Prices one person watches',
  // Owner to confirm the default.
  help: 'Live watches per person.',
});

export const PRICE_WATCH_THRESHOLD = limit({
  key: 'commerce.price_watch.default_threshold_bps',
  type: bps({ min: 100, max: 5000 }),
  unit: 'bps',
  default: 500,
  public: false,
  group: GROUP,
  label: 'A new watch’s threshold',
  // Owner to confirm the default.
  help: 'The move, either way, that alerts (500 is 5%).',
});

export const PRICE_VARIATION_ENABLED = limit({
  key: 'commerce.price_variation.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  group: GROUP,
  label: 'Price-variation terms in contracts',
  help: 'A contract term: off until the owner’s lawyer reviews it. On: a contracted project’s vendor proposes named lines with a band and the customer agrees; the variation beyond the band is shown to both and moves no money.',
});

export const PRICE_VARIATION_BAND = limit({
  key: 'commerce.price_variation.default_band_bps',
  type: bps({ min: 0, max: 2000 }),
  unit: 'bps',
  default: 500,
  public: false,
  group: GROUP,
  label: 'A new term’s band',
  // Owner to confirm the default.
  help: 'The fixed-price zone either side of a line’s base (500 is ±5%).',
});

export const priceWatchSettings = [
  PRICE_WATCH_ENABLED,
  PRICE_WATCH_MIN_ORDERS,
  PRICE_WATCH_MIN_BUYERS,
  PRICE_WATCH_MIN_SELLERS,
  PRICE_WATCH_MAX,
  PRICE_WATCH_THRESHOLD,
  PRICE_VARIATION_ENABLED,
  PRICE_VARIATION_BAND,
] as const;
