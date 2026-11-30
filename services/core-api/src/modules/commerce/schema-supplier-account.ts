// Supplier statements and performance (docs/design/supplier-statements.md §3; plan TD-18):
// the supplier's account as dated entries kept as written, each order's posting state, and a
// supplier's requests that an order be left out of a performance figure. Migration 0194.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { materialsOrders } from './schema';
import type { EntryKind } from './supplier-account-rules';
import type { CorrectionStatus, MetricKey } from './supplier-performance-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** S1, I1: one final fact of an order's money; written once, never changed (a trigger refuses). */
export const commerceSupplierAccountEntries = pgTable(
  'commerce_supplier_account_entries',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    /** The origin: the pickup address the order left from; null without one. */
    locationId: text('location_id'),
    kind: text('kind').$type<EntryKind>().notNull(),
    /** Signed: a sale adds to what is kept for the supplier, every other kind takes from it. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    occurredAt: ts('occurred_at').notNull(),
    /** The record it comes from: a hold, a refund, a payout, or `<hold>:<head>`. */
    ref: text('ref').notNull(),
    postedAt: ts('posted_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_supplier_account_entries_fact_uq').on(t.orderId, t.kind, t.ref),
    index('commerce_supplier_account_entries_seller_idx').on(t.sellerOrgId, t.occurredAt),
    check(
      'commerce_supplier_account_entries_ck',
      sql`${t.kind} in ('sale', 'refund', 'freight', 'commission', 'tds', 'tcs', 'withholding', 'payout') and ${t.amountPaise} <> 0 and (${t.kind} = 'sale') = (${t.amountPaise} > 0) and char_length(${t.ref}) between 1 and 200`,
    ),
  ],
);
export type SupplierAccountEntry = typeof commerceSupplierAccountEntries.$inferSelect;

/** S2: an order's posting: when last read from Payments, when released, whether it is done. */
export const commerceSupplierAccountOrders = pgTable(
  'commerce_supplier_account_orders',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    locationId: text('location_id'),
    releasedAt: ts('released_at'),
    /** Nothing more can happen to its money; it is not posted again. */
    closedAt: ts('closed_at'),
    /** S5: a release's payouts less what its breakdown leaves the supplier; 0 when they agree. */
    mismatchPaise: bigint('mismatch_paise', { mode: 'bigint' }).notNull(),
    /** S6: both totals, or null while a refund is in flight (nothing is compared). */
    commerceRefundedPaise: bigint('commerce_refunded_paise', { mode: 'bigint' }),
    paymentsRefundedPaise: bigint('payments_refunded_paise', { mode: 'bigint' }),
    postedAt: ts('posted_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    index('commerce_supplier_account_orders_seller_idx').on(t.sellerOrgId),
    index('commerce_supplier_account_orders_open_idx')
      .on(t.postedAt)
      .where(sql`${t.closedAt} is null`),
    check(
      'commerce_supplier_account_orders_ck',
      sql`(${t.commerceRefundedPaise} is null) = (${t.paymentsRefundedPaise} is null) and ${t.version} >= 1`,
    ),
  ],
);
export type SupplierAccountOrder = typeof commerceSupplierAccountOrders.$inferSelect;

/** S10: a supplier's request that one order be left out of one figure, decided by Ops once. */
export const commercePerformanceCorrections = pgTable(
  'commerce_performance_corrections',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    metric: text('metric').$type<MetricKey>().notNull(),
    /** The supplier's words about the order; never a buyer's. */
    reason: text('reason').notNull(),
    status: text('status').$type<CorrectionStatus>().notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // One standing request per order and figure; a rejected one may be asked again.
    uniqueIndex('commerce_performance_corrections_standing_uq')
      .on(t.orderId, t.metric)
      .where(sql`${t.status} <> 'rejected'`),
    index('commerce_performance_corrections_seller_idx').on(t.sellerOrgId, t.status),
    index('commerce_performance_corrections_status_idx').on(t.status, t.requestedAt),
    check(
      'commerce_performance_corrections_ck',
      sql`${t.metric} in ('on_time', 'in_full', 'accept_response', 'cancellations', 'shortages', 'quality_rejections', 'dispute_resolution', 'invoice_match') and ${t.status} in ('open', 'accepted', 'rejected') and char_length(${t.reason}) between 3 and 500 and (${t.status} = 'open') = (${t.decidedAt} is null) and (${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type PerformanceCorrection = typeof commercePerformanceCorrections.$inferSelect;
