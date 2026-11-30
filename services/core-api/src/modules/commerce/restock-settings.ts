// Restock suggestions' settings (docs/design/restock-suggestions.md §5; plan TD-22): the
// feature's switch per supplier (`party:<seller org id>`), off until a supplier asks for it
// (owner, 2026-11-11), and every number the formula uses, each per supplier. Each is a shipped
// default until someone edits it; each is for the owner to confirm.
import { boolean, defineSetting, int, type SettingDefinition, type SettingType } from '../settings';
import {
  COVER_DAYS,
  COVER_DAYS_CEILING,
  LEAD_TIME_DAYS,
  LEAD_TIME_DAYS_CEILING,
  MIN_HISTORY_DAYS,
  MIN_HISTORY_DAYS_CEILING,
  MIN_SALE_DAYS,
  MIN_SALE_DAYS_CEILING,
  ONE_OFF_SHARE_PCT,
  ONE_OFF_SHARE_PCT_FLOOR,
  OPEN_DRAFTS_MAX,
  OPEN_DRAFTS_MAX_CEILING,
  PLACED_COUNTS_DAYS,
  PLACED_COUNTS_DAYS_CEILING,
  RESTOCK_WRITES,
  SAFETY_DAYS,
  SAFETY_DAYS_CEILING,
  WINDOW_DAYS,
  WINDOW_DAYS_CEILING,
  WINDOW_DAYS_FLOOR,
} from './restock-rules';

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

const GROUP = 'Offers › Restock suggestions';
const PER_SUPPLIER = ['default', 'party'] as const;

export const RESTOCK_ENABLED = limit({
  key: 'commerce.restock.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Suppliers see restock suggestions and keep draft purchases',
  // Owner to confirm the default.
  help: 'On: Seller Hub works out how many units of each tracked product to order from the supplier’s own sales, stock and what is coming, with the figures, and the supplier keeps draft purchases it places itself. Nothing is ever ordered for it. Off: nothing is suggested and no draft is started; drafts already there can be finished. Switch it on per supplier, scope party:<seller org id>.',
});

export const RESTOCK_WINDOW_DAYS = limit({
  key: 'commerce.restock.window_days',
  type: int({ min: WINDOW_DAYS_FLOOR, max: WINDOW_DAYS_CEILING }),
  unit: 'days',
  default: WINDOW_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Sales window',
  // Owner to confirm the default.
  help: 'The days of sales the rate is worked out over. Per supplier.',
});

export const RESTOCK_LEAD_TIME_DAYS = limit({
  key: 'commerce.restock.lead_time_days',
  type: int({ min: 0, max: LEAD_TIME_DAYS_CEILING }),
  unit: 'days',
  default: LEAD_TIME_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Lead time',
  // Owner to confirm the default.
  help: 'Days from ordering to the goods being on the shelf. Per supplier.',
});

export const RESTOCK_SAFETY_DAYS = limit({
  key: 'commerce.restock.safety_days',
  type: int({ min: 0, max: SAFETY_DAYS_CEILING }),
  unit: 'days',
  default: SAFETY_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Safety stock, as days of sales',
  // Owner to confirm the default.
  help: 'Units kept beyond what sells during the lead time: this many days of sales. 0: none. Per supplier.',
});

export const RESTOCK_COVER_DAYS = limit({
  key: 'commerce.restock.cover_days',
  type: int({ min: 1, max: COVER_DAYS_CEILING }),
  unit: 'days',
  default: COVER_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Days of sales one order covers',
  // Owner to confirm the default.
  help: 'After it arrives; a longer cover means larger, rarer orders. Per supplier.',
});

export const RESTOCK_MIN_HISTORY_DAYS = limit({
  key: 'commerce.restock.min_history_days',
  type: int({ min: 0, max: MIN_HISTORY_DAYS_CEILING }),
  unit: 'days',
  default: MIN_HISTORY_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Least history before anything is suggested',
  // Owner to confirm the default.
  help: 'Days since a product’s stock was first tracked. Per supplier.',
});

export const RESTOCK_MIN_SALE_DAYS = limit({
  key: 'commerce.restock.min_sale_days',
  type: int({ min: 1, max: MIN_SALE_DAYS_CEILING }),
  unit: 'days',
  default: MIN_SALE_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Fewest days with a sale',
  // Owner to confirm the default.
  help: 'A product sold on fewer different days in the window has too little to go on. Per supplier.',
});

export const RESTOCK_ONE_OFF_SHARE_PCT = limit({
  key: 'commerce.restock.one_off_share_pct',
  type: int({ min: ONE_OFF_SHARE_PCT_FLOOR, max: 100 }),
  unit: 'count',
  default: ONE_OFF_SHARE_PCT,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'A one-off day: its share of the window’s sales, in percent',
  // Owner to confirm the default.
  help: 'A single day with more than this share of the window’s sales (a project’s bulk order) is left out of the rate and named. 100: never. Per supplier.',
});

export const RESTOCK_PLACED_COUNTS_DAYS = limit({
  key: 'commerce.restock.placed_counts_days',
  type: int({ min: 1, max: PLACED_COUNTS_DAYS_CEILING }),
  unit: 'days',
  default: PLACED_COUNTS_DAYS,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Days a placed draft counts as coming',
  // Owner to confirm the default.
  help: 'A draft marked placed counts as units on the way until it is closed, or for this long. Per supplier.',
});

export const RESTOCK_OPEN_DRAFTS_MAX = limit({
  key: 'commerce.restock.open_drafts_max',
  type: int({ min: 1, max: OPEN_DRAFTS_MAX_CEILING }),
  unit: 'count',
  default: OPEN_DRAFTS_MAX,
  public: false,
  scopes: [...PER_SUPPLIER],
  group: GROUP,
  label: 'Drafts a supplier may have open',
  // Owner to confirm the default.
  help: 'Drafts not yet closed or discarded, placed ones included; another is refused until one is finished. Per supplier.',
});

export const RESTOCK_WRITES_PER_HOUR = limit({
  key: 'commerce.restock.writes_per_hour',
  type: int({ min: 5, max: 10_000 }),
  unit: 'count',
  default: RESTOCK_WRITES,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Draft purchase changes a person may make an hour',
  // Owner to confirm the default.
  help: 'Drafts started, edited, placed, closed and discarded by one person.',
});

export const restockSettings = [
  RESTOCK_ENABLED,
  RESTOCK_WINDOW_DAYS,
  RESTOCK_LEAD_TIME_DAYS,
  RESTOCK_SAFETY_DAYS,
  RESTOCK_COVER_DAYS,
  RESTOCK_MIN_HISTORY_DAYS,
  RESTOCK_MIN_SALE_DAYS,
  RESTOCK_ONE_OFF_SHARE_PCT,
  RESTOCK_PLACED_COUNTS_DAYS,
  RESTOCK_OPEN_DRAFTS_MAX,
  RESTOCK_WRITES_PER_HOUR,
] as const;
