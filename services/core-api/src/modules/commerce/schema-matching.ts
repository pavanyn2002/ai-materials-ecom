// Invoice matching (docs/design/invoice-matching.md §3; plan TD-15): a supplier's own invoices,
// credit notes and a dealer's quotations as people recorded and confirmed them, with the AI's
// reading of each kept as its evidence; each seller order's latest match with its findings; and the
// overrides decided on them. Migration 0189.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { MatchStatus, OverrideSide, Remedy, StoredFinding } from './invoice-match-rules';
import { materialsOrders } from './schema';
import { commerceOutsidePurchaseOrders } from './schema-outside-purchases';
import type {
  DocumentDraft,
  DocumentKind,
  DocumentStatus,
  KeptLine,
  RecordingSide,
} from './supplier-document-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** M6, M9: a supplier's invoice or credit note on an order, or a dealer's quotation. */
export const commerceSupplierDocuments = pgTable(
  'commerce_supplier_documents',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<DocumentKind>().notNull(),
    /** Null for a quotation, and for an outside order's document. */
    orderId: text('order_id').references(() => materialsOrders.id),
    /** FG-23 (off-platform-purchases.md O-I1): an outside order's invoice or credit note. */
    outsidePoId: text('outside_po_id').references(() => commerceOutsidePurchaseOrders.id),
    buyerOrgId: text('buyer_org_id').notNull(),
    /** Null for a quotation from a supplier not on the platform. */
    sellerOrgId: text('seller_org_id'),
    recordedSide: text('recorded_side').$type<RecordingSide>().notNull(),
    /** A credit note's invoice among the order's captured ones. */
    againstId: text('against_id').references((): AnyPgColumn => commerceSupplierDocuments.id),
    number: text('number').notNull(),
    numberKey: text('number_key').notNull(),
    issuedOn: date('issued_on', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }),
    supplierGstin: text('supplier_gstin'),
    supplierName: text('supplier_name'),
    lines: jsonb('lines').$type<KeptLine[]>().notNull(),
    /** Null: the document states no freight. */
    freightPaise: bigint('freight_paise', { mode: 'bigint' }),
    freightGstPaise: bigint('freight_gst_paise', { mode: 'bigint' }),
    roundOffPaise: bigint('round_off_paise', { mode: 'bigint' }).notNull(),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
    /** The document itself: a `supplier_invoice` upload of the recording side. */
    fileId: text('file_id').notNull(),
    /** M9: the reading it began as, its draft and evidence, the fields kept as drafted. */
    extractionId: text('extraction_id'),
    aiModel: text('ai_model'),
    aiPromptVersion: text('ai_prompt_version'),
    aiFields: text('ai_fields').array(),
    evidence: jsonb('evidence').$type<DocumentDraft>(),
    status: text('status').$type<DocumentStatus>().notNull(),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    confirmedBy: text('confirmed_by'),
    confirmedAt: ts('confirmed_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawnAt: ts('withdrawn_at'),
    withdrawReason: text('withdraw_reason'),
    requestKey: text('request_key'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // M6: one live number per order and kind.
    uniqueIndex('commerce_supplier_documents_number_uq')
      .on(t.orderId, t.kind, t.numberKey)
      .where(sql`${t.status} <> 'withdrawn' and ${t.orderId} is not null`),
    uniqueIndex('commerce_supplier_documents_extraction_uq')
      .on(t.extractionId)
      .where(sql`${t.extractionId} is not null`),
    // O-I1: one live number per outside order and kind.
    uniqueIndex('commerce_supplier_documents_outside_number_uq')
      .on(t.outsidePoId, t.kind, t.numberKey)
      .where(sql`${t.status} <> 'withdrawn' and ${t.outsidePoId} is not null`),
    index('commerce_supplier_documents_order_idx').on(t.orderId),
    index('commerce_supplier_documents_outside_idx')
      .on(t.outsidePoId)
      .where(sql`${t.outsidePoId} is not null`),
    // M8: a supplier's numbers across its orders.
    index('commerce_supplier_documents_seller_number_idx').on(t.sellerOrgId, t.numberKey),
    index('commerce_supplier_documents_buyer_idx').on(t.buyerOrgId, t.kind, t.recordedAt),
    check(
      'commerce_supplier_documents_ck',
      sql`${t.kind} in ('invoice', 'credit_note', 'quotation') and ${t.status} in ('draft', 'confirmed', 'withdrawn') and ${t.recordedSide} in ('buyer', 'supplier') and (${t.kind} = 'quotation') = (${t.orderId} is null and ${t.outsidePoId} is null) and (${t.orderId} is null or ${t.outsidePoId} is null) and (${t.kind} = 'quotation' or ${t.sellerOrgId} is not null or ${t.outsidePoId} is not null) and (${t.againstId} is null or ${t.kind} = 'credit_note') and char_length(${t.number}) between 1 and 40 and char_length(${t.numberKey}) between 1 and 40 and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 100 and ${t.roundOffPaise} between -100 and 100 and ${t.totalPaise} >= 0 and (${t.freightPaise} is null or ${t.freightPaise} >= 0) and (${t.freightGstPaise} is null or ${t.freightPaise} is not null) and (${t.supplierName} is null or char_length(${t.supplierName}) <= 200) and (${t.validUntil} is null or ${t.kind} = 'quotation') and (${t.extractionId} is null) = (${t.aiModel} is null) and (${t.extractionId} is null) = (${t.aiPromptVersion} is null) and (${t.status} = 'draft') = (${t.confirmedAt} is null and ${t.withdrawnAt} is null) and (${t.confirmedAt} is null) = (${t.confirmedBy} is null) and (${t.withdrawnAt} is null) = (${t.withdrawnBy} is null) and (${t.status} = 'withdrawn') = (${t.withdrawnAt} is not null) and (${t.withdrawnAt} is null) = (${t.withdrawReason} is null) and (${t.withdrawReason} is null or char_length(${t.withdrawReason}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type SupplierDocument = typeof commerceSupplierDocuments.$inferSelect;

/** M9: the AI's reading of one file, kept as the evidence a document may be recorded from. */
export const commerceDocumentExtractions = pgTable(
  'commerce_document_extractions',
  {
    id: text('id').primaryKey(),
    /** The organisation that asked (the supplier's, or the business's). */
    orgId: text('org_id').notNull(),
    side: text('side').$type<RecordingSide>().notNull(),
    kind: text('kind').$type<DocumentKind>().notNull(),
    /** The order it was read for; null for a quotation and for an outside order's. */
    orderId: text('order_id').references(() => materialsOrders.id),
    /** FG-23: the outside order it was read for. */
    outsidePoId: text('outside_po_id').references(() => commerceOutsidePurchaseOrders.id),
    fileId: text('file_id').notNull(),
    aiCallId: text('ai_call_id').notNull(),
    aiModel: text('ai_model').notNull(),
    aiPromptVersion: text('ai_prompt_version').notNull(),
    draft: jsonb('draft').$type<DocumentDraft>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_document_extractions_call_uq').on(t.aiCallId),
    index('commerce_document_extractions_file_idx').on(t.fileId),
    check(
      'commerce_document_extractions_ck',
      sql`${t.kind} in ('invoice', 'credit_note', 'quotation') and ${t.side} in ('buyer', 'supplier') and (${t.kind} = 'quotation') = (${t.orderId} is null and ${t.outsidePoId} is null) and (${t.orderId} is null or ${t.outsidePoId} is null) and jsonb_typeof(${t.draft}) = 'object'`,
    ),
  ],
);
export type DocumentExtraction = typeof commerceDocumentExtractions.$inferSelect;

/** M12: each seller order's latest match. */
export const commerceInvoiceMatches = pgTable(
  'commerce_invoice_matches',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    status: text('status').$type<MatchStatus>().notNull(),
    findings: jsonb('findings').$type<StoredFinding[]>().notNull(),
    holdsPayout: boolean('holds_payout').notNull(),
    remedy: text('remedy').$type<Remedy>().notNull(),
    checkedAt: ts('checked_at').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_invoice_matches_checked_idx').on(t.checkedAt),
    index('commerce_invoice_matches_holds_idx')
      .on(t.orderId)
      .where(sql`${t.holdsPayout}`),
    check(
      'commerce_invoice_matches_ck',
      sql`${t.status} in ('not_applicable', 'awaiting_documents', 'awaiting_receipt', 'matched', 'exceptions') and ${t.remedy} in ('none', 'hold_payout', 'refund_investigation') and ${t.holdsPayout} = (${t.remedy} = 'hold_payout') and jsonb_typeof(${t.findings}) = 'array' and ${t.version} >= 1`,
    ),
  ],
);
export type InvoiceMatchRow = typeof commerceInvoiceMatches.$inferSelect;

/** M11: an override of one finding for the figures it was decided on; written once. */
export const commerceMatchOverrides = pgTable(
  'commerce_match_overrides',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    findingKey: text('finding_key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    code: text('code').notNull(),
    side: text('side').$type<OverrideSide>().notNull(),
    reason: text('reason').notNull(),
    decidedBy: text('decided_by').notNull(),
    decidedAt: ts('decided_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_match_overrides_finding_uq').on(t.orderId, t.findingKey, t.fingerprint),
    check(
      'commerce_match_overrides_ck',
      sql`${t.side} in ('ops', 'buyer') and char_length(${t.reason}) between 3 and 500 and char_length(${t.findingKey}) between 1 and 200`,
    ),
  ],
);
export type MatchOverride = typeof commerceMatchOverrides.$inferSelect;
