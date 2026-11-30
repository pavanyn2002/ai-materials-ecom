// Branch stock transfers (docs/design/branch-transfers.md §3; plan TD-21): units of one
// product a supplier sends from one of its pickup addresses to another, while they are on the way
// (`in_transit`, on neither address's on hand), what arrived with its discrepancy (damaged, short
// and why), a cancellation and a reversal, each with who and when. The offers' own movements
// (`commerce_stock_movements`, kinds `transfer_*`, `ref` the transfer) carry every change of on
// hand. A reference, a note and reasons are the business's words, never a person's details.
// Migration 0190.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { commerceLocations, commercePriceItems } from './schema';
import type { TransferStatus } from './transfer-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** B1 to B8: one product's units between two addresses of the same seller. */
export const commerceStockTransfers = pgTable(
  'commerce_stock_transfers',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    variantId: text('variant_id').notNull(),
    fromLocationId: text('from_location_id')
      .notNull()
      .references(() => commerceLocations.id),
    toLocationId: text('to_location_id')
      .notNull()
      .references(() => commerceLocations.id),
    fromOfferId: text('from_offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    toOfferId: text('to_offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    /** Units sent; they left the source's on hand at dispatch. */
    quantity: integer('quantity').notNull(),
    status: text('status').$type<TransferStatus>().notNull(),
    /** The seller's own reference: its delivery challan, a vehicle number. */
    reference: text('reference'),
    note: text('note'),
    dispatchedBy: text('dispatched_by').notNull(),
    dispatchedAt: ts('dispatched_at').notNull(),
    /** B5: units into the destination's stock, damaged on the way, and never arrived. */
    receivedQuantity: integer('received_quantity'),
    damagedQuantity: integer('damaged_quantity'),
    shortQuantity: integer('short_quantity'),
    /** Why units were damaged or short; a full receipt's optional note. */
    receiptReason: text('receipt_reason'),
    receivedBy: text('received_by'),
    receivedAt: ts('received_at'),
    /** B6: the units went back to the source. */
    cancelReason: text('cancel_reason'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: ts('cancelled_at'),
    /** B7: the whole transfer undone, once. */
    reverseReason: text('reverse_reason'),
    reversedBy: text('reversed_by'),
    reversedAt: ts('reversed_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_stock_transfers_seller_idx').on(t.sellerOrgId, t.status, t.dispatchedAt),
    index('commerce_stock_transfers_from_idx').on(t.fromOfferId),
    index('commerce_stock_transfers_to_idx').on(t.toOfferId),
    check(
      'commerce_stock_transfers_ck',
      sql`${t.status} in ('in_transit', 'received', 'cancelled', 'reversed') and ${t.quantity} > 0 and ${t.fromLocationId} <> ${t.toLocationId} and ${t.fromOfferId} <> ${t.toOfferId} and (${t.reference} is null or char_length(${t.reference}) between 1 and 60) and (${t.note} is null or char_length(${t.note}) between 1 and 500) and ${t.version} >= 1`,
    ),
    // B5: a receipt accounts for every unit sent; damage or a shortfall says why.
    check(
      'commerce_stock_transfers_receipt_ck',
      sql`(${t.status} in ('received', 'reversed')) = (${t.receivedAt} is not null) and (${t.receivedAt} is null) = (${t.receivedBy} is null) and (${t.receivedAt} is null) = (${t.receivedQuantity} is null) and (${t.receivedAt} is null) = (${t.damagedQuantity} is null) and (${t.receivedAt} is null) = (${t.shortQuantity} is null) and (${t.receivedAt} is null or (${t.receivedQuantity} >= 0 and ${t.damagedQuantity} >= 0 and ${t.shortQuantity} >= 0 and ${t.receivedQuantity} + ${t.damagedQuantity} + ${t.shortQuantity} = ${t.quantity})) and (${t.receiptReason} is null or (${t.receivedAt} is not null and char_length(${t.receiptReason}) between 3 and 500)) and (${t.receivedAt} is null or (${t.damagedQuantity} = 0 and ${t.shortQuantity} = 0) or ${t.receiptReason} is not null)`,
    ),
    // B6, B7: a cancellation and a reversal each say who, when and why.
    check(
      'commerce_stock_transfers_end_ck',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and (${t.cancelledAt} is null) = (${t.cancelledBy} is null) and (${t.cancelledAt} is null) = (${t.cancelReason} is null) and (${t.status} = 'reversed') = (${t.reversedAt} is not null) and (${t.reversedAt} is null) = (${t.reversedBy} is null) and (${t.reversedAt} is null) = (${t.reverseReason} is null) and (${t.cancelReason} is null or char_length(${t.cancelReason}) between 3 and 500) and (${t.reverseReason} is null or char_length(${t.reverseReason}) between 3 and 500)`,
    ),
  ],
);

export type StockTransfer = typeof commerceStockTransfers.$inferSelect;
