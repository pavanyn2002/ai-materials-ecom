// Samples (docs/design/samples.md, D22): a seller's sample offer per variant (its own price and
// stock), a sample box of at most five per order delivered free, never returnable, and the sample
// fee refunded to source (D12) once the same customer's order of that product is delivered, when
// it was paid within 90 days of the sample's delivery. Pure, so tested without a database.
import { sameCity } from '@platform/contracts/cities';
import { AppError, stateMachine } from '@platform/kernel';
import { addWorkingDays } from '../logistics';
import type { PriceUnit } from './rules';

/**
 * D22: a sample box holds at most five samples, in the cart and in one checkout (S2): the shipped
 * default of the `commerce.samples.max_per_order` setting.
 */
export const MAX_SAMPLES_PER_ORDER = 5;
/** D22: the product must be ordered within this many days of the sample's delivery (S5). */
export const SAMPLE_REFUND_WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;
export const SAMPLE_REFUND_WINDOW_MS = SAMPLE_REFUND_WINDOW_DAYS * DAY_MS;
/** The launch city, where a seller that can delivers samples the next working day (S4). */
export const SAMPLE_NEXT_DAY_CITY = 'Bengaluru';
/** A sample's price, excluding GST: a paisa to ₹5,000 (Q4). */
export const SAMPLE_MAX_PRICE_PAISE = 500_000n;
/**
 * The database's bound on a sample's price, ₹50,000 (adaptability.md §7, R3-31):
 * `commerce.samples.max_price_paise` moves within it (its default is the ₹5,000 above).
 */
export const SAMPLE_PRICE_CEILING_PAISE = 5_000_000n;
export const SAMPLE_MAX_STOCK = 100_000;
/** A sample is one piece, whatever the offer sells in. */
export const SAMPLE_UNIT: PriceUnit = 'PCS';
/** A refund Payments refused is asked again this many times, then waits for Ops. */
export const MAX_SAMPLE_REFUND_ATTEMPTS = 5;

export const SAMPLE_OFFER_STATUSES = ['active', 'paused'] as const;
export type SampleOfferStatus = (typeof SAMPLE_OFFER_STATUSES)[number];

/**
 * S5, S6: a delivered sample line's fee. `waiting` for the product's order; `due` once that
 * order is delivered; `requested` at Payments; `refunded` when it reached the source. `expired`
 * when 90 days passed with no order. `not_qualifying` when the product's order left no room
 * under its cap (S8) or the customer belongs to the sample's seller (S9); `not_refundable` when
 * nothing the customer paid for the sample order is left to refund (a claim or a cancellation
 * gave it back first, S7).
 */
export const SAMPLE_REFUND_STATUSES = [
  'waiting',
  'due',
  'requested',
  'refunded',
  'expired',
  'not_qualifying',
  'not_refundable',
] as const;
export type SampleRefundStatus = (typeof SAMPLE_REFUND_STATUSES)[number];
export const SAMPLE_REFUND = stateMachine<SampleRefundStatus>('sample_refund', {
  waiting: ['due', 'expired', 'not_qualifying'],
  // Payments may answer that an earlier ask under the same key already completed.
  due: ['requested', 'refunded', 'not_qualifying', 'not_refundable'],
  // A refund the aggregator failed is asked again.
  requested: ['refunded', 'due'],
  refunded: [],
  expired: [],
  not_qualifying: [],
  not_refundable: [],
});

/** Why a sample's fee is not refunded (the terminal states' reasons). */
export const SAMPLE_REFUND_CLOSED_REASONS = ['over_cap', 'seller_member', 'nothing_left'] as const;
export type SampleRefundClosedReason = (typeof SAMPLE_REFUND_CLOSED_REASONS)[number];

/**
 * S8: what one product order may bring back of a sample's fee. The fees an order triggers, per
 * product, together never exceed what the customer paid for that product's goods in it (with
 * GST, without freight): `fee` while it fits, the room left when less, and 0 (not qualifying)
 * when none is left.
 */
export function cappedRefund(fee: bigint, goodsPaise: bigint, alreadyPaise: bigint): bigint {
  const room = goodsPaise - alreadyPaise;
  if (room <= 0n) return 0n;
  return fee < room ? fee : room;
}

/** S9: a member of the sample's seller never gets its fee back from {Brand}. */
export const isSellerMember = (customerId: string, memberIds: readonly string[] | undefined) =>
  (memberIds ?? []).includes(customerId);

/** S9: a customer of the seller's own organisation cannot put its samples in the box. */
export function assertNotOwnSample(sellerOrgId: string, memberOrgIds: readonly string[]): void {
  if (memberOrgIds.includes(sellerOrgId)) {
    throw new AppError(
      'SAMPLE_OWN_SELLER',
      409,
      'You belong to the seller of this sample; samples are for customers of other sellers.',
    );
  }
}

/** S5: the clock starts at the sample order's delivery; the window is read then (C3). */
export const refundWindowEnds = (deliveredAt: Date, windowMs = SAMPLE_REFUND_WINDOW_MS): Date =>
  new Date(deliveredAt.getTime() + windowMs);

/**
 * S5: a product order counts when it was paid after the sample's checkout (never the same one)
 * and no later than 90 days after the sample was delivered.
 */
export function qualifies(
  sample: { samplePaidAt: Date; windowEndsAt: Date },
  productPaidAt: Date | null,
): boolean {
  if (!productPaidAt) return false;
  const at = productPaidAt.getTime();
  return at > sample.samplePaidAt.getTime() && at <= sample.windowEndsAt.getTime();
}

/** S2: one more sample fits the box of at most `max`, or `SAMPLE_LIMIT`. */
export function assertSampleRoom(held: number, max = MAX_SAMPLES_PER_ORDER): void {
  if (held >= max) {
    throw new AppError(
      'SAMPLE_LIMIT',
      409,
      `A sample box holds at most ${max} samples; check out first.`,
    );
  }
}

/**
 * S2: a sample already in another of the customer's checkouts waiting for payment is not bought
 * twice: that checkout is paid, or lapses and gives it back, first (`SAMPLE_PENDING`).
 */
export function assertNoPendingSample(
  pending: ReadonlySet<string>,
  wanted: readonly string[],
): void {
  if (wanted.some((variantId) => pending.has(variantId))) {
    throw new AppError(
      'SAMPLE_PENDING',
      409,
      'A sample in your box is in another checkout waiting for payment; pay for that one or wait for it to lapse.',
    );
  }
}

/** S1: a seller's sample terms. */
export function assertSampleTerms(
  terms: { pricePaise: bigint; stock: number },
  maxPricePaise = SAMPLE_MAX_PRICE_PAISE,
): void {
  if (terms.pricePaise <= 0n || terms.pricePaise > maxPricePaise) {
    const most = (Number(maxPricePaise) / 100).toLocaleString('en-IN');
    throw new AppError('SAMPLE_PRICE_INVALID', 422, `A sample costs ₹0.01 to ₹${most} before GST.`);
  }
  if (!Number.isInteger(terms.stock) || terms.stock < 0 || terms.stock > SAMPLE_MAX_STOCK) {
    throw new AppError('SAMPLE_STOCK_INVALID', 422, `Sample stock is 0 to ${SAMPLE_MAX_STOCK}.`);
  }
}

/**
 * S4: a sample's promise. Next working day when its seller offers next-day samples, ships from
 * one of the next-day cities (`commerce.samples.next_day_cities`, R2-75) and delivers in the same
 * city; otherwise the offer's lead days, as goods.
 */
export function samplePromise(input: {
  nextDay: boolean;
  originCity: string;
  siteCity: string;
  today: string;
  leadDays: number;
  holidays: ReadonlySet<string>;
  nextDayCities?: readonly string[];
}): { promisedDate: string; nextDay: boolean } {
  const cities = input.nextDayCities ?? [SAMPLE_NEXT_DAY_CITY];
  const nextDay =
    input.nextDay &&
    cities.some((city) => sameCity(input.originCity, city) && sameCity(input.siteCity, city));
  const days = nextDay ? 1 : Math.max(1, input.leadDays);
  return { promisedDate: addWorkingDays(input.today, days, input.holidays), nextDay };
}
