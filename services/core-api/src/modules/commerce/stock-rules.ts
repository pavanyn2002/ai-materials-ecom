// Stock freshness, the order of stock writes and reasoned adjustments (docs/design/offers.md §3.1,
// plan TD-08a). Pure, so tested without a database.
//
// Two clocks sit on a tracked offer. `stock_observed_at` (with `stock_source`) is when its on-hand
// count was last known to be right: a count from the seller (Seller Hub, a counted adjustment),
// its file, its API or its Tally. Only a count sets it; a sale, a return or a received or damaged
// adjustment moves the count from there but confirms nothing, so they never make stock look
// fresher (roadmap TD-03/TD-08: an unrelated change must not refresh stock confidence).
// `stock_moved_at` is when on hand last changed by a movement recorded here. A count observed
// before either is older than what the offer already knows and is recorded, never applied, so a
// replayed or late feed cannot write over a newer count or put back units sold since.
import { MAX_STOCK } from './offer-rules';

/** Where an offer's count came from (`commerce_price_items.stock_source`). */
export const STOCK_SOURCES = ['manual', 'file', 'api', 'tally'] as const;
export type StockSource = (typeof STOCK_SOURCES)[number];

/** The movement sources that set a count, and the stock source each records. */
export const COUNT_SOURCES = ['edit', 'sync', 'api', 'tally'] as const;
export type CountSource = (typeof COUNT_SOURCES)[number];
export const STOCK_SOURCE_OF: Record<CountSource, StockSource> = {
  edit: 'manual',
  sync: 'file',
  api: 'api',
  tally: 'tally',
};

/** A seller's connectors whose runs Seller Hub shows (`commerce_stock_syncs`). */
export const CONNECTORS = ['api', 'tally', 'file', 'pos'] as const;
export type Connector = (typeof CONNECTORS)[number];

/** Reasoned adjustments (offers.md §3.1): what came in, what was spoiled, what was counted. */
export const ADJUSTMENT_KINDS = ['received', 'damaged', 'counted'] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];
export const REASON_MIN = 3;
export const REASON_MAX = 500;

/** What the ordering and freshness rules read of an offer. */
export interface StockClock {
  stockTracked: boolean;
  stockOnHand: number;
  stockObservedAt: Date | null;
  stockMovedAt: Date | null;
}

const later = (a: Date | null, b: Date | null): Date | null =>
  a === null ? b : b === null || a >= b ? a : b;

/**
 * When a source saw its count: the time it gives, but never after we received it. A source's
 * clock running ahead cannot make its count outrank one observed after it arrived.
 */
export const observedWhen = (given: Date | undefined, receivedAt: Date): Date =>
  given !== undefined && given < receivedAt ? given : receivedAt;

/** The newest thing the offer knows of its stock: its last count or its last movement. */
export const stockBound = (offer: Pick<StockClock, 'stockObservedAt' | 'stockMovedAt'>) =>
  later(offer.stockObservedAt, offer.stockMovedAt);

/** A count observed before the offer's bound is stale: recorded, not applied. Ties apply. */
export function isStaleCount(offer: StockClock, observedAt: Date): boolean {
  if (!offer.stockTracked) return false;
  const bound = stockBound(offer);
  return bound !== null && observedAt < bound;
}

/**
 * What a count does to an offer (offers.md §3.1):
 * - `none`: no count (the offer is or becomes untracked), or a whole save that repeats the
 *   count it has (Seller Hub's form sends every term; an unchanged count confirms nothing);
 * - `apply`: a new count, or one that starts tracking;
 * - `confirm`: a connector repeating the count the offer has: nothing moves, but the count is
 *   known right as of its observation (`confirms`: the API, the file, Tally);
 * - `stale`: observed before the offer's bound: kept out, recorded as superseded.
 */
export type CountStep = 'none' | 'apply' | 'confirm' | 'stale';

export function countStep(
  offer: StockClock | undefined,
  count: number | null,
  observedAt: Date,
  confirms: boolean,
): CountStep {
  if (count === null) return 'none';
  if (!offer || !offer.stockTracked) return 'apply';
  if (isStaleCount(offer, observedAt)) return 'stale';
  if (offer.stockOnHand !== count) return 'apply';
  return confirms ? 'confirm' : 'none';
}

/** The clock columns a count sets: the observation, its source, and when it reached us. */
export const countClock = (source: CountSource, observedAt: Date, receivedAt: Date) => ({
  stockObservedAt: observedAt,
  stockSource: STOCK_SOURCE_OF[source],
  stockSyncedAt: receivedAt,
});

/** An untracked offer has no count, so no clock either. */
export const NO_CLOCK = {
  stockObservedAt: null,
  stockSource: null,
  stockSyncedAt: null,
  stockMovedAt: null,
} as const;

/**
 * `stock_moved_at` after a movement that changed on hand at `at` (a counter sale's bill time, or
 * now): it only moves forward, and never past the moment it was recorded.
 */
export const movedAt = (offer: Pick<StockClock, 'stockMovedAt'>, at: Date, now: Date): Date =>
  later(offer.stockMovedAt, at < now ? at : now)!;

/** Freshness limits in hours, per stock source (settings `commerce.stock.fresh_hours.*`). */
export type FreshnessLimits = Record<StockSource, number>;

/**
 * The shipped limits (owner to confirm): a connector that sends counts as they change (the API)
 * is stale after a day; a file or Tally export, usually daily, after two; a count by hand after
 * three. Shorter is the safe side: a stale count asks the seller to confirm, it never sells.
 */
export const FRESH_HOURS: FreshnessLimits = { manual: 72, file: 48, api: 24, tally: 48 };
/** The most any limit may be set to: 30 days. */
export const FRESH_HOURS_CEILING = 720;
const HOUR_MS = 3_600_000;

/**
 * How far a buyer may trust an offer's count (TD-08b shows it): `untracked` (always available),
 * `unconfirmed` (no count recorded since TD-08a), `confirmed` (counted within its source's limit),
 * `stale` (counted longer ago). Movements since the count do not change it.
 */
export const STOCK_FRESHNESS = ['untracked', 'unconfirmed', 'confirmed', 'stale'] as const;
export type StockFreshness = (typeof STOCK_FRESHNESS)[number];

/**
 * When an offer's count was taken, as buyers and sellers see it beside its freshness (TD-08b):
 * null while untracked or never counted. Only a count sets it; a sale never does (O12).
 */
export const stockCountedAt = (
  offer: Pick<StockClock, 'stockTracked' | 'stockObservedAt'>,
): Date | null => (offer.stockTracked ? offer.stockObservedAt : null);

export function stockFreshness(
  offer: Pick<StockClock, 'stockTracked' | 'stockObservedAt'> & { stockSource: StockSource | null },
  limits: FreshnessLimits,
  now: Date,
): StockFreshness {
  if (!offer.stockTracked) return 'untracked';
  if (offer.stockObservedAt === null || offer.stockSource === null) return 'unconfirmed';
  const ageMs = now.getTime() - offer.stockObservedAt.getTime();
  return ageMs <= limits[offer.stockSource] * HOUR_MS ? 'confirmed' : 'stale';
}

/** A reasoned adjustment as Seller Hub sends it. */
export interface Adjustment {
  kind: AdjustmentKind;
  /** Units received or damaged (1 or more), or the count (0 or more). */
  quantity: number;
  reason: string;
  /** A count only: when it was taken; now when left out. */
  observedAt?: Date | undefined;
}

export interface AdjustmentProblem {
  code: string;
  status: number;
  message: string;
}

/**
 * Why an adjustment cannot be made, as an error code and message; null when it can. A count that
 * is stale is checked for staleness before the held units (`belowReserved`): it is not applied.
 */
export function adjustmentProblem(
  offer: Pick<StockClock, 'stockTracked' | 'stockOnHand'>,
  input: Adjustment,
): AdjustmentProblem | null {
  const reason = input.reason.trim();
  const least = input.kind === 'counted' ? 0 : 1;
  if (!Number.isInteger(input.quantity) || input.quantity < least || input.quantity > MAX_STOCK) {
    return {
      code: 'ADJUSTMENT_INVALID',
      status: 422,
      message: `The quantity is a whole number from ${least} to ${MAX_STOCK}.`,
    };
  }
  // In characters, as the database's char_length counts them (an emoji is one).
  const length = [...reason].length;
  if (length < REASON_MIN || length > REASON_MAX) {
    return {
      code: 'ADJUSTMENT_INVALID',
      status: 422,
      message: `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`,
    };
  }
  if (input.kind !== 'counted' && input.observedAt !== undefined) {
    return {
      code: 'ADJUSTMENT_INVALID',
      status: 422,
      message: 'Only a count takes the time it was made.',
    };
  }
  if (!offer.stockTracked) {
    return {
      code: 'STOCK_UNTRACKED',
      status: 409,
      message: 'This offer does not track stock; set a count on the offer first.',
    };
  }
  if (onHandAfter(offer.stockOnHand, input) > MAX_STOCK) {
    return {
      code: 'ADJUSTMENT_INVALID',
      status: 422,
      message: `On hand would pass ${MAX_STOCK}.`,
    };
  }
  return null;
}

/** O2: on hand never below what checkouts hold; a count or a loss below it is refused. */
export const belowReserved = (reserved: number, after: number): AdjustmentProblem | null =>
  after < reserved
    ? {
        code: 'STOCK_BELOW_RESERVED',
        status: 409,
        message: `${reserved} units are held by checkouts; on hand cannot go below that.`,
      }
    : null;

/** On hand after an adjustment: plus what came in, less what was spoiled, or the count. */
export function onHandAfter(onHand: number, input: Pick<Adjustment, 'kind' | 'quantity'>): number {
  if (input.kind === 'received') return onHand + input.quantity;
  if (input.kind === 'damaged') return onHand - input.quantity;
  return input.quantity;
}
