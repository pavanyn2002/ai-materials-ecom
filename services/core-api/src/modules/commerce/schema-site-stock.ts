// A business's site stock (docs/design/site-inventory.md; plan TD-26): a balance per site,
// variant, unit and lot; every change to it an append-only movement from one bucket to another
// (a trigger refuses any update or delete); transfers between the business's own sites; and who
// keeps each site. Quantities only, never a price. Migration 0187.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { materialsOrders } from './schema';
import { commerceReturns } from './schema-marketplace';
import { commerceOutsidePurchaseOrders } from './schema-outside-purchases';
import { commerceProcurementContexts } from './schema-procurement';
import type {
  Bucket,
  MovementKind,
  TransferLine,
  TransferStatus,
  WasteReason,
} from './site-stock-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const qty = (name: string) => integer(name).notNull().default(0);

/** S1, S2: what a site holds of a variant, unit and lot, and where the rest went. */
export const commerceSiteStock = pgTable(
  'commerce_site_stock',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    contextId: text('context_id')
      .notNull()
      .references(() => commerceProcurementContexts.id),
    variantId: text('variant_id').notNull(),
    unit: text('unit').notNull(),
    /** The receipt line's batch (normalised); `''` for none. */
    lot: text('lot').notNull(),
    /** The order line's description when the balance was first fed. */
    name: text('name').notNull(),
    available: qty('available'),
    issued: qty('issued'),
    inTransit: qty('in_transit'),
    consumed: qty('consumed'),
    wasted: qty('wasted'),
    returned: qty('returned'),
    lost: qty('lost'),
    received: qty('received'),
    /** Counts' gains less losses: may be negative. */
    adjusted: qty('adjusted'),
    transferredIn: qty('transferred_in'),
    transferredOut: qty('transferred_out'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_site_stock_uq').on(t.contextId, t.variantId, t.unit, t.lot),
    index('commerce_site_stock_org_idx').on(t.buyerOrgId, t.variantId),
    check(
      'commerce_site_stock_ck',
      sql`${t.available} >= 0 and ${t.issued} >= 0 and ${t.inTransit} >= 0 and ${t.consumed} >= 0 and ${t.wasted} >= 0 and ${t.returned} >= 0 and ${t.lost} >= 0 and ${t.received} >= 0 and ${t.transferredIn} >= 0 and ${t.transferredOut} >= 0 and char_length(${t.lot}) <= 60 and char_length(${t.name}) between 1 and 300 and ${t.version} >= 1`,
    ),
  ],
);

/** S2: one movement of a balance from one bucket to another, kept as written. */
export const commerceSiteStockMovements = pgTable(
  'commerce_site_stock_movements',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    contextId: text('context_id')
      .notNull()
      .references(() => commerceProcurementContexts.id),
    balanceId: text('balance_id')
      .notNull()
      .references(() => commerceSiteStock.id),
    kind: text('kind').$type<MovementKind>().notNull(),
    fromBucket: text('from_bucket').$type<Bucket>().notNull(),
    toBucket: text('to_bucket').$type<Bucket>().notNull(),
    quantity: integer('quantity').notNull(),
    /** S3, S4: the order line that fed it. */
    orderId: text('order_id').references(() => materialsOrders.id),
    /** FG-23 (off-platform-purchases.md O-R2): the outside order line that fed it. */
    outsidePoId: text('outside_po_id').references(() => commerceOutsidePurchaseOrders.id),
    lineNo: integer('line_no'),
    /** S5: the issue a consumption, unused return or waste settles (or a reversal of one). */
    issueId: text('issue_id').references((): AnyPgColumn => commerceSiteStockMovements.id),
    /** S10: the transfer it belongs to. */
    transferId: text('transfer_id').references(() => commerceSiteStockTransfers.id),
    /** S4 (review 1): the customer's return that took or gave back these units. */
    returnId: text('return_id').references(() => commerceReturns.id),
    /** S8: the movement this one reverses; reversed once. */
    reversesId: text('reverses_id').references((): AnyPgColumn => commerceSiteStockMovements.id),
    /** S5: the crew an issue went to, and its work package: the business's words. */
    crew: text('crew'),
    workPackage: text('work_package'),
    /** S6: why goods were wasted. */
    reason: text('reason').$type<WasteReason>(),
    /** A count's or reversal's reason, a waste's or transfer's note: the business's words. */
    note: text('note'),
    /** S7: what the store should have held, and what was counted. */
    expected: integer('expected'),
    counted: integer('counted'),
    /** S9: when it happened at the site, and when it was recorded. */
    occurredAt: ts('occurred_at').notNull(),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    /** S9: the keeper's `Idempotency-Key` and its body's digest (fed movements have none). */
    requestKey: text('request_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    index('commerce_site_stock_movements_balance_idx').on(t.balanceId, t.recordedAt),
    index('commerce_site_stock_movements_site_idx').on(t.contextId, t.recordedAt),
    index('commerce_site_stock_movements_order_idx')
      .on(t.orderId, t.lineNo)
      .where(sql`${t.orderId} is not null`),
    index('commerce_site_stock_movements_outside_idx')
      .on(t.outsidePoId, t.lineNo)
      .where(sql`${t.outsidePoId} is not null`),
    index('commerce_site_stock_movements_issue_idx')
      .on(t.issueId)
      .where(sql`${t.issueId} is not null`),
    index('commerce_site_stock_movements_return_idx')
      .on(t.returnId)
      .where(sql`${t.returnId} is not null`),
    index('commerce_site_stock_movements_transfer_idx')
      .on(t.transferId)
      .where(sql`${t.transferId} is not null`),
    uniqueIndex('commerce_site_stock_movements_reverses_uq')
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null`),
    uniqueIndex('commerce_site_stock_movements_key_uq')
      .on(t.buyerOrgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    check(
      'commerce_site_stock_movements_ck',
      sql`${t.kind} in ('receipt', 'receipt_correction', 'supplier_return', 'supplier_return_cancelled', 'replacement', 'issue', 'consumption', 'crew_return', 'waste', 'count_gain', 'count_loss', 'count_match', 'transfer_out', 'transfer_in', 'transfer_delivered', 'transfer_loss', 'transfer_cancelled', 'reversal', 'opening') and ${t.fromBucket} in ('supplier', 'available', 'issued', 'in_transit', 'consumed', 'wasted', 'returned', 'lost', 'count', 'site') and ${t.toBucket} in ('supplier', 'available', 'issued', 'in_transit', 'consumed', 'wasted', 'returned', 'lost', 'count', 'site') and ${t.fromBucket} <> ${t.toBucket} and (${t.quantity} between 1 and 10000000 or (${t.kind} = 'count_match' and ${t.quantity} = 0)) and (${t.orderId} is null and ${t.outsidePoId} is null) = (${t.lineNo} is null) and (${t.orderId} is null or ${t.outsidePoId} is null) and (${t.kind} = 'issue') = (${t.crew} is not null) and (${t.crew} is null or char_length(${t.crew}) between 1 and 80) and (${t.workPackage} is null or char_length(${t.workPackage}) between 1 and 80) and (${t.reason} is null or ${t.reason} in ('breakage', 'offcut', 'spoiled', 'theft', 'other')) and (${t.note} is null or char_length(${t.note}) between 1 and 500) and (${t.kind} = 'reversal') = (${t.reversesId} is not null) and (${t.expected} is null) = (${t.counted} is null) and (${t.counted} is null or (${t.counted} >= 0 and ${t.expected} >= 0)) and (${t.requestKey} is null) = (${t.requestHash} is null)`,
    ),
  ],
);

/** S10: goods sent from one of the business's sites to another, received in a second step. */
export const commerceSiteStockTransfers = pgTable(
  'commerce_site_stock_transfers',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    fromContextId: text('from_context_id')
      .notNull()
      .references(() => commerceProcurementContexts.id),
    toContextId: text('to_context_id')
      .notNull()
      .references(() => commerceProcurementContexts.id),
    status: text('status').$type<TransferStatus>().notNull(),
    lines: jsonb('lines').$type<TransferLine[]>().notNull(),
    /** The sender's note, and why less arrived: the business's words. */
    note: text('note'),
    discrepancyNote: text('discrepancy_note'),
    dispatchedBy: text('dispatched_by').notNull(),
    dispatchedAt: ts('dispatched_at').notNull(),
    receivedBy: text('received_by'),
    receivedAt: ts('received_at'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: ts('cancelled_at'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_site_stock_transfers_from_idx').on(t.fromContextId, t.status),
    index('commerce_site_stock_transfers_to_idx').on(t.toContextId, t.status),
    uniqueIndex('commerce_site_stock_transfers_key_uq').on(t.buyerOrgId, t.requestKey),
    check(
      'commerce_site_stock_transfers_ck',
      sql`${t.status} in ('in_transit', 'received', 'cancelled') and ${t.fromContextId} <> ${t.toContextId} and jsonb_array_length(${t.lines}) between 1 and 50 and (${t.note} is null or char_length(${t.note}) between 1 and 500) and (${t.discrepancyNote} is null or char_length(${t.discrepancyNote}) between 1 and 500) and (${t.status} = 'received') = (${t.receivedAt} is not null) and (${t.receivedAt} is null) = (${t.receivedBy} is null) and (${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and (${t.cancelledAt} is null) = (${t.cancelledBy} is null) and ${t.version} >= 1`,
    ),
  ],
);

/** S11: the members an owner named to keep a site's stock. */
export const commerceSiteCustodians = pgTable(
  'commerce_site_custodians',
  {
    contextId: text('context_id')
      .notNull()
      .references(() => commerceProcurementContexts.id),
    userId: text('user_id').notNull(),
    buyerOrgId: text('buyer_org_id').notNull(),
    assignedBy: text('assigned_by').notNull(),
    assignedAt: ts('assigned_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.contextId, t.userId] }),
    index('commerce_site_custodians_user_idx').on(t.userId),
  ],
);

export type SiteStock = typeof commerceSiteStock.$inferSelect;
export type SiteStockMovement = typeof commerceSiteStockMovements.$inferSelect;
export type SiteStockTransfer = typeof commerceSiteStockTransfers.$inferSelect;
export type SiteCustodian = typeof commerceSiteCustodians.$inferSelect;
