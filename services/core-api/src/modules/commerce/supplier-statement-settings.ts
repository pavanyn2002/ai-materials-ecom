// Supplier statements', performance's and distribution's settings (docs/design/
// supplier-statements.md §5; plan TD-18): each feature's switch, the posting sweep's pace, the
// statement's limits, the performance window and the least history a rate needs, whether a buying
// business sees a supplier's figures over its own orders, how many corrections a supplier may
// have open, and when stock counts as slow. Per supplier or per buying business with the scope
// `party:<org id>` where it says so; each is a shipped default until someone edits it, and each
// is for the owner to confirm.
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

const STATEMENTS = 'Suppliers › Statements';
const PERFORMANCE = 'Suppliers › Performance';
const DISTRIBUTION = 'Suppliers › Distribution';

export const STATEMENTS_ENABLED = limit({
  key: 'commerce.statements.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: STATEMENTS,
  label: 'Suppliers read their account statement',
  // Owner to confirm the default.
  help: `On: a supplier’s owners read what is kept for its orders, period by period. Off for a supplier: 409 STATEMENTS_OFF; its account is still kept. Per supplier with the scope party:<org id>.`,
});

export const POST_BATCH = limit({
  key: 'commerce.statements.post_batch',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: 50,
  public: false,
  scopes: ['default'],
  group: STATEMENTS,
  label: 'Orders posted to suppliers’ accounts in one pass',
  // Owner to confirm the default.
  help: `Each is read from Payments.`,
});

export const REPOST_MINUTES = limit({
  key: 'commerce.statements.repost_minutes',
  type: int({ min: 5, max: 1440 }),
  unit: 'minutes',
  default: 30,
  public: false,
  scopes: ['default'],
  group: STATEMENTS,
  label: 'Minutes before an open order’s money is read from Payments again',
  // Owner to confirm the default.
  help: `An order is posted until its money is refunded or paid out whole.`,
});

export const LINES_MAX = limit({
  key: 'commerce.statements.lines_max',
  type: int({ min: 100, max: 10000 }),
  unit: 'count',
  default: 2000,
  public: false,
  scopes: ['default'],
  group: STATEMENTS,
  label: 'Entries listed on one statement',
  // Owner to confirm the default.
  help: `The totals always cover every entry; a longer period says how many are not listed.`,
});

export const RANGE_DAYS_MAX = limit({
  key: 'commerce.statements.range_days_max',
  type: int({ min: 31, max: 366 }),
  unit: 'days',
  default: 92,
  public: false,
  scopes: ['default'],
  group: STATEMENTS,
  label: 'Longest period of days one statement may cover',
  // Owner to confirm the default.
  help: `A month is always allowed.`,
});

export const PERFORMANCE_ENABLED = limit({
  key: 'commerce.performance.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: PERFORMANCE,
  label: 'Suppliers’ performance is worked out from their orders’ records',
  // Owner to confirm the default.
  help: `On: eight figures, each with its counts and orders. Off for a supplier: 409 PERFORMANCE_OFF, and no buyer sees its figures. Per supplier with the scope party:<org id>.`,
});

export const WINDOW_DAYS = limit({
  key: 'commerce.performance.window_days',
  type: int({ min: 7, max: 365 }),
  unit: 'days',
  default: 90,
  public: false,
  scopes: ['default', 'party'],
  group: PERFORMANCE,
  label: 'Days of orders the figures cover',
  // Owner to confirm the default.
  help: `Orders paid in these IST days, ending today. Per supplier.`,
});

export const MIN_SAMPLE = limit({
  key: 'commerce.performance.min_sample',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: 5,
  public: false,
  scopes: ['default'],
  group: PERFORMANCE,
  label: 'Fewest orders a figure needs before it shows a rate',
  // Owner to confirm the default.
  help: `Below it: “not enough history”, with the counts.`,
});

export const BUYER_SEES_OWN = limit({
  key: 'commerce.performance.buyer_sees_own',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: PERFORMANCE,
  label: 'A buying business sees a supplier’s figures over its own orders',
  // Owner to confirm the default.
  help: `Only its own orders with that supplier, never another buyer’s; no figure is public. Per buying business with the scope party:<org id>.`,
});

export const CORRECTIONS_OPEN_MAX = limit({
  key: 'commerce.performance.corrections_open_max',
  type: int({ min: 0, max: 500 }),
  unit: 'count',
  default: 20,
  public: false,
  scopes: ['default', 'party'],
  group: PERFORMANCE,
  label: 'Corrections a supplier may have waiting for Ops',
  // Owner to confirm the default.
  help: `A supplier asks for one order to be left out of one figure, with its reason. 0: none may be asked. Per supplier.`,
});

export const DISTRIBUTION_ENABLED = limit({
  key: 'commerce.distribution.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: DISTRIBUTION,
  label: 'Suppliers read their sales by branch, repeat buyers, discounts and slow stock',
  // Owner to confirm the default.
  help: `Off for a supplier: 409 DISTRIBUTION_OFF. Per supplier with the scope party:<org id>.`,
});

export const SLOW_STOCK_DAYS = limit({
  key: 'commerce.distribution.slow_stock_days',
  type: int({ min: 7, max: 365 }),
  unit: 'days',
  default: 60,
  public: false,
  scopes: ['default', 'party'],
  group: DISTRIBUTION,
  label: 'Days without a sale after which stock on hand counts as slow',
  // Owner to confirm the default.
  help: `An offer with stock counted and no unit sold in these days. Per supplier.`,
});

export const supplierStatementSettings = [
  STATEMENTS_ENABLED,
  POST_BATCH,
  REPOST_MINUTES,
  LINES_MAX,
  RANGE_DAYS_MAX,
  PERFORMANCE_ENABLED,
  WINDOW_DAYS,
  MIN_SAMPLE,
  BUYER_SEES_OWN,
  CORRECTIONS_OPEN_MAX,
  DISTRIBUTION_ENABLED,
  SLOW_STOCK_DAYS,
];
