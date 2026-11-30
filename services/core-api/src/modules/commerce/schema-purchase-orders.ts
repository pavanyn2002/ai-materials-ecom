// A business's purchase orders (docs/design/purchasing.md §9; plan TD-06): the buyer's
// numbered commercial record over one seller order (a `materials_orders` row of a business's
// checkout), never a second order. The head says whose it is, its number in the business's series
// and which revision is in force and acknowledged; each revision is the terms as they stood,
// written once and never changed (a trigger refuses an update or a delete); an acknowledgment is
// the supplier's, of one revision. A purchase order is not the seller's tax invoice (Payments
// numbers that) and not a receipt.
import { sql } from 'drizzle-orm';
import {
  check,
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
import type {
  PoAcknowledgedVia,
  PoPlacement,
  PoRevisionBody,
  PoRevisionKind,
  PurchaseOrderStatus,
} from './purchase-order-rules';
import { materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** The next number of a business's series, taken under its row lock (as `pos_series`). */
export const commercePurchaseOrderSeries = pgTable(
  'commerce_purchase_order_series',
  {
    buyerOrgId: text('buyer_org_id').notNull(),
    /** The financial year (`2026-27`) when the format restarts each year; else empty. */
    period: text('period').notNull(),
    nextNumber: integer('next_number').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'commerce_purchase_order_series_pk',
      columns: [t.buyerOrgId, t.period],
    }),
    check('commerce_purchase_order_series_ck', sql`${t.nextNumber} between 1 and 1000000000`),
  ],
);

export const commercePurchaseOrders = pgTable(
  'commerce_purchase_orders',
  {
    id: text('id').primaryKey(),
    /** The business that buys (purchasing.md P1). */
    buyerOrgId: text('buyer_org_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The fulfilment order it is the commercial record of: one purchase order each. */
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    checkoutId: text('checkout_id').notNull(),
    /** Its number in the business's series; null while it is a draft. */
    number: text('number'),
    status: text('status').$type<PurchaseOrderStatus>().notNull(),
    /** The revision in force; 0 while it is a draft. */
    revision: integer('revision').notNull(),
    /** The latest revision the supplier acknowledged; null when none. */
    acknowledgedRevision: integer('acknowledged_revision'),
    /** The supplier's identity and the packs, as read when the order was placed. */
    placement: jsonb('placement').$type<PoPlacement>().notNull(),
    /** The approval it was placed under (purchasing.md P12); null when none was needed. */
    approvalId: text('approval_id'),
    issuedAt: ts('issued_at'),
    cancelledAt: ts('cancelled_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_purchase_orders_order_uq').on(t.orderId),
    // A number is the business's own: never twice.
    uniqueIndex('commerce_purchase_orders_number_uq')
      .on(t.buyerOrgId, t.number)
      .where(sql`${t.number} is not null`),
    index('commerce_purchase_orders_buyer_idx').on(t.buyerOrgId, t.status, t.issuedAt),
    index('commerce_purchase_orders_seller_idx').on(t.sellerOrgId, t.status),
    index('commerce_purchase_orders_checkout_idx').on(t.checkoutId),
    check(
      'commerce_purchase_orders_ck',
      sql`${t.status} in ('draft', 'issued', 'cancelled') and (${t.status} = 'draft') = (${t.number} is null) and (${t.status} = 'draft') = (${t.revision} = 0) and (${t.status} = 'draft') = (${t.issuedAt} is null) and ${t.revision} >= 0 and (${t.number} is null or char_length(${t.number}) between 1 and 40) and (${t.acknowledgedRevision} is null or ${t.acknowledgedRevision} between 1 and ${t.revision}) and (${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and ${t.version} >= 1 and jsonb_typeof(${t.placement}) = 'object'`,
    ),
  ],
);

export type PurchaseOrder = typeof commercePurchaseOrders.$inferSelect;

/** One revision's terms, as they stood. Written once, never changed. */
export const commercePurchaseOrderRevisions = pgTable(
  'commerce_purchase_order_revisions',
  {
    purchaseOrderId: text('purchase_order_id').notNull(),
    revision: integer('revision').notNull(),
    kind: text('kind').$type<PoRevisionKind>().notNull(),
    body: jsonb('body').$type<PoRevisionBody>().notNull(),
    /** The fields an amendment changed. */
    changed: text('changed')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Who wrote it; null for the system (the payment, a missed acceptance). */
    createdBy: text('created_by'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'commerce_purchase_order_revisions_pk',
      columns: [t.purchaseOrderId, t.revision],
    }),
    foreignKey({
      name: 'commerce_purchase_order_revisions_po_fk',
      columns: [t.purchaseOrderId],
      foreignColumns: [commercePurchaseOrders.id],
    }),
    check(
      'commerce_purchase_order_revisions_ck',
      sql`${t.revision} >= 1 and ${t.kind} in ('issued', 'amended', 'cancelled') and (${t.revision} = 1) = (${t.kind} = 'issued') and jsonb_typeof(${t.body}) = 'object' and octet_length(${t.body}::text) <= 262144 and cardinality(${t.changed}) <= 10`,
    ),
  ],
);

export type PurchaseOrderRevision = typeof commercePurchaseOrderRevisions.$inferSelect;

/** The supplier's acknowledgment of one revision's terms: who and when. Written once. */
export const commercePurchaseOrderAcknowledgments = pgTable(
  'commerce_purchase_order_acknowledgments',
  {
    purchaseOrderId: text('purchase_order_id').notNull(),
    revision: integer('revision').notNull(),
    /** The supplier's member who acknowledged it. */
    acknowledgedBy: text('acknowledged_by').notNull(),
    /** With the order's acceptance, by itself, or by ending the order itself. */
    via: text('via').$type<PoAcknowledgedVia>().notNull(),
    acknowledgedAt: ts('acknowledged_at').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'commerce_purchase_order_acknowledgments_pk',
      columns: [t.purchaseOrderId, t.revision],
    }),
    foreignKey({
      name: 'commerce_purchase_order_acknowledgments_revision_fk',
      columns: [t.purchaseOrderId, t.revision],
      foreignColumns: [
        commercePurchaseOrderRevisions.purchaseOrderId,
        commercePurchaseOrderRevisions.revision,
      ],
    }),
    check(
      'commerce_purchase_order_acknowledgments_ck',
      sql`${t.via} in ('accept', 'acknowledge', 'cancel')`,
    ),
  ],
);

export type PurchaseOrderAcknowledgment = typeof commercePurchaseOrderAcknowledgments.$inferSelect;
