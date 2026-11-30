// Goods receiving (docs/design/goods-receiving.md; plan TD-10): a seller order dispatched in
// parts (and what its seller closed unsent), the buying side's receipt of each part by line with
// its corrections as new versions, held goods decided by inspection, whether receiving keeps the
// order's money disputed at Payments, and a business's sample/specification approvals. Receipts
// and inspections are kept as written (a trigger refuses any update or delete). Migration 0180.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  DispatchKind,
  InspectionDecision,
  PartLine,
  ReceiptLine,
  SpecStatus,
} from './receiving-rules';
import { materialsOrders } from './schema';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** R1, R2: a part of a seller order that left, or the rest its seller closed unsent. */
export const commerceOrderDispatches = pgTable(
  'commerce_order_dispatches',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    /** 1 for the first part, and so on; a closure takes the next number too. */
    seq: integer('seq').notNull(),
    kind: text('kind').$type<DispatchKind>().notNull(),
    lines: jsonb('lines').$type<PartLine[]>().notNull(),
    vehicleNumber: text('vehicle_number'),
    ewayBillNumber: text('eway_bill_number'),
    /** Why the rest is not sent: a closure's only. */
    reason: text('reason'),
    /** The caller's `Idempotency-Key` and its request's digest: a replay returns the part. */
    requestKey: text('request_key'),
    requestHash: text('request_hash'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    /** The seller's own proof of this part's delivery: logistics evidence, never a receipt. */
    deliveredAt: ts('delivered_at'),
    deliveredBy: text('delivered_by'),
    proofPhotoIds: text('proof_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Whoever took it at the site, as the seller says: personal data. */
    receivedBy: text('received_by'),
    /**
     * TD-11 (returns.md R2): when the returns sweep last looked at this closure for the closed
     * rest's credit; one needing none waits behind those not yet looked at.
     */
    creditCheckedAt: ts('credit_checked_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_order_dispatches_seq_uq').on(t.orderId, t.seq),
    uniqueIndex('commerce_order_dispatches_key_uq')
      .on(t.orderId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    // One closure per order: what is closed stays closed.
    uniqueIndex('commerce_order_dispatches_closure_uq')
      .on(t.orderId)
      .where(sql`${t.kind} = 'closure'`),
    index('commerce_order_dispatches_seller_idx').on(t.sellerOrgId, t.createdAt),
    check(
      'commerce_order_dispatches_ck',
      sql`${t.kind} in ('shipment', 'closure') and ${t.seq} between 1 and 100 and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and (${t.kind} = 'closure') = (${t.reason} is not null) and (${t.reason} is null or char_length(${t.reason}) between 3 and 500) and (${t.kind} = 'shipment' or (${t.deliveredAt} is null and ${t.vehicleNumber} is null and ${t.ewayBillNumber} is null)) and (${t.deliveredAt} is null) = (${t.deliveredBy} is null) and (${t.receivedBy} is null or char_length(${t.receivedBy}) <= 120) and cardinality(${t.proofPhotoIds}) <= 20 and (${t.requestKey} is null) = (${t.requestHash} is null) and ${t.version} >= 1`,
    ),
  ],
);

/**
 * R3 to R5: the buying side's receipt of one part (or of an order delivered whole), by line. A
 * correction is a new version naming the one it replaces; the current version is the one nothing
 * replaces. Kept as written.
 */
export const commerceGoodsReceipts = pgTable(
  'commerce_goods_receipts',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    /** The part received; null for an order that left whole. */
    dispatchId: text('dispatch_id').references(() => commerceOrderDispatches.id),
    /** The first version's id: a receipt and its corrections share it. */
    rootId: text('root_id').notNull(),
    version: integer('version').notNull(),
    supersedesId: text('supersedes_id'),
    /** The business that received it; null for a person's own order. */
    buyerOrgId: text('buyer_org_id'),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The receiver: who recorded it, by id. */
    recordedBy: text('recorded_by').notNull(),
    /** When the goods arrived, as the receiver says. */
    receivedAt: ts('received_at').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    lines: jsonb('lines').$type<ReceiptLine[]>().notNull(),
    /** The receiver's own photos of what arrived. */
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Why a correction was made; words about the goods. */
    correctionReason: text('correction_reason'),
    requestKey: text('request_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    // A version is replaced once; a part (or a whole order) has one first receipt.
    uniqueIndex('commerce_goods_receipts_supersedes_uq')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    uniqueIndex('commerce_goods_receipts_part_uq')
      .on(t.dispatchId)
      .where(sql`${t.dispatchId} is not null and ${t.version} = 1`),
    uniqueIndex('commerce_goods_receipts_whole_uq')
      .on(t.orderId)
      .where(sql`${t.dispatchId} is null and ${t.version} = 1`),
    uniqueIndex('commerce_goods_receipts_key_uq')
      .on(t.orderId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    uniqueIndex('commerce_goods_receipts_version_uq').on(t.rootId, t.version),
    index('commerce_goods_receipts_order_idx').on(t.orderId, t.recordedAt),
    index('commerce_goods_receipts_buyer_idx')
      .on(t.buyerOrgId, t.recordedAt)
      .where(sql`${t.buyerOrgId} is not null`),
    index('commerce_goods_receipts_seller_idx').on(t.sellerOrgId, t.recordedAt),
    foreignKey({
      name: 'commerce_goods_receipts_supersedes_fk',
      columns: [t.supersedesId],
      foreignColumns: [t.id],
    }),
    check(
      'commerce_goods_receipts_ck',
      sql`${t.version} >= 1 and (${t.version} = 1) = (${t.supersedesId} is null) and (${t.version} = 1) = (${t.correctionReason} is null) and (${t.version} > 1 or ${t.rootId} = ${t.id}) and (${t.correctionReason} is null or char_length(${t.correctionReason}) between 3 and 500) and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and cardinality(${t.photoIds}) <= 20 and (${t.requestKey} is null) = (${t.requestHash} is null)`,
    ),
  ],
);

/** R7: a quantity a receipt held, accepted or rejected by an inspector. Kept as written. */
export const commerceReceiptInspections = pgTable(
  'commerce_receipt_inspections',
  {
    id: text('id').primaryKey(),
    /** The receipt's first version: decisions hold across its corrections. */
    receiptRootId: text('receipt_root_id')
      .notNull()
      .references(() => commerceGoodsReceipts.id),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    lineNo: integer('line_no').notNull(),
    decision: text('decision').$type<InspectionDecision>().notNull(),
    quantity: integer('quantity').notNull(),
    /** What was checked; words about the goods. */
    note: text('note').notNull(),
    /** The inspector looked at the certificate the receipt names (R7); typing one never does. */
    certificateChecked: boolean('certificate_checked').notNull().default(false),
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    decidedBy: text('decided_by').notNull(),
    decidedAt: ts('decided_at').notNull(),
    /** The caller's `Idempotency-Key` and its request's digest: a decision sent twice is one. */
    requestKey: text('request_key'),
    requestHash: text('request_hash'),
  },
  (t) => [
    index('commerce_receipt_inspections_receipt_idx').on(t.receiptRootId, t.lineNo),
    uniqueIndex('commerce_receipt_inspections_key_uq')
      .on(t.orderId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('commerce_receipt_inspections_order_idx').on(t.orderId),
    check(
      'commerce_receipt_inspections_ck',
      sql`${t.decision} in ('accept', 'reject') and ${t.lineNo} >= 1 and ${t.quantity} between 1 and 10000000 and char_length(${t.note}) between 3 and 500 and cardinality(${t.photoIds}) <= 20 and (${t.requestKey} is null) = (${t.requestHash} is null)`,
    ),
  ],
);

/**
 * R10: whether receiving keeps the order's hold disputed at Payments (held goods undecided, or a
 * shortage open), so the supplier is not paid for goods the site has not accepted.
 */
export const commerceOrderReceiving = pgTable(
  'commerce_order_receiving',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    disputeOpen: boolean('dispute_open').notNull(),
    disputedAt: ts('disputed_at'),
    clearedAt: ts('cleared_at'),
    /** The hold had been paid out when receiving found a problem: nothing left to stop. */
    releasedBefore: boolean('released_before').notNull().default(false),
    /** When the sweep last failed to clear it: tried again 15 minutes on. */
    triedAt: ts('tried_at'),
    /**
     * A writer's intent to dispute, recorded before Payments is asked (M1): while it is fresh the
     * dispute is never cleared (H3); left behind, it counts as a dispute that may be open.
     */
    pendingToken: text('pending_token'),
    pendingAt: ts('pending_at'),
    /** When the sweep last looked at it: the least recently looked at come first (H1). */
    checkedAt: ts('checked_at'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_order_receiving_open_idx')
      .on(t.updatedAt)
      .where(sql`${t.disputeOpen}`),
    check(
      'commerce_order_receiving_ck',
      sql`(not ${t.disputeOpen} or ${t.disputedAt} is not null) and (${t.pendingToken} is null) = (${t.pendingAt} is null)`,
    ),
  ],
);

/**
 * R9: a business's request that a variant (for a BOQ row, at a site or every site) be approved
 * from its sample or specification before the bulk goes out; decided by one who approves.
 */
export const commerceSpecApprovals = pgTable(
  'commerce_spec_approvals',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    procurementContextId: text('procurement_context_id'),
    variantId: text('variant_id').notNull(),
    boqImportId: text('boq_import_id'),
    boqRowNo: integer('boq_row_no'),
    /** The specification's own revision, as the business names it ("Rev B"). */
    specRevision: text('spec_revision').notNull(),
    specification: text('specification').notNull(),
    /** The batch, lot or shade approved; null for any batch of the variant. */
    batch: text('batch'),
    /** The sample order it was judged from, when there was one. */
    sampleOrderId: text('sample_order_id'),
    /** The requester's own photos of the sample or the specification sheet. */
    attachmentIds: text('attachment_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: text('status').$type<SpecStatus>().notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_spec_approvals_org_idx').on(t.buyerOrgId, t.variantId, t.requestedAt),
    index('commerce_spec_approvals_boq_idx')
      .on(t.boqImportId, t.boqRowNo)
      .where(sql`${t.boqImportId} is not null`),
    foreignKey({
      name: 'commerce_spec_approvals_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    foreignKey({
      name: 'commerce_spec_approvals_sample_fk',
      columns: [t.sampleOrderId],
      foreignColumns: [materialsOrders.id],
    }),
    check(
      'commerce_spec_approvals_ck',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'revision_required', 'withdrawn') and (${t.boqImportId} is null) = (${t.boqRowNo} is null) and (${t.boqRowNo} is null or ${t.boqRowNo} >= 1) and char_length(${t.specRevision}) between 1 and 40 and char_length(${t.specification}) between 3 and 1000 and (${t.batch} is null or char_length(${t.batch}) between 1 and 60) and cardinality(${t.attachmentIds}) <= 10 and (${t.status} in ('approved', 'rejected', 'revision_required')) = (${t.decidedAt} is not null) and (${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);

export type OrderDispatch = typeof commerceOrderDispatches.$inferSelect;
export type GoodsReceipt = typeof commerceGoodsReceipts.$inferSelect;
export type ReceiptInspection = typeof commerceReceiptInspections.$inferSelect;
export type OrderReceiving = typeof commerceOrderReceiving.$inferSelect;
export type SpecApproval = typeof commerceSpecApprovals.$inferSelect;
