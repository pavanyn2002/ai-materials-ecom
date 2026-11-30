// Off-platform purchases (docs/design/off-platform-purchases.md §3; FG-23): a business's own
// outside suppliers, its purchase orders to them numbered in a series of their own, the goods
// received against them (append-only versions, as TD-10's receipts), overrides of the match's
// findings (written once) and payments recorded (only their void moves). Migration 0239.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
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
import type {
  OutsideLine,
  OutsidePoStatus,
  PaymentMode,
  PaymentStatus,
  SupplierStatus,
  TdsSection,
} from './outside-purchase-rules';
import type { ReceiptLine } from './receiving-rules';
import { commerceBoqImports } from './schema-boqs';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** O-S1: a supplier the business buys from outside the platform; private to it. */
export const commerceOutsideSuppliers = pgTable(
  'commerce_outside_suppliers',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    name: text('name').notNull(),
    gstin: text('gstin'),
    pan: text('pan'),
    udyam: text('udyam'),
    /** The dealer's counter: the business's words, never a person who signs in. */
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    addressLine: text('address_line'),
    city: text('city').notNull(),
    stateCode: text('state_code').notNull(),
    pincode: text('pincode'),
    status: text('status').$type<SupplierStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_outside_suppliers_org_idx').on(t.buyerOrgId, t.status, t.name),
    uniqueIndex('commerce_outside_suppliers_gstin_uq')
      .on(t.buyerOrgId, t.gstin)
      .where(sql`${t.gstin} is not null and ${t.status} = 'active'`),
    check(
      'commerce_outside_suppliers_ck',
      sql`${t.status} in ('active', 'archived') and char_length(${t.name}) between 1 and 200 and (${t.gstin} is null or ${t.gstin} ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$') and (${t.pan} is null or ${t.pan} ~ '^[A-Z]{5}[0-9]{4}[A-Z]$') and (${t.udyam} is null or ${t.udyam} ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$') and (${t.pincode} is null or ${t.pincode} ~ '^[1-9][0-9]{5}$') and ${t.stateCode} ~ '^[0-9]{2}$' and char_length(${t.city}) between 1 and 100 and ${t.version} >= 1`,
    ),
  ],
);
export type OutsideSupplier = typeof commerceOutsideSuppliers.$inferSelect;

/** O-P1 to O-P5: a purchase order to an outside supplier, for one of the business's sites. */
export const commerceOutsidePurchaseOrders = pgTable(
  'commerce_outside_purchase_orders',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => commerceOutsideSuppliers.id),
    procurementContextId: text('procurement_context_id')
      .notNull()
      .references(() => commerceProcurementContexts.id),
    /** O-P2: the BOQ it was raised from. */
    boqImportId: text('boq_import_id').references(() => commerceBoqImports.id),
    status: text('status').$type<OutsidePoStatus>().notNull(),
    /** O-P5: taken at issue; null while a draft (or a draft cancelled). */
    number: text('number'),
    lines: jsonb('lines').$type<OutsideLine[]>().notNull(),
    freightPaise: paise('freight_paise').notNull(),
    freightGstRateBps: integer('freight_gst_rate_bps').notNull(),
    freightGstPaise: paise('freight_gst_paise').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    wantedBy: date('wanted_by', { mode: 'string' }),
    termsNote: text('terms_note'),
    /** O-P4: the approval its issue used up. */
    approvalId: text('approval_id'),
    issuedBy: text('issued_by'),
    issuedAt: ts('issued_at'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    closeReason: text('close_reason'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: ts('cancelled_at'),
    cancelReason: text('cancel_reason'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by').notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_outside_pos_org_idx').on(t.buyerOrgId, t.status, t.updatedAt),
    index('commerce_outside_pos_supplier_idx').on(t.supplierId),
    index('commerce_outside_pos_site_idx').on(t.procurementContextId),
    uniqueIndex('commerce_outside_pos_number_uq')
      .on(t.buyerOrgId, t.number)
      .where(sql`${t.number} is not null`),
    uniqueIndex('commerce_outside_pos_key_uq').on(t.buyerOrgId, t.requestKey),
    check(
      'commerce_outside_pos_ck',
      sql`${t.status} in ('draft', 'issued', 'closed', 'cancelled') and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and ${t.freightPaise} >= 0 and ${t.freightGstRateBps} between 0 and 10000 and ${t.freightGstPaise} >= 0 and ${t.taxablePaise} >= 0 and ${t.gstPaise} >= 0 and ${t.totalPaise} = ${t.taxablePaise} + ${t.gstPaise} + ${t.freightPaise} + ${t.freightGstPaise} and (${t.termsNote} is null or char_length(${t.termsNote}) between 1 and 1000) and (${t.status} in ('issued', 'closed')) <= (${t.number} is not null and ${t.issuedAt} is not null and ${t.issuedBy} is not null) and (${t.status} = 'draft') <= (${t.number} is null) and (${t.status} = 'closed') = (${t.closedAt} is not null) and (${t.closedAt} is null) = (${t.closedBy} is null) and (${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and (${t.cancelledAt} is null) = (${t.cancelledBy} is null) and (${t.cancelReason} is null or char_length(${t.cancelReason}) between 3 and 500) and (${t.closeReason} is null or char_length(${t.closeReason}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type OutsidePurchaseOrder = typeof commerceOutsidePurchaseOrders.$inferSelect;

/** O-P5: a business's next outside order number, per financial year (or one running series). */
export const commerceOutsidePoSeries = pgTable(
  'commerce_outside_po_series',
  {
    buyerOrgId: text('buyer_org_id').notNull(),
    period: text('period').notNull(),
    nextNumber: integer('next_number').notNull(),
  },
  (t) => [primaryKey({ columns: [t.buyerOrgId, t.period] })],
);

/** O-R1: what arrived against an outside order, by line; a correction is a new version. */
export const commerceOutsideReceipts = pgTable(
  'commerce_outside_receipts',
  {
    id: text('id').primaryKey(),
    purchaseOrderId: text('purchase_order_id')
      .notNull()
      .references(() => commerceOutsidePurchaseOrders.id),
    buyerOrgId: text('buyer_org_id').notNull(),
    /** The first version's id; every correction carries it. */
    rootId: text('root_id').notNull(),
    version: integer('version').notNull(),
    supersedesId: text('supersedes_id').references((): AnyPgColumn => commerceOutsideReceipts.id),
    receivedAt: ts('received_at').notNull(),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    /** The dealer's delivery note or challan, and the vehicle: as written on them. */
    deliveryNote: text('delivery_note'),
    vehicleNumber: text('vehicle_number'),
    lines: jsonb('lines').$type<ReceiptLine[]>().notNull(),
    correctionReason: text('correction_reason'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    index('commerce_outside_receipts_po_idx').on(t.purchaseOrderId, t.rootId, t.version),
    uniqueIndex('commerce_outside_receipts_supersedes_uq')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    uniqueIndex('commerce_outside_receipts_key_uq').on(t.buyerOrgId, t.requestKey),
    check(
      'commerce_outside_receipts_ck',
      sql`${t.version} >= 1 and (${t.version} = 1) = (${t.supersedesId} is null) and (${t.version} = 1) = (${t.correctionReason} is null) and (${t.correctionReason} is null or char_length(${t.correctionReason}) between 3 and 500) and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and (${t.deliveryNote} is null or char_length(${t.deliveryNote}) between 1 and 60) and (${t.vehicleNumber} is null or char_length(${t.vehicleNumber}) between 1 and 20)`,
    ),
  ],
);
export type OutsideReceipt = typeof commerceOutsideReceipts.$inferSelect;

/** O-I3: a finding of an outside order's match overridden by the business, for its figures. */
export const commerceOutsideMatchOverrides = pgTable(
  'commerce_outside_match_overrides',
  {
    id: text('id').primaryKey(),
    purchaseOrderId: text('purchase_order_id')
      .notNull()
      .references(() => commerceOutsidePurchaseOrders.id),
    findingKey: text('finding_key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    code: text('code').notNull(),
    reason: text('reason').notNull(),
    decidedBy: text('decided_by').notNull(),
    decidedAt: ts('decided_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_outside_match_overrides_uq').on(
      t.purchaseOrderId,
      t.findingKey,
      t.fingerprint,
    ),
    check(
      'commerce_outside_match_overrides_ck',
      sql`char_length(${t.reason}) between 3 and 500 and char_length(${t.findingKey}) between 1 and 200`,
    ),
  ],
);
export type OutsideMatchOverride = typeof commerceOutsideMatchOverrides.$inferSelect;

/** O-M1: a payment the business made to an outside supplier, recorded; voided, never edited. */
export const commerceOutsidePayments = pgTable(
  'commerce_outside_payments',
  {
    id: text('id').primaryKey(),
    purchaseOrderId: text('purchase_order_id')
      .notNull()
      .references(() => commerceOutsidePurchaseOrders.id),
    buyerOrgId: text('buyer_org_id').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => commerceOutsideSuppliers.id),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    amountPaise: paise('amount_paise').notNull(),
    mode: text('mode').$type<PaymentMode>().notNull(),
    /** The UTR, or the cheque's number. */
    reference: text('reference'),
    tdsSection: text('tds_section').$type<TdsSection>().notNull(),
    tdsPaise: paise('tds_paise').notNull(),
    note: text('note'),
    status: text('status').$type<PaymentStatus>().notNull(),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    voidedBy: text('voided_by'),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    index('commerce_outside_payments_po_idx').on(t.purchaseOrderId),
    index('commerce_outside_payments_supplier_idx').on(t.supplierId, t.paidOn),
    uniqueIndex('commerce_outside_payments_key_uq').on(t.buyerOrgId, t.requestKey),
    check(
      'commerce_outside_payments_ck',
      sql`${t.amountPaise} > 0 and ${t.tdsPaise} >= 0 and ${t.mode} in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'other') and ${t.tdsSection} in ('none', '194Q', '194C', 'other') and (${t.tdsSection} = 'none') = (${t.tdsPaise} = 0) and ${t.status} in ('recorded', 'voided') and (${t.status} = 'voided') = (${t.voidedAt} is not null) and (${t.voidedAt} is null) = (${t.voidedBy} is null) and (${t.voidedAt} is null) = (${t.voidReason} is null) and (${t.voidReason} is null or char_length(${t.voidReason}) between 3 and 500) and (${t.note} is null or char_length(${t.note}) between 1 and 300) and (${t.reference} is null or char_length(${t.reference}) between 1 and 40)`,
    ),
  ],
);
export type OutsidePayment = typeof commerceOutsidePayments.$inferSelect;
