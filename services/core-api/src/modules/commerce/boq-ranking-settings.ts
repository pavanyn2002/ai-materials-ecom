// Whole-BOQ supplier ranking: its settings (docs/design/boq-ranking.md §7; TD-29). Each is
// a shipped default until someone edits it, for the owner to confirm: the weights state how the
// ranking weighs cost, delivery, rating and stock (R6).
import {
  boolean,
  defineSetting,
  int,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import type { RankWeights } from './boq-ranking-rules';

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

const GROUP = 'Trade › BOQ supplier ranking';

export const BOQ_RANKING_ENABLED = limit({
  key: 'commerce.boq_ranking.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  group: GROUP,
  label: 'Rank suppliers for a whole BOQ',
  help: 'On: a buyer ranks every seller for every line of a BOQ and sends the choice to the cart. Off: 409 RANKING_OFF; the BOQ’s cart and RFQs are as before.',
});

const weight = (key: string, label: string, value: number) =>
  limit({
    key: `commerce.boq_ranking.weight_${key}_bps`,
    type: int({ min: 0, max: 10_000 }),
    unit: 'bps',
    default: value,
    public: false,
    group: GROUP,
    label,
    // Owner to confirm the default.
    help: `How much the ${key} part counts in a seller’s score, against the other three weights; they need not add up to anything.`,
  });

export const BOQ_RANKING_WEIGHT_COST = weight('cost', 'Weight of landed cost', 6000);
export const BOQ_RANKING_WEIGHT_DELIVERY = weight(
  'delivery',
  'Weight of delivery by need-by',
  2000,
);
export const BOQ_RANKING_WEIGHT_RATING = weight('rating', 'Weight of the seller’s rating', 1000);
export const BOQ_RANKING_WEIGHT_STOCK = weight('stock', 'Weight of a trusted stock count', 1000);

export const BOQ_RANKING_OFFERS = limit({
  key: 'commerce.boq_ranking.offers_per_line',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  default: 8,
  public: false,
  group: GROUP,
  label: 'Sellers weighed per BOQ line',
  // Owner to confirm the default.
  help: 'The cheapest offers by list price weighed for each line.',
});

export const BOQ_RANKING_FREIGHT_QUOTES = limit({
  key: 'commerce.boq_ranking.freight_quotes',
  type: int({ min: 0, max: 100 }),
  unit: 'count',
  default: 30,
  public: false,
  group: GROUP,
  label: 'Freight quotes per ranking',
  // Owner to confirm the default.
  help: 'Most supplier locations the carrier is asked about for one ranking; the rest are estimated.',
});

export const BOQ_RANKING_MAX_LINES = limit({
  key: 'commerce.boq_ranking.max_lines',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: 500,
  public: false,
  group: GROUP,
  label: 'Most lines in one ranking',
  // Owner to confirm the default.
  help: 'A BOQ with more products than this is refused.',
});

export const BOQ_RANKING_EXCLUDE_LATE = limit({
  key: 'commerce.boq_ranking.exclude_late',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  group: GROUP,
  label: 'Leave out sellers who cannot meet need-by',
  // Owner to confirm the default.
  help: 'Off: a seller promising after a line’s need-by date is ranked, marked late, with no delivery points. On: it is left out as `late`.',
});

export const BOQ_RANKING_PER_HOUR = limit({
  key: 'commerce.boq_ranking.per_hour',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: 60,
  public: false,
  group: GROUP,
  label: 'BOQ rankings per person an hour',
  // Owner to confirm the default.
  help: 'Rankings read and choices sent to the cart, together, per person per hour.',
});

export const boqRankingSettings = [
  BOQ_RANKING_ENABLED,
  BOQ_RANKING_WEIGHT_COST,
  BOQ_RANKING_WEIGHT_DELIVERY,
  BOQ_RANKING_WEIGHT_RATING,
  BOQ_RANKING_WEIGHT_STOCK,
  BOQ_RANKING_OFFERS,
  BOQ_RANKING_FREIGHT_QUOTES,
  BOQ_RANKING_MAX_LINES,
  BOQ_RANKING_EXCLUDE_LATE,
  BOQ_RANKING_PER_HOUR,
] as const;

/** R6: the weights in force. */
export const rankWeights = (settings: SettingsReader): RankWeights => ({
  costBps: settings.at(BOQ_RANKING_WEIGHT_COST),
  deliveryBps: settings.at(BOQ_RANKING_WEIGHT_DELIVERY),
  ratingBps: settings.at(BOQ_RANKING_WEIGHT_RATING),
  stockBps: settings.at(BOQ_RANKING_WEIGHT_STOCK),
});
