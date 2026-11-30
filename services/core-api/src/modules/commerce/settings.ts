// Commerce's settings (docs/design/configuration.md §10 S1): each constant it replaced stays the
// shipped default, so nothing changes until someone edits (C10).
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
  PAYMENT_WINDOW,
  text,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import {
  ACCEPT_WITHIN_MS,
  MAX_CART_CONSIGNMENTS,
  MAX_CART_LINES,
  REFUND_WORKING_DAYS,
  STOCK_HOLD_GRACE_MINUTES,
  STOCK_HOLD_MINUTES,
} from './checkout-rules';
import {
  BOQ_ROWS_CEILING,
  MAX_BOQ_ROWS,
  MAX_LIVE_BOQS,
  PAINT_WASTAGE_BPS,
  TILE_WASTAGE_BPS,
} from './boq-rules';
import {
  BOQ_BATCH_ROWS_DEFAULT,
  BOQ_CORRECTIONS_DEFAULT,
  BOQ_PDF_READS_DEFAULT,
  BOQ_SOURCE_RETENTION_DEFAULT_DAYS,
} from './boq-source-rules';
import { MAX_INSTALLATIONS } from './installation-rules';
import {
  DEFAULT_HOLD_MINUTES,
  DEFAULT_LEAD_DAYS,
  LEAD_DAYS_CEILING,
  MAX_HOLD_MINUTES,
  MAX_LEAD_DAYS,
  MIN_RATED_REVIEWS,
  NEUTRAL_RATING_TENTHS,
} from './offer-rules';
import {
  PRIOR_PRICE_BASES,
  PRIOR_PRICE_WINDOW_CEILING,
  PRIOR_PRICE_WINDOW_DAYS,
} from './prior-price-rules';
import {
  EVERY_WEEKS_CEILING,
  MAX_EVERY_WEEKS,
  MAX_LIVE_REORDERS,
  MAX_REORDER_LINES,
  REORDER_HOUR_IST,
  REORDER_LINES_CEILING,
} from './reorder-rules';
import {
  CLAIM_WINDOW_MS,
  LINE_QUANTITY_CEILING,
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  MAX_PROMISE_DAYS,
  MAX_PROOF_PHOTOS,
  ORDER_LINES_CEILING,
  RELEASE_AFTER_MS,
  SHARED_CART_LINES_CEILING,
} from './rules';
import { BIDS_OPEN_DAYS, MAX_BID_DAYS, MAX_RFQ_LINES } from './rfq-rules';
import {
  ALERT_HOUR_IST,
  BUFFER_DAYS_CEILING,
  SCHEDULE_BUFFERS,
  type ScheduleBuffers,
} from './schedule-rules';
import {
  MAX_LIVE_SAVED_PURCHASES,
  MAX_SAVED_PURCHASE_LINES,
  SAVED_PURCHASE_LINES_CEILING,
  SAVED_PURCHASE_READS_DEFAULT,
} from './saved-purchase-rules';
import {
  APPROVAL_DECISIONS_DEFAULT,
  APPROVAL_EXPIRY_DAYS,
  MAX_OPEN_APPROVALS,
  MAX_POLICY_APPROVERS,
  POLICY_APPROVERS_CEILING,
} from './purchase-approval-rules';
import {
  MAX_PO_REVISIONS,
  PO_CHANGES_DEFAULT,
  PO_NUMBER_DIGITS,
  PO_NUMBER_DIGITS_CEILING,
  PO_NUMBER_FORMAT,
  PO_NUMBER_FORMAT_MAX,
  PO_NUMBER_FORMAT_PATTERN,
  PO_REVISIONS_CEILING,
} from './purchase-order-rules';
import { FRESH_HOURS, FRESH_HOURS_CEILING, type FreshnessLimits } from './stock-rules';
import { fulfilmentSettings } from './fulfilment-settings';
import { receivingSettings } from './receiving-settings';
import { rateAgreementSettings } from './rate-agreement-settings';
import { priceLevelSettings } from './price-level-settings';
import { boqRankingSettings } from './boq-ranking-settings';
import { materialProofSettings } from './material-proof-settings';
import { priceWatchSettings } from './price-watch-settings';
import { budgetSettings } from './budget-settings';
import { returnsSettings } from './returns-settings';
import { vehicleSettingGroups, vehicleSettings } from './vehicle-settings';
import { ownDeliverySettings } from './own-delivery-settings';
import { paymentSettings } from './payment-settings';
import { matchingSettings } from './matching-settings';
import { siteStockSettings } from './site-stock-settings';
import { outsidePurchaseSettings } from './outside-purchase-settings';
import { gstr2bSettings } from './gstr2b-settings';
import { checkoutTransferSettings } from './checkout-transfer-settings';
import { depositSettings } from './deposit-settings';
import { supplierCreditSettings } from './supplier-credit-settings';
import { msmePaymentSettingGroups, msmePaymentSettings } from './msme-payment-settings';
import { transferSettings } from './transfer-settings';
import { restockSettings } from './restock-settings';
import { sharedTransportSettingGroups, sharedTransportSettings } from './shared-transport-settings';
import { transportSettingGroups, transportSettings } from './transport-settings';
import { supplierStatementSettings } from './supplier-statement-settings';
import { assistSettings } from './assist-settings';
import { voiceSettings } from './voice-settings';
import type { SettingsReader } from '../settings';
import {
  MAX_SAMPLES_PER_ORDER,
  SAMPLE_MAX_PRICE_PAISE,
  SAMPLE_PRICE_CEILING_PAISE,
  SAMPLE_REFUND_WINDOW_DAYS,
} from './sample-rules';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'policy' | 'tags'
>;
/** S3: a limit Commerce edits alone, in force once saved (Q4). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    scopes: ['default'],
    ...d,
  });
/** S3: a window an order keeps from its own instant: two people, from a start (C3, C4, Q4). */
const window = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'dated',
    approval: 'two',
    edit: 'commerce:manage',
    scopes: ['default'],
    ...d,
  });

export const SAMPLES_PER_ORDER = defineSetting({
  key: 'commerce.samples.max_per_order',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  default: MAX_SAMPLES_PER_ORDER,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
  group: 'Storefront › Samples',
  label: 'Samples per order',
  help: 'Most samples a customer may have in the sample box and in one checkout.',
});

export const LIVE_REORDERS = defineSetting({
  key: 'commerce.reorders.max_live',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: MAX_LIVE_REORDERS,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
  group: 'Storefront › Reorders',
  label: 'Reorders per customer',
  help: 'Most scheduled reorders a customer may keep, active or paused.',
});

export const REORDER_HOUR = defineSetting({
  key: 'commerce.reorders.offer_hour_ist',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: REORDER_HOUR_IST,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
  group: 'Storefront › Reorders',
  label: 'Reorders offered from',
  help: "The hour (IST) from which the day's reorders are priced and offered.",
});

export const SHARED_CART_DAYS = defineSetting({
  key: 'commerce.shared_carts.link_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  // H1: two weeks.
  default: 14,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
  group: 'Storefront › Shared carts',
  label: 'Shared cart link lasts',
  help: 'How long a new shared cart link works; links already made keep theirs.',
});

export const RELEASE_DAYS = window({
  key: 'commerce.release.after_delivery_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  default: RELEASE_AFTER_MS / DAY_MS,
  public: true,
  policy: 'refunds',
  tags: ['sla'],
  group: 'Orders › Payment to sellers',
  label: 'Seller paid after delivery',
  help: 'Days after delivery before the seller is paid; also the return window. Published in the refunds policy.',
});

export const CLAIM_HOURS = window({
  key: 'commerce.claims.window_hours',
  type: duration('hours', { min: 1, max: 720 }),
  unit: 'hours',
  default: CLAIM_WINDOW_MS / HOUR_MS,
  public: true,
  policy: 'refunds',
  tags: ['sla'],
  group: 'Orders › Claims',
  label: 'Damage reported within',
  help: 'Hours from the customer confirming delivery to report damage, never past the seller’s payment. An order keeps the window it was delivered under. Published in the refunds policy.',
});

export const ACCEPT_HOURS = window({
  key: 'commerce.orders.accept_within_hours',
  type: duration('hours', { min: 1, max: 168 }),
  unit: 'hours',
  default: ACCEPT_WITHIN_MS / HOUR_MS,
  public: true,
  tags: ['sla'],
  group: 'Orders › Sellers',
  label: 'Seller accepts within',
  help: 'Hours after payment for the seller to accept the order, after which it is cancelled and refunded.',
});

export const PROMISE_DAYS = limit({
  key: 'commerce.orders.max_promise_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: MAX_PROMISE_DAYS,
  public: true,
  group: 'Orders › Sellers',
  label: 'Latest delivery promise',
  help: 'How far ahead a seller may promise delivery when accepting an order.',
});

export const PROOF_PHOTOS = limit({
  key: 'commerce.proof.max_photos',
  type: int({ min: 1, max: 30 }),
  unit: 'count',
  default: MAX_PROOF_PHOTOS,
  public: true,
  group: 'Orders › Proof',
  label: 'Photos per proof',
  help: 'Most photos on a proof of delivery, a damage claim or a return.',
});

export const ORDER_LINES = limit({
  key: 'commerce.orders.max_lines',
  // The database's bound (R3-31); the default is the 100 it held before.
  type: int({ min: 1, max: ORDER_LINES_CEILING }),
  unit: 'count',
  default: MAX_ORDER_LINES,
  public: false,
  group: 'Orders › Project orders',
  label: 'Lines per project order',
  help: 'Most items in one materials order placed for a project.',
});

export const LINE_QUANTITY = limit({
  key: 'commerce.line.max_quantity',
  // The database's bound (adaptability.md §7, R3-31); the default is the 100,000 it held before.
  type: int({ min: 1, max: LINE_QUANTITY_CEILING }),
  unit: 'count',
  default: MAX_LINE_QUANTITY,
  public: true,
  group: 'Orders › Lines',
  label: 'Most units on a line',
  help: 'The largest quantity of one item in a cart, order, request for quotes or list.',
});

export const REFUND_DAYS = limit({
  key: 'commerce.refunds.expected_working_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  default: REFUND_WORKING_DAYS,
  public: true,
  group: 'Orders › Refunds',
  label: 'Refund expected within',
  help: 'Working days (Monday to Friday) the customer is told a refund to source takes.',
});

export const CART_LINES = limit({
  key: 'commerce.cart.max_lines',
  // One Logistics quote's items: the most a cart can ever hold.
  type: int({ min: 1, max: MAX_CART_LINES }),
  unit: 'count',
  default: MAX_CART_LINES,
  public: true,
  group: 'Storefront › Cart',
  label: 'Items per cart',
  help: 'Most items a cart and one checkout hold.',
});

export const CART_CONSIGNMENTS = limit({
  key: 'commerce.cart.max_consignments',
  // The database's bound; with installations it keeps a checkout within Payments' 20 shares.
  type: int({ min: 1, max: MAX_CART_CONSIGNMENTS }),
  unit: 'count',
  default: MAX_CART_CONSIGNMENTS,
  public: true,
  group: 'Storefront › Cart',
  label: 'Seller locations per checkout',
  help: 'Most sellers’ locations one checkout ships from (one consignment each).',
});

export const INSTALLATIONS = limit({
  key: 'commerce.installations.max_per_checkout',
  // At most 10, so consignments and installations stay within Payments' 20 shares (Q5).
  type: int({ min: 0, max: 10 }),
  unit: 'count',
  default: MAX_INSTALLATIONS,
  public: true,
  group: 'Storefront › Installation',
  label: 'Installations per checkout',
  help: 'Most items one checkout may add installation to; 0 offers none.',
});

export const SHARED_CARTS_LIVE = limit({
  key: 'commerce.shared_carts.max_live',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  // H1.
  default: 50,
  public: true,
  group: 'Storefront › Shared carts',
  label: 'Live links per person',
  help: 'Most shared cart links one person may hold at once.',
});

export const SHARED_CART_LINES = limit({
  key: 'commerce.shared_carts.max_lines',
  // The database's bound (R3-31); the default is the 100 it held before.
  type: int({ min: 1, max: SHARED_CART_LINES_CEILING }),
  unit: 'count',
  default: 100,
  public: true,
  group: 'Storefront › Shared carts',
  label: 'Lines per shared cart',
  help: 'Most lines one shared cart carries.',
});

export const SHARED_CART_BOUGHT_DAYS = limit({
  key: 'commerce.shared_carts.bought_within_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  // §3.
  default: 7,
  public: false,
  group: 'Storefront › Shared carts',
  label: 'Counted as bought within',
  help: 'A taker’s checkout this many days after taking a shared cart marks it bought.',
});

export const BOQ_ROWS = limit({
  key: 'commerce.boq.max_rows',
  // The database's bound (R3-31); the default is the 200 it held before.
  type: int({ min: 1, max: BOQ_ROWS_CEILING }),
  unit: 'count',
  default: MAX_BOQ_ROWS,
  public: true,
  group: 'Trade › BOQ imports',
  label: 'Rows per BOQ',
  help: 'Most rows one uploaded or templated BOQ holds.',
});

export const BOQ_LIVE = limit({
  key: 'commerce.boq.max_live',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: MAX_LIVE_BOQS,
  public: true,
  group: 'Trade › BOQ imports',
  label: 'BOQs kept per buyer',
  help: 'Most BOQs a buyer keeps at once.',
});

export const BOQ_TILE_WASTAGE = limit({
  key: 'commerce.boq.tile_wastage_bps',
  type: bps({ min: 0, max: 5_000 }),
  unit: 'bps',
  default: TILE_WASTAGE_BPS,
  public: true,
  group: 'Trade › BOQ imports',
  label: 'Wastage on areas',
  help: 'Added to an area (sq ft, sq m) before it becomes boxes of tiles.',
});

export const BOQ_PAINT_WASTAGE = limit({
  key: 'commerce.boq.paint_wastage_bps',
  type: bps({ min: 0, max: 5_000 }),
  unit: 'bps',
  default: PAINT_WASTAGE_BPS,
  public: true,
  group: 'Trade › BOQ imports',
  label: 'Wastage on litres',
  help: 'Added to litres of paint before they become packs.',
});

export const BOQ_BATCH_ROWS = limit({
  key: 'commerce.boq.batch_rows',
  // TD-02 (boq.md §4, B6): a large BOQ arrives in batches of this many rows, each matched on its
  // own, so a dropped connection loses one batch and the upload resumes from the next row.
  type: int({ min: 1, max: BOQ_ROWS_CEILING }),
  unit: 'count',
  default: BOQ_BATCH_ROWS_DEFAULT,
  public: true,
  group: 'Trade › BOQ imports',
  label: 'Rows per upload batch',
  help: 'Most rows one request adds to a BOQ; a larger file is sent in batches.',
});

export const BOQ_CORRECTIONS = limit({
  key: 'commerce.boq.max_corrections',
  // TD-02 (B7): the corrections' history is append-only, so it is bounded per BOQ.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: BOQ_CORRECTIONS_DEFAULT,
  public: false,
  group: 'Trade › BOQ imports',
  label: 'Corrections kept per BOQ',
  help: 'Most corrections a buyer makes to one BOQ’s rows; each is kept with its before and after.',
});

/**
 * TD-02 (boq.md B6): how long the uploaded BOQ file is kept, counted from the upload; read when
 * the BOQ takes the file and kept as its expiry, as Media's retentions are (configuration.md C3),
 * so a change applies to files taken after it. Purpose limitation: it is the buyer's evidence of
 * what was asked for, read only by them. Two people change it, as the other retentions.
 */
export const BOQ_SOURCE_RETENTION = defineSetting({
  key: 'commerce.boq.source_retention_days',
  type: int({ min: 7, max: 2_190 }),
  unit: 'days',
  default: BOQ_SOURCE_RETENTION_DEFAULT_DAYS,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: true,
  group: 'Trade › BOQ imports',
  label: 'Uploaded BOQ files kept',
  help: 'Days an uploaded BOQ file is kept, counted from the upload; files taken before a change keep their date.',
});

export const BOQ_PDF_READS = limit({
  key: 'commerce.boq.pdf_reads_per_hour',
  // TD-02 (boq.md B9): read at each request by `POST /v1/boqs/from-pdf`'s rate limit, per person.
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: BOQ_PDF_READS_DEFAULT,
  public: false,
  group: 'Trade › BOQ imports',
  label: 'PDF reads per person an hour',
  help: 'Most PDFs one person may have the AI read into BOQs in an hour; the day’s reads are the AI purpose’s quota.',
});

// Need-by scheduling (docs/design/need-by.md; plan TD-23). Owner to confirm each default.
const SCHEDULE_GROUP = 'Trade › Need-by schedule';
const bufferHelp = (what: string) =>
  `Working days allowed for ${what} when a row's order-by date is worked back from its need-by date. Shown to the buyer.`;
const BUFFER = { min: 0, max: BUFFER_DAYS_CEILING };

export const SCHEDULE_APPROVAL_DAYS = limit({
  key: 'commerce.schedule.approval_buffer_days',
  type: int(BUFFER),
  unit: 'days',
  default: SCHEDULE_BUFFERS.approvalDays,
  public: false,
  group: SCHEDULE_GROUP,
  label: 'Days for the business to approve and place an order',
  help: bufferHelp('the business to approve and place the order'),
});

export const SCHEDULE_UNLOADING_DAYS = limit({
  key: 'commerce.schedule.unloading_buffer_days',
  type: int(BUFFER),
  unit: 'days',
  default: SCHEDULE_BUFFERS.unloadingDays,
  public: false,
  group: SCHEDULE_GROUP,
  label: 'Days to unload at the site',
  help: bufferHelp('unloading at the site after delivery'),
});

export const SCHEDULE_INSPECTION_DAYS = limit({
  key: 'commerce.schedule.inspection_buffer_days',
  type: int(BUFFER),
  unit: 'days',
  default: SCHEDULE_BUFFERS.inspectionDays,
  public: false,
  group: SCHEDULE_GROUP,
  label: 'Days to inspect what was delivered',
  help: bufferHelp('checking the goods before they are used'),
});

export const SCHEDULE_AT_RISK_DAYS = limit({
  key: 'commerce.schedule.at_risk_working_days',
  type: int(BUFFER),
  unit: 'days',
  default: SCHEDULE_BUFFERS.atRiskDays,
  public: false,
  group: SCHEDULE_GROUP,
  label: 'Warn this many working days before an order-by date',
  // Owner to confirm the default.
  help: 'A row whose order-by date is within this many working days is at risk: it is shown so and the business is alerted.',
});

export const SCHEDULE_ALERT_HOUR = limit({
  key: 'commerce.schedule.alert_hour_ist',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: ALERT_HOUR_IST,
  public: false,
  group: SCHEDULE_GROUP,
  label: 'Schedule alerts raised from',
  // Owner to confirm the default.
  help: "The hour (IST) from which each day's overdue and at-risk rows are judged again and the business alerted once.",
});

/** The buffers in force now. */
export const scheduleBuffers = (settings: SettingsReader): ScheduleBuffers => ({
  approvalDays: settings.at(SCHEDULE_APPROVAL_DAYS),
  unloadingDays: settings.at(SCHEDULE_UNLOADING_DAYS),
  inspectionDays: settings.at(SCHEDULE_INSPECTION_DAYS),
  atRiskDays: settings.at(SCHEDULE_AT_RISK_DAYS),
});

export const LIST_ITEMS = limit({
  key: 'commerce.materials_list.max_items',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  // materials-orders.md Q1.
  default: 200,
  public: false,
  group: 'Orders › Project orders',
  label: 'Open lines on a materials list',
  help: 'Most open lines one project’s materials list holds.',
});

export const OFFER_MAX_LEAD_DAYS = limit({
  key: 'commerce.offers.max_lead_days',
  // The database's bound, which Logistics' quotes take too (R3-31); the default is the 60 before.
  type: int({ min: 0, max: LEAD_DAYS_CEILING }),
  unit: 'days',
  default: MAX_LEAD_DAYS,
  public: true,
  group: 'Sellers › Offers',
  label: 'Longest dispatch lead time',
  help: 'The most days a seller may say an item takes to dispatch.',
});

export const OFFER_DEFAULT_LEAD_DAYS = limit({
  key: 'commerce.offers.default_lead_days',
  type: int({ min: 0, max: LEAD_DAYS_CEILING }),
  unit: 'days',
  default: DEFAULT_LEAD_DAYS,
  public: true,
  group: 'Sellers › Offers',
  label: 'Lead time when none is given',
  help: 'Dispatch days an offer takes when a seller’s file leaves the lead days empty; never more than the longest lead time.',
});

export const STOCK_HOLD_DEFAULT = limit({
  key: 'commerce.stock.hold_default_minutes',
  type: duration('minutes', { min: 1, max: 1_440 }),
  unit: 'minutes',
  default: DEFAULT_HOLD_MINUTES,
  public: false,
  group: 'Sellers › Stock',
  label: 'Stock held by default for',
  help: 'How long a reservation holds stock when its caller names no time (never above the most).',
});

export const STOCK_HOLD_MAX = limit({
  key: 'commerce.stock.hold_max_minutes',
  // Never below a checkout's own hold: the payment window and five minutes.
  type: duration('minutes', { min: STOCK_HOLD_MINUTES, max: 1_440 }),
  unit: 'minutes',
  default: MAX_HOLD_MINUTES,
  public: false,
  group: 'Sellers › Stock',
  label: 'Stock held for at most',
  help: 'The longest one reservation may hold stock.',
});

/**
 * offers.md §3.1 (TD-08a): how long a count from each source reads as confirmed; after it, as
 * stale (TD-08b shows buyers which). Owner to confirm the defaults.
 */
const freshHelp = (from: string) =>
  `Hours a stock count ${from} stays confirmed; after that buyers see it as needing confirmation.`;
const FRESH_BOUNDS = { min: 1, max: FRESH_HOURS_CEILING };

export const STOCK_FRESH_MANUAL = limit({
  key: 'commerce.stock.fresh_hours.manual',
  type: duration('hours', FRESH_BOUNDS),
  unit: 'hours',
  default: FRESH_HOURS.manual,
  public: false,
  group: 'Sellers › Stock',
  label: 'A count by hand stays confirmed for',
  help: freshHelp('the seller made in Seller Hub'),
});

export const STOCK_FRESH_FILE = limit({
  key: 'commerce.stock.fresh_hours.file',
  type: duration('hours', FRESH_BOUNDS),
  unit: 'hours',
  default: FRESH_HOURS.file,
  public: false,
  group: 'Sellers › Stock',
  label: 'A count from a file stays confirmed for',
  help: freshHelp('from the seller’s offer file'),
});

export const STOCK_FRESH_API = limit({
  key: 'commerce.stock.fresh_hours.api',
  type: duration('hours', FRESH_BOUNDS),
  unit: 'hours',
  default: FRESH_HOURS.api,
  public: false,
  group: 'Sellers › Stock',
  label: 'A count from the seller API stays confirmed for',
  help: freshHelp('from the seller’s own system through the API'),
});

export const STOCK_FRESH_TALLY = limit({
  key: 'commerce.stock.fresh_hours.tally',
  type: duration('hours', FRESH_BOUNDS),
  unit: 'hours',
  default: FRESH_HOURS.tally,
  public: false,
  group: 'Sellers › Stock',
  label: 'A count from Tally stays confirmed for',
  help: freshHelp('from a Tally stock summary'),
});

/** The freshness limits in force, per stock source (`stockFreshness`). */
export const stockFreshnessLimits = (settings: SettingsReader): FreshnessLimits => ({
  manual: settings.at(STOCK_FRESH_MANUAL),
  file: settings.at(STOCK_FRESH_FILE),
  api: settings.at(STOCK_FRESH_API),
  tally: settings.at(STOCK_FRESH_TALLY),
});

export const BUY_BOX_MIN_REVIEWS = limit({
  key: 'commerce.buy_box.min_rated_reviews',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: MIN_RATED_REVIEWS,
  public: false,
  group: 'Storefront › Buy box',
  label: 'Reviews before a rating counts',
  help: 'A seller’s rating ranks offers once it has this many reviews.',
});

export const BUY_BOX_NEUTRAL_RATING = limit({
  key: 'commerce.buy_box.neutral_rating_tenths',
  type: int({ min: 10, max: 50 }),
  unit: 'count',
  default: NEUTRAL_RATING_TENTHS,
  public: false,
  group: 'Storefront › Buy box',
  label: 'Rating before enough reviews (tenths of a star)',
  help: 'What a seller with too few reviews is ranked as: 30 is 3.0 stars.',
});

/**
 * consumer-protection-2026.md CP6: what the product page shows as a reference ("was") price, and
 * the window its lowest is taken over. A legal reading, so two people confirm a change.
 */
const priorPrice = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'two',
    edit: 'commerce:manage',
    scopes: ['default'],
    ...d,
  });

export const PRIOR_PRICE_BASIS = priorPrice({
  key: 'commerce.prior_price.basis',
  type: enumOf(PRIOR_PRICE_BASES),
  unit: 'choice',
  default: 'lowest_in_window',
  public: false,
  group: 'Storefront › Prior price',
  label: 'A reference price is',
  help: 'lowest_in_window: the offer’s lowest earlier price within the window below, shown struck only when above today’s, with the MRP shown plainly as the statutory declaration (as shipped); mrp: the declared MRP struck, with the saving against it (as before); none: no reference price, the MRP shown plainly. Lawyer to confirm.',
});

export const PRIOR_PRICE_WINDOW = priorPrice({
  key: 'commerce.prior_price.window_days',
  type: duration('days', { min: 1, max: PRIOR_PRICE_WINDOW_CEILING }),
  unit: 'days',
  default: PRIOR_PRICE_WINDOW_DAYS,
  public: false,
  group: 'Storefront › Prior price',
  label: 'Lowest earlier price taken over',
  help: 'Days before today the lowest earlier price is taken from; an offer younger than this counts from its first price. Lawyer to confirm.',
});

export const ALTERNATIVES_SHOWN = limit({
  key: 'commerce.alternatives.count',
  type: int({ min: 1, max: 24 }),
  unit: 'count',
  // alternatives.md Q1.
  default: 6,
  public: true,
  group: 'Storefront › Alternatives',
  label: 'Alternatives shown',
  help: 'How many in-stock alternatives an unavailable item shows.',
});

export const ALTERNATIVES_BAND = limit({
  key: 'commerce.alternatives.price_band_bps',
  type: bps({ min: 0, max: 5_000 }),
  unit: 'bps',
  // alternatives.md Q1: within a tenth of the item's price.
  default: 1_000,
  public: true,
  group: 'Storefront › Alternatives',
  label: 'Price band',
  help: 'How far above or below the item’s price an alternative may be.',
});

export const SAMPLE_REFUND_DAYS = window({
  key: 'commerce.samples.refund_window_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: SAMPLE_REFUND_WINDOW_DAYS,
  public: true,
  group: 'Storefront › Samples',
  label: 'Fee refunded on an order within',
  help: 'Days after a sample’s delivery in which ordering the product refunds its fee. A sample keeps the window it was delivered under.',
});

export const SAMPLE_EXPIRE_DAYS = limit({
  key: 'commerce.samples.expire_after_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  // samples.md S5.
  default: 30,
  public: false,
  group: 'Storefront › Samples',
  label: 'Unconverted fees closed after',
  help: 'Days after its window closes that a sample fee no order converted is closed; a product order paid on the window’s last day still has time to be delivered.',
});

export const SAMPLE_MAX_PRICE = limit({
  key: 'commerce.samples.max_price_paise',
  // The database's bound, ₹50,000 (R3-31); the default is the ₹5,000 it held before.
  type: paise({ min: 1, max: Number(SAMPLE_PRICE_CEILING_PAISE) }),
  unit: 'paise',
  default: Number(SAMPLE_MAX_PRICE_PAISE),
  public: true,
  group: 'Storefront › Samples',
  label: 'Highest sample price',
  help: 'The most a seller may charge for a sample, before GST.',
});

export const PRICE_LIST_ITEMS = limit({
  key: 'commerce.price_lists.max_items',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: 500,
  public: false,
  group: 'Sellers › Price lists',
  label: 'Items per price list upload',
  help: 'Most items Ops send in one price list.',
});

export const EXCEPTION_ACCEPTANCE_HOURS = limit({
  key: 'ops.exceptions.acceptance_warning_hours',
  type: duration('hours', { min: 1, max: 48 }),
  unit: 'hours',
  // ops exceptions Q4.
  default: 4,
  public: false,
  group: 'Orders › Exceptions',
  label: 'Flag an unaccepted order within',
  help: 'Hours before a seller’s acceptance deadline that Ops see the order on the board.',
});

export const EXCEPTION_RETURNED_DAYS = limit({
  key: 'ops.exceptions.returned_shown_days',
  type: duration('days', { min: 1, max: 60 }),
  unit: 'days',
  default: 14,
  public: false,
  group: 'Orders › Exceptions',
  label: 'Returned orders shown for',
  help: 'How long an order the carrier returned stays on the board.',
});

export const EXCEPTION_RETURN_STUCK_DAYS = limit({
  key: 'ops.exceptions.return_stuck_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  default: 7,
  public: false,
  group: 'Orders › Exceptions',
  label: 'A return is stuck after',
  help: 'Days after pickup that a return not yet received is flagged.',
});

export const REORDER_LINES = limit({
  key: 'commerce.reorders.max_lines',
  // The database's bound (R3-31); the default is the 50 it held before.
  type: int({ min: 1, max: REORDER_LINES_CEILING }),
  unit: 'count',
  default: MAX_REORDER_LINES,
  public: true,
  group: 'Storefront › Reorders',
  label: 'Items per reorder',
  help: 'Most items one scheduled reorder holds.',
});

export const REORDER_EVERY_WEEKS = limit({
  key: 'commerce.reorders.max_every_weeks',
  // The database's bound (R3-31); the default is the 12 it held before.
  type: int({ min: 1, max: EVERY_WEEKS_CEILING }),
  unit: 'count',
  default: MAX_EVERY_WEEKS,
  public: true,
  group: 'Storefront › Reorders',
  label: 'Longest repeat, in weeks',
  help: 'A weekly reorder repeats every 1 to this many weeks.',
});

export const RFQ_LINES = limit({
  key: 'commerce.rfqs.max_lines',
  type: int({ min: 1, max: MAX_RFQ_LINES }),
  unit: 'count',
  default: MAX_RFQ_LINES,
  public: true,
  group: 'Trade › Requests for quotes',
  label: 'Items per request',
  help: 'Most items in one request for quotes.',
});

export const RFQ_BIDS_OPEN_DAYS = limit({
  key: 'commerce.rfqs.bids_open_days',
  type: duration('days', { min: 1, max: 60 }),
  unit: 'days',
  default: BIDS_OPEN_DAYS,
  public: true,
  group: 'Trade › Requests for quotes',
  label: 'Bids taken for',
  help: 'Days a new request takes bids, or until its wanted-by date if sooner.',
});

export const RFQ_BID_DAYS = limit({
  key: 'commerce.rfqs.max_bid_days',
  type: duration('days', { min: 1, max: 180 }),
  unit: 'days',
  default: MAX_BID_DAYS,
  public: true,
  group: 'Trade › Requests for quotes',
  label: 'A bid stands for at most',
  help: 'The longest a seller may keep a bid open.',
});

export const SAVED_PURCHASES_LIVE = limit({
  key: 'commerce.purchases.max_live',
  // TD-04 (purchasing.md P7): checked under the business's lock when one is saved.
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: MAX_LIVE_SAVED_PURCHASES,
  public: false,
  group: 'Trade › Saved purchases',
  label: 'Saved purchases kept per business',
  help: 'Most saved purchases a business keeps open at once (saved, handed on or returned); taken and withdrawn ones do not count.',
});

export const SAVED_PURCHASE_LINES = limit({
  key: 'commerce.purchases.max_lines',
  // The database's bound on a revision's lines; the default is a cart's.
  type: int({ min: 1, max: SAVED_PURCHASE_LINES_CEILING }),
  unit: 'count',
  default: MAX_SAVED_PURCHASE_LINES,
  public: false,
  group: 'Trade › Saved purchases',
  label: 'Lines per saved purchase',
  help: 'Most lines one saved purchase holds, from a cart or an earlier order.',
});

export const SAVED_PURCHASE_READS = limit({
  key: 'commerce.purchases.reads_per_hour',
  // TD-04 (purchasing.md P8): read at each request by the saved purchases' rate limit, per person.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: SAVED_PURCHASE_READS_DEFAULT,
  public: false,
  group: 'Trade › Saved purchases',
  label: 'Saved purchase reads per person an hour',
  help: 'Most times one person may open, save, save again or take saved purchases in an hour; each prices every line at the site.',
});

export const APPROVAL_EXPIRY = limit({
  key: 'commerce.approvals.expiry_days',
  // TD-05 (purchasing.md P11): read when a request is made; it keeps the instant it was given.
  type: int({ min: 1, max: 90 }),
  unit: 'days',
  default: APPROVAL_EXPIRY_DAYS,
  public: false,
  group: 'Trade › Purchase approvals',
  label: 'Days a request for approval stands',
  help: 'Days after it is asked that a request to approve a business’s purchase, and the approval given, stops standing; it holds no stock meanwhile.',
});

export const APPROVALS_OPEN = limit({
  key: 'commerce.approvals.max_open',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: MAX_OPEN_APPROVALS,
  public: false,
  group: 'Trade › Purchase approvals',
  label: 'Requests waiting per business',
  help: 'Most requests for approval a business has waiting for a decision at once.',
});

export const POLICY_APPROVERS = limit({
  key: 'commerce.approvals.max_approvers',
  // The route's bound; the default is what a small firm needs.
  type: int({ min: 1, max: POLICY_APPROVERS_CEILING }),
  unit: 'count',
  default: MAX_POLICY_APPROVERS,
  public: false,
  group: 'Trade › Purchase approvals',
  label: 'Approvers a policy names',
  help: 'Most members, besides its owners, a business’s approval policy names as approvers.',
});

export const APPROVAL_DECISIONS = limit({
  key: 'commerce.approvals.decisions_per_hour',
  // Read at each request by the approvals' rate limit, per person.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: APPROVAL_DECISIONS_DEFAULT,
  public: false,
  group: 'Trade › Purchase approvals',
  label: 'Approval requests and decisions per person an hour',
  help: 'Most times one person may ask for approval, decide or withdraw a request, or save the policy in an hour.',
});

export const PURCHASE_ORDERS_ENABLED = limit({
  key: 'commerce.purchase_orders.enabled',
  // TD-06 (purchasing.md P14): read when a business's checkout is placed.
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  group: 'Trade › Purchase orders',
  label: 'Purchase orders for business purchases',
  help: 'On: each seller order of a purchase for a business gets the buyer’s numbered purchase order, with its revisions and the supplier’s acknowledgment. Off: orders placed from then on get none, as before; those already issued stay.',
});

export const PURCHASE_ORDER_FORMAT = limit({
  key: 'commerce.purchase_orders.number_format',
  // Read when an order is paid; a number already given never changes.
  type: text(PO_NUMBER_FORMAT_MAX, PO_NUMBER_FORMAT_PATTERN),
  unit: 'text',
  default: PO_NUMBER_FORMAT,
  public: false,
  group: 'Trade › Purchase orders',
  label: 'Purchase order number format',
  help: 'How a business’s purchase orders are numbered: capitals, digits, / and -, with {seq} for the running number and, to start again each financial year, {fy} for the year (2627). PO/{fy}/{seq} gives PO/2627/00001. Each business has its own series.',
});

export const PURCHASE_ORDER_DIGITS = limit({
  key: 'commerce.purchase_orders.number_digits',
  type: int({ min: 1, max: PO_NUMBER_DIGITS_CEILING }),
  unit: 'count',
  default: PO_NUMBER_DIGITS,
  public: false,
  group: 'Trade › Purchase orders',
  label: 'Digits in a purchase order’s running number',
  help: 'The running number is padded with zeros to this many digits; a longer number is written in full.',
});

export const PURCHASE_ORDER_REVISIONS = limit({
  key: 'commerce.purchase_orders.max_revisions',
  // Checked under the purchase order's lock when it is amended; a cancellation is never refused.
  type: int({ min: 2, max: PO_REVISIONS_CEILING }),
  unit: 'count',
  default: MAX_PO_REVISIONS,
  public: false,
  group: 'Trade › Purchase orders',
  label: 'Revisions per purchase order',
  help: 'Most revisions one purchase order has by amendment; its cancellation is always written.',
});

export const PURCHASE_ORDER_CHANGES = limit({
  key: 'commerce.purchase_orders.changes_per_hour',
  // Read at each request by the purchase orders' rate limit, per person.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: PO_CHANGES_DEFAULT,
  public: false,
  group: 'Trade › Purchase orders',
  label: 'Purchase order changes per person an hour',
  help: 'Most times one person may amend, cancel or acknowledge purchase orders in an hour.',
});

/** Q4: a checkout's stock hold, the time to pay and its grace, fits within the longest hold. */
export const commerceSettingGroups = [
  defineGroup({
    keys: [PAYMENT_WINDOW, STOCK_HOLD_MAX],
    check: (values) =>
      (values[PAYMENT_WINDOW.key] as number) + STOCK_HOLD_GRACE_MINUTES >
      (values[STOCK_HOLD_MAX.key] as number)
        ? [
            `the time to pay and ${STOCK_HOLD_GRACE_MINUTES} minutes' grace must fit within the longest stock hold`,
          ]
        : [],
  }),
  // TD-19 (handover.md P1): the counter opens before it closes.
  ...vehicleSettingGroups,
  // TD-24 (shared-transport.md S7): the first pickup window opens before the last ends.
  ...sharedTransportSettingGroups,
  ...transportSettingGroups,
  // FG-03 (msme-payments.md MP1): no more days without a written agreement than with one.
  ...msmePaymentSettingGroups,
];

export const commerceSettings = [
  SAMPLES_PER_ORDER,
  LIVE_REORDERS,
  REORDER_HOUR,
  SHARED_CART_DAYS,
  RELEASE_DAYS,
  CLAIM_HOURS,
  ACCEPT_HOURS,
  PROMISE_DAYS,
  PROOF_PHOTOS,
  ORDER_LINES,
  LINE_QUANTITY,
  REFUND_DAYS,
  CART_LINES,
  CART_CONSIGNMENTS,
  INSTALLATIONS,
  SHARED_CARTS_LIVE,
  SHARED_CART_LINES,
  SHARED_CART_BOUGHT_DAYS,
  BOQ_ROWS,
  BOQ_LIVE,
  BOQ_TILE_WASTAGE,
  BOQ_PAINT_WASTAGE,
  BOQ_BATCH_ROWS,
  BOQ_CORRECTIONS,
  BOQ_SOURCE_RETENTION,
  BOQ_PDF_READS,
  LIST_ITEMS,
  OFFER_MAX_LEAD_DAYS,
  OFFER_DEFAULT_LEAD_DAYS,
  STOCK_HOLD_DEFAULT,
  STOCK_HOLD_MAX,
  STOCK_FRESH_MANUAL,
  STOCK_FRESH_FILE,
  STOCK_FRESH_API,
  STOCK_FRESH_TALLY,
  BUY_BOX_MIN_REVIEWS,
  BUY_BOX_NEUTRAL_RATING,
  PRIOR_PRICE_BASIS,
  PRIOR_PRICE_WINDOW,
  ALTERNATIVES_SHOWN,
  ALTERNATIVES_BAND,
  SAMPLE_REFUND_DAYS,
  SAMPLE_EXPIRE_DAYS,
  SAMPLE_MAX_PRICE,
  PRICE_LIST_ITEMS,
  EXCEPTION_ACCEPTANCE_HOURS,
  EXCEPTION_RETURNED_DAYS,
  EXCEPTION_RETURN_STUCK_DAYS,
  REORDER_LINES,
  REORDER_EVERY_WEEKS,
  RFQ_LINES,
  RFQ_BIDS_OPEN_DAYS,
  RFQ_BID_DAYS,
  SCHEDULE_APPROVAL_DAYS,
  SCHEDULE_UNLOADING_DAYS,
  SCHEDULE_INSPECTION_DAYS,
  SCHEDULE_AT_RISK_DAYS,
  SCHEDULE_ALERT_HOUR,
  SAVED_PURCHASES_LIVE,
  SAVED_PURCHASE_LINES,
  SAVED_PURCHASE_READS,
  APPROVAL_EXPIRY,
  APPROVALS_OPEN,
  POLICY_APPROVERS,
  APPROVAL_DECISIONS,
  PURCHASE_ORDERS_ENABLED,
  PURCHASE_ORDER_FORMAT,
  PURCHASE_ORDER_DIGITS,
  PURCHASE_ORDER_REVISIONS,
  PURCHASE_ORDER_CHANGES,
  // TD-09 (supplier-fulfilment.md §5): site facts, unloading, extras, the exception workspace.
  ...fulfilmentSettings,
  // TD-10 (goods-receiving.md §5): parts, receiving profiles, money held, specification approvals.
  ...receivingSettings,
  // TD-27 (rate-agreements.md §5): a business's own suppliers, agreements and call-offs.
  ...rateAgreementSettings,
  // TD-14 (purchasing.md §10.4): budgets' enforcement, limits and rate.
  ...budgetSettings,
  // TD-11 (returns.md §5): returns in parts, credits, the supplier's answer, refund retries.
  ...returnsSettings,
  // TD-19 (handover.md §6): vehicle suitability, store pickup and proof of handover.
  ...vehicleSettings,
  // FG-14 (own-delivery.md §7): the buyer's delivery code and the challan's number prefix.
  ...ownDeliverySettings,
  // TD-12 (payment-visibility.md §5): the payment check, what the buyer and supplier see.
  ...paymentSettings,
  // TD-26 (site-inventory.md §5): a business's site stock, its keepers and corrections.
  ...siteStockSettings,
  // FG-23 (off-platform-purchases.md §7): outside suppliers, their orders and payments.
  ...outsidePurchaseSettings,
  // FG-29 (gstr2b-reconciliation.md §7): a business's GSTR-2B against its purchase invoices.
  ...gstr2bSettings,
  // TD-13 (material-bank-transfer.md §5): a material checkout paid by bank transfer.
  ...checkoutTransferSettings,
  // TD-16 (partial-payments.md §5): a deposit at checkout and the balance later.
  ...depositSettings,
  // TD-15 (invoice-matching.md §5): tolerances, what blocks, who overrides, the feature's switch.
  ...matchingSettings,
  // TD-21 (branch-transfers.md §5): stock moved between a supplier's own pickup addresses.
  ...transferSettings,
  // TD-24 (shared-transport.md §5): shared transport's pilot, its limits and its rule.
  ...sharedTransportSettings,
  // TD-30 (buyer-transport.md §5): buyers choose how goods come, the courier's parcel limits.
  ...transportSettings,
  // TD-28 (price-levels.md §7): sellers' price levels, their window and limits.
  ...priceLevelSettings,
  // TD-29 (boq-ranking.md §7): whole-BOQ supplier ranking, its weights and limits.
  ...boqRankingSettings,
  // TP-06 (material-proof.md §7): test certificates, checks, the category gate and limits.
  ...materialProofSettings,
  // TP-07 (price-watch.md §6): the price index, watches and the price-variation term.
  ...priceWatchSettings,
  // TD-18 (supplier-statements.md §5): statements, performance and distribution.
  ...supplierStatementSettings,
  // TD-22 (restock-suggestions.md §5): restock suggestions and draft purchases, per supplier.
  ...restockSettings,
  // TD-20 (grounded-assistance.md §6): substitutions and AI notes, each with its own switch.
  ...assistSettings,
  // TD-17 (supplier-credit.md §5): supplier-funded buyer credit, per supplier.
  ...supplierCreditSettings,
  // FG-03 (msme-payments.md §7): the MSMED Act's days to pay a Udyam supplier; CA to confirm.
  ...msmePaymentSettings,
  // TD-25 (voice-support.md §6): voice order drafts and support answers, off until evaluated.
  ...voiceSettings,
] as const;
