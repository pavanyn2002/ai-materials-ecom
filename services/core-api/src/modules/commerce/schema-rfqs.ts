// RFQs' tables (docs/design/rfqs.md §2): a buyer's request for bulk quantities, its lines, and
// each seller's bid. The site's address stays in Identity; its city, pincode and state are copied
// for sellers' serviceability and the place of supply.
//
// TD-03 (purchasing.md P1, P2; rfqs.md §10): an RFQ made from a BOQ is owned as the BOQ is (a
// person's, or a business's with its site), names that BOQ, and keeps which of its rows each line
// asks for (`commerce_rfq_line_sources`, the cart sources' shape), frozen into the order lines.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { RfqBidStatus, RfqStatus } from './rfq-rules';
import { commerceBoqImports } from './schema-boqs';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceRfqs = pgTable(
  'commerce_rfqs',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    addressId: text('address_id').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    siteStateCode: text('site_state_code').notNull(),
    wantedBy: date('wanted_by').notNull(),
    /** The buyer's note for sellers (no personal data asked for; shown to bidders). */
    note: text('note'),
    /** Q2: bids are taken until then. */
    closesAt: ts('closes_at').notNull(),
    status: text('status').$type<RfqStatus>().notNull(),
    /** The checkout ordering it, open or paid (R6), and the bid chosen per line for it. */
    checkoutId: text('checkout_id'),
    choices: jsonb('choices').$type<{ lineNo: number; bidId: string }[]>(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * TD-03, P1: the business that owns it (a business's BOQ made it); null for a person's, whose
     * `customer_id` owns it. For a business's, `customer_id` is the member who made it.
     */
    buyerOrgId: text('buyer_org_id'),
    /** P2: the business's site it is for, from its BOQ; only a business's RFQ has one. */
    procurementContextId: text('procurement_context_id'),
    /** TD-03: the BOQ it was made from; null when typed in. */
    boqId: text('boq_id'),
    /**
     * TD-27 (rate-agreements.md A2): a private quotation's one supplier, joined to the business;
     * only it sees and bids on the RFQ. Null: open to every seller approved for its categories.
     */
    privateSellerOrgId: text('private_seller_org_id'),
  },
  (t) => [
    index('commerce_rfqs_private_idx')
      .on(t.privateSellerOrgId, t.status)
      .where(sql`${t.privateSellerOrgId} is not null`),
    check(
      'commerce_rfqs_private_ck',
      sql`${t.privateSellerOrgId} is null or ${t.buyerOrgId} is not null`,
    ),
    // A city-scoped queue's PIN prefix condition (cities.md C7, L3).
    index('commerce_rfqs_pincode_idx').on(t.pincode.op('text_pattern_ops')),
    index('commerce_rfqs_status_idx').on(t.status, t.closesAt),
    index('commerce_rfqs_customer_idx').on(t.customerId, t.createdAt),
    index('commerce_rfqs_org_idx')
      .on(t.buyerOrgId, t.createdAt)
      .where(sql`${t.buyerOrgId} is not null`),
    foreignKey({
      name: 'commerce_rfqs_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    // A person's BOQ erased leaves their RFQ standing without it.
    foreignKey({
      name: 'commerce_rfqs_boq_fk',
      columns: [t.boqId],
      foreignColumns: [commerceBoqImports.id],
    }).onDelete('set null'),
    check(
      'commerce_rfqs_ck',
      sql`${t.status} in ('open', 'ordering', 'ordered', 'cancelled', 'expired') and ${t.pincode} ~ '^[1-9][0-9]{5}$' and (${t.status} not in ('ordering', 'ordered') or ${t.checkoutId} is not null) and (${t.procurementContextId} is null or ${t.buyerOrgId} is not null)`,
    ),
  ],
);

/** R1: a line names a variant (by SKU) or describes the item within a category. */
export const commerceRfqLines = pgTable(
  'commerce_rfq_lines',
  {
    rfqId: text('rfq_id')
      .notNull()
      .references(() => commerceRfqs.id),
    lineNo: integer('line_no').notNull(),
    variantId: text('variant_id'),
    categoryId: text('category_id').notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull(),
    /** The buyer's word for the unit, e.g. `boxes`. */
    unit: text('unit'),
  },
  (t) => [
    primaryKey({ columns: [t.rfqId, t.lineNo] }),
    check('commerce_rfq_lines_ck', sql`${t.quantity} between 1 and 10000000 and ${t.lineNo} >= 1`),
  ],
);

/** A bid line: the seller's own offer answering the line, its price before GST, its date. */
export interface RfqBidLine {
  lineNo: number;
  offerId: string;
  variantId: string;
  /** Per unit, before GST. */
  unitPricePaise: string;
  /** `YYYY-MM-DD`. */
  deliveryBy: string;
}

/** R4: one bid per seller and RFQ. */
export const commerceRfqBids = pgTable(
  'commerce_rfq_bids',
  {
    id: text('id').primaryKey(),
    rfqId: text('rfq_id')
      .notNull()
      .references(() => commerceRfqs.id),
    sellerOrgId: text('seller_org_id').notNull(),
    status: text('status').$type<RfqBidStatus>().notNull(),
    validUntil: ts('valid_until').notNull(),
    note: text('note'),
    lines: jsonb('lines').$type<RfqBidLine[]>().notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_rfq_bids_seller_uq').on(t.rfqId, t.sellerOrgId),
    index('commerce_rfq_bids_seller_idx').on(t.sellerOrgId, t.updatedAt),
    check(
      'commerce_rfq_bids_ck',
      sql`${t.status} in ('submitted', 'withdrawn', 'accepted', 'lost', 'expired') and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) >= 1`,
    ),
  ],
);

/**
 * TD-03: a BOQ row an RFQ line asks for (the cart sources' shape, boq.md B8): rows of one variant
 * share a line; a row is on a line of one RFQ once. Frozen into the order line as `sources` when
 * the line is ordered. Goes with its BOQ (a person's BOQ erased), never with the RFQ.
 */
export const commerceRfqLineSources = pgTable(
  'commerce_rfq_line_sources',
  {
    rfqId: text('rfq_id').notNull(),
    lineNo: integer('line_no').notNull(),
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    /** The row's quantity in the line's selling unit. */
    quantity: integer('quantity').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.rfqId, t.boqId, t.rowNo] }),
    index('commerce_rfq_line_sources_row_idx').on(t.boqId, t.rowNo),
    foreignKey({
      name: 'commerce_rfq_line_sources_line_fk',
      columns: [t.rfqId, t.lineNo],
      foreignColumns: [commerceRfqLines.rfqId, commerceRfqLines.lineNo],
    }),
    check(
      'commerce_rfq_line_sources_ck',
      sql`${t.rowNo} between 1 and 1000 and ${t.quantity} between 1 and 10000000`,
    ),
  ],
);

export type Rfq = typeof commerceRfqs.$inferSelect;
export type RfqLine = typeof commerceRfqLines.$inferSelect;
export type RfqBid = typeof commerceRfqBids.$inferSelect;
export type RfqLineSource = typeof commerceRfqLineSources.$inferSelect;
