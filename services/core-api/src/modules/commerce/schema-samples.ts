// Samples' tables (docs/design/samples.md §2): a seller's sample offer beside each offer, the
// samples in a customer's cart (at most five, S2), and each delivered sample line's fee, refunded
// to source by Payments when the same customer's order of the product is delivered (S5, S6).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  SampleOfferStatus,
  SampleRefundClosedReason,
  SampleRefundStatus,
} from './sample-rules';
import { commercePriceItems, materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** S1: a seller's sample of the variant one of its offers sells, at its own price and stock. */
export const commerceSampleOffers = pgTable(
  'commerce_sample_offers',
  {
    id: text('id').primaryKey(),
    /** The offer it samples: its seller, variant and origin. One sample offer per offer. */
    offerId: text('offer_id')
      .notNull()
      .unique()
      .references(() => commercePriceItems.id),
    sellerOrgId: text('seller_org_id').notNull(),
    variantId: text('variant_id').notNull(),
    /** Per sample, excluding GST. */
    pricePaise: paise('price_paise').notNull(),
    /** Samples on hand; a checkout takes one, a lapse or cancellation gives it back. */
    stock: integer('stock').notNull(),
    /** The seller delivers samples the next working day in the launch city (S4). */
    nextDay: boolean('next_day').notNull().default(false),
    status: text('status').$type<SampleOfferStatus>().notNull(),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_sample_offers_variant_idx').on(t.variantId, t.status),
    index('commerce_sample_offers_seller_idx').on(t.sellerOrgId),
    check(
      'commerce_sample_offers_ck',
      sql`${t.pricePaise} > 0 and ${t.pricePaise} <= 5000000 and ${t.stock} >= 0 and ${t.status} in ('active', 'paused')`,
    ),
  ],
);

/** S2: a sample in a signed-in customer's cart: one per variant, at most five (by lock). */
export const commerceCartSamples = pgTable(
  'commerce_cart_samples',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    variantId: text('variant_id').notNull(),
    /** The offer whose sample it is. */
    offerId: text('offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [uniqueIndex('commerce_cart_samples_uq').on(t.customerId, t.variantId)],
);

/**
 * S5, S6: a delivered sample line's fee, refunded to source once (unique per order line) when the
 * same customer's order of the product, paid in the window, is delivered.
 */
export const commerceSampleRefunds = pgTable(
  'commerce_sample_refunds',
  {
    id: text('id').primaryKey(),
    /** The sample's seller order and line. */
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    lineNo: integer('line_no').notNull(),
    customerId: text('customer_id').notNull(),
    variantId: text('variant_id').notNull(),
    /** Any variant of this product counts (Q2). */
    productId: text('product_id').notNull(),
    /** The sample order's hold: the refund names its payment's source. */
    holdId: text('hold_id').notNull(),
    /** What the customer paid for the sample, with GST. */
    amountPaise: paise('amount_paise').notNull(),
    /** When the sample's checkout was paid: a product order must be paid after it. */
    samplePaidAt: ts('sample_paid_at').notNull(),
    /** The clock's start (S5) and its end, 90 days on. */
    deliveredAt: ts('delivered_at').notNull(),
    windowEndsAt: ts('window_ends_at').notNull(),
    status: text('status').$type<SampleRefundStatus>().notNull(),
    /**
     * What is refunded once due: the fee, or less under the product order's cap (S8), and what
     * Payments took when less was left of what the customer paid (S7).
     */
    refundPaise: paise('refund_paise'),
    /** Why a `not_qualifying` or `not_refundable` fee is not refunded, and since when. */
    closedReason: text('closed_reason').$type<SampleRefundClosedReason>(),
    closedAt: ts('closed_at'),
    /** The product's seller order whose delivery made it due. */
    productOrderId: text('product_order_id').references(() => materialsOrders.id),
    dueAt: ts('due_at'),
    /** Payments' refund, once asked for; the key counts the attempts. */
    refundId: text('refund_id'),
    attempts: integer('attempts').notNull().default(0),
    requestedAt: ts('requested_at'),
    refundedAt: ts('refunded_at'),
    expiredAt: ts('expired_at'),
    /** When the last ask failed, so the sweep tries the others first. */
    triedAt: ts('tried_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_sample_refunds_line_uq').on(t.orderId, t.lineNo),
    index('commerce_sample_refunds_match_idx').on(t.customerId, t.productId, t.status),
    index('commerce_sample_refunds_status_idx').on(t.status, t.windowEndsAt),
    // S8: what a product order has brought back already, under its cap.
    index('commerce_sample_refunds_product_order_idx').on(t.productOrderId),
    // Payments' answers name the refund.
    uniqueIndex('commerce_sample_refunds_refund_uq').on(t.refundId),
    check(
      'commerce_sample_refunds_ck',
      sql`${t.status} in ('waiting', 'due', 'requested', 'refunded', 'expired', 'not_qualifying', 'not_refundable') and ${t.amountPaise} > 0 and ${t.attempts} >= 0 and ${t.windowEndsAt} > ${t.deliveredAt} and (${t.status} in ('waiting', 'expired', 'not_qualifying') or (${t.productOrderId} is not null and ${t.dueAt} is not null)) and (${t.status} not in ('requested', 'refunded') or (${t.refundId} is not null and ${t.requestedAt} is not null)) and (${t.status} <> 'refunded' or ${t.refundedAt} is not null) and (${t.status} <> 'expired' or ${t.expiredAt} is not null) and (${t.refundPaise} is null or (${t.refundPaise} > 0 and ${t.refundPaise} <= ${t.amountPaise})) and (${t.status} not in ('due', 'requested', 'refunded') or ${t.refundPaise} is not null) and (${t.status} not in ('not_qualifying', 'not_refundable') or (${t.closedReason} in ('over_cap', 'seller_member', 'nothing_left') and ${t.closedAt} is not null))`,
    ),
  ],
);

export type SampleOffer = typeof commerceSampleOffers.$inferSelect;
export type CartSample = typeof commerceCartSamples.$inferSelect;
export type SampleRefund = typeof commerceSampleRefunds.$inferSelect;
