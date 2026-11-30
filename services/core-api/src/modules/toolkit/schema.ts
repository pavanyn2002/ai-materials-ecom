// The toolkit's tables (docs/design/toolkit.md §2): a vendor's own settings, clients, quotes,
// invoices (its copy of what Payments issued on its behalf), payment links and receipts. Every row
// carries the vendor's organisation (K1). Clients' contacts and the accepting person's name and IP
// are personal data (K9): never in audit rows, events or logs.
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
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  InvoiceStatus,
  LinkStatus,
  QuoteStatus,
  ReceiptMethod,
  ReleaseStatus,
  ToolkitUnit,
} from './rules';
import type { DocumentTemplateRef } from './ports';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** A party on an invoice as Payments prints it. */
export interface InvoiceParty {
  name: string;
  gstin: string | null;
  address: string | null;
}

/** A line as stored; amounts in paise as strings (jsonb has no bigint). */
export interface StoredLine {
  lineNo: number;
  description: string;
  sacCode: string;
  quantity: string;
  unit: ToolkitUnit;
  ratePaise: string;
  gstRateBps: number;
  taxablePaise: string;
  gstPaise: string;
}

export const toolkitSettings = pgTable(
  'toolkit_settings',
  {
    orgId: text('org_id').primaryKey(),
    businessName: text('business_name'),
    invoicePrefix: text('invoice_prefix').notNull(),
    paymentTermsDays: integer('payment_terms_days').notNull(),
    quoteValidityDays: integer('quote_validity_days').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'toolkit_settings_ck',
      sql`${t.invoicePrefix} ~ '^[A-Z][A-Z0-9]{0,2}$' and ${t.paymentTermsDays} between 0 and 365 and ${t.quoteValidityDays} between 1 and 365 and (${t.businessName} is null or char_length(${t.businessName}) between 1 and 120)`,
    ),
  ],
);

/** A vendor's running numbers (quotes), taken under the row's lock. */
export const toolkitCounters = pgTable(
  'toolkit_counters',
  {
    orgId: text('org_id').notNull(),
    kind: text('kind').notNull(),
    nextNumber: integer('next_number').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.kind] })],
);

export const toolkitClients = pgTable(
  'toolkit_clients',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    gstin: text('gstin'),
    legalName: text('legal_name'),
    billingAddress: text('billing_address'),
    /** Two letters, as Identity's (`KA`): the place of supply. */
    stateCode: text('state_code'),
    notes: text('notes'),
    archivedAt: ts('archived_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('toolkit_clients_org_idx').on(t.orgId, t.archivedAt, t.name),
    check(
      'toolkit_clients_ck',
      sql`char_length(${t.name}) between 1 and 120 and (${t.gstin} is null) = (${t.legalName} is null) and (${t.billingAddress} is null or char_length(${t.billingAddress}) <= 400) and (${t.notes} is null or char_length(${t.notes}) <= 500) and (${t.stateCode} is null or ${t.stateCode} ~ '^[A-Z]{2}$')`,
    ),
  ],
);

export const toolkitQuotes = pgTable(
  'toolkit_quotes',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    clientId: text('client_id')
      .notNull()
      .references(() => toolkitClients.id),
    number: text('number').notNull(),
    title: text('title').notNull(),
    lines: jsonb('lines').$type<StoredLine[]>().notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    /** Whether the lines carry the vendor's GST (a registered vendor). */
    gstRegistered: boolean('gst_registered').notNull(),
    notes: text('notes'),
    validUntil: date('valid_until', { mode: 'string' }).notNull(),
    status: text('status').$type<QuoteStatus>().notNull(),
    /** K5: SHA-256 of the link's token; null while a draft. */
    shareTokenHash: text('share_token_hash'),
    sentAt: ts('sent_at'),
    firstOpenedAt: ts('first_opened_at'),
    acceptedAt: ts('accepted_at'),
    acceptedName: text('accepted_name'),
    acceptedIp: text('accepted_ip'),
    declinedAt: ts('declined_at'),
    declineReason: text('decline_reason'),
    pdfMediaId: text('pdf_media_id'),
    /**
     * The document template the PDF was printed with (adaptability.md §6.4, A3; 0144): the
     * register's ref; null for the shipped template, a draft, and quotes sent before.
     */
    pdfTemplateRef: jsonb('pdf_template_ref').$type<DocumentTemplateRef>(),
    templateId: text('template_id'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('toolkit_quotes_number_uq').on(t.orgId, t.number),
    uniqueIndex('toolkit_quotes_token_uq').on(t.shareTokenHash),
    index('toolkit_quotes_org_idx').on(t.orgId, t.status, t.createdAt),
    index('toolkit_quotes_client_idx').on(t.clientId),
    check(
      'toolkit_quotes_ck',
      sql`${t.status} in ('draft', 'sent', 'accepted', 'declined') and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 500 and ${t.taxablePaise} >= 0 and ${t.gstPaise} >= 0 and ${t.totalPaise} = ${t.taxablePaise} + ${t.gstPaise} and char_length(${t.title}) between 1 and 120 and (${t.status} = 'draft') = (${t.sentAt} is null) and (${t.status} = 'accepted') = (${t.acceptedAt} is not null) and (${t.status} = 'declined') = (${t.declinedAt} is not null) and (${t.status} <> 'draft' or ${t.shareTokenHash} is null)`,
    ),
    check(
      'toolkit_quotes_pdf_template_ref_ck',
      sql`${t.pdfTemplateRef} is null or (jsonb_typeof(${t.pdfTemplateRef}) = 'object' and ${t.pdfTemplateRef} ->> 'itemId' is not null and ${t.pdfTemplateRef} ->> 'revision' is not null)`,
    ),
  ],
);

export const toolkitInvoices = pgTable(
  'toolkit_invoices',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    clientId: text('client_id')
      .notNull()
      .references(() => toolkitClients.id),
    quoteId: text('quote_id').references(() => toolkitQuotes.id),
    status: text('status').$type<InvoiceStatus>().notNull(),
    title: text('title').notNull(),
    lines: jsonb('lines').$type<StoredLine[]>().notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    cgstPaise: paise('cgst_paise').notNull(),
    sgstPaise: paise('sgst_paise').notNull(),
    igstPaise: paise('igst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    /** The GST state code of the place of supply (the client's state). */
    placeOfSupply: text('place_of_supply').notNull(),
    prefix: text('prefix').notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    /** The vendor's idempotency key for an invoice made without a quote. */
    requestKey: text('request_key'),
    /**
     * The supplier and the buyer as the invoice was asked for: every retry at Payments sends
     * exactly these, so a later edit of the client or the vendor never changes it (K4).
     */
    supplier: jsonb('supplier')
      .$type<InvoiceParty & { gstin: string; address: string }>()
      .notNull(),
    buyer: jsonb('buyer').$type<InvoiceParty>().notNull(),
    paymentsInvoiceId: text('payments_invoice_id'),
    number: text('number'),
    issuedAt: ts('issued_at'),
    pdfMediaId: text('pdf_media_id'),
    creditNoteId: text('credit_note_id'),
    creditNoteNumber: text('credit_note_number'),
    cancelledAt: ts('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('toolkit_invoices_quote_uq')
      .on(t.quoteId)
      .where(sql`${t.quoteId} is not null`),
    uniqueIndex('toolkit_invoices_key_uq')
      .on(t.orgId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('toolkit_invoices_org_idx').on(t.orgId, t.status, t.createdAt),
    index('toolkit_invoices_client_idx').on(t.clientId),
    check(
      'toolkit_invoices_ck',
      sql`${t.status} in ('issuing', 'issued', 'cancelled') and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 500 and ${t.taxablePaise} > 0 and ${t.totalPaise} = ${t.taxablePaise} + ${t.cgstPaise} + ${t.sgstPaise} + ${t.igstPaise} and (${t.status} = 'issuing') = (${t.number} is null) and (${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and ${t.placeOfSupply} ~ '^\\d{2}$'`,
    ),
  ],
);

export const toolkitLinks = pgTable(
  'toolkit_links',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => toolkitInvoices.id),
    amountPaise: paise('amount_paise').notNull(),
    status: text('status').$type<LinkStatus>().notNull(),
    paymentsLinkId: text('payments_link_id'),
    shortUrl: text('short_url'),
    expiresAt: ts('expires_at'),
    failureCode: text('failure_code'),
    holdId: text('hold_id'),
    paidAt: ts('paid_at'),
    releaseStatus: text('release_status').$type<ReleaseStatus>().notNull(),
    releasedAt: ts('released_at'),
    releaseError: text('release_error'),
    /** Payments' hold event named this link: confirmed at Payments before it counts (K8). */
    paidHintAt: ts('paid_hint_at'),
    /** The breakdown the hold is released with, kept the first time and sent again as is. */
    releaseBreakdown: jsonb('release_breakdown').$type<Record<string, unknown>>(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('toolkit_links_hold_uq').on(t.holdId),
    index('toolkit_links_invoice_idx').on(t.invoiceId),
    index('toolkit_links_release_idx').on(t.releaseStatus),
    check(
      'toolkit_links_ck',
      sql`${t.amountPaise} > 0 and ${t.status} in ('creating', 'open', 'failed', 'paid') and ${t.releaseStatus} in ('none', 'due', 'released', 'refund_due', 'refunded') and (${t.status} = 'paid') = (${t.holdId} is not null) and (${t.releaseStatus} = 'none') = (${t.status} <> 'paid')`,
    ),
  ],
);

export const toolkitReceipts = pgTable(
  'toolkit_receipts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => toolkitInvoices.id),
    amountPaise: paise('amount_paise').notNull(),
    method: text('method').$type<ReceiptMethod>().notNull(),
    linkId: text('link_id'),
    reference: text('reference'),
    receivedOn: date('received_on', { mode: 'string' }).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('toolkit_receipts_link_uq')
      .on(t.linkId)
      .where(sql`${t.linkId} is not null`),
    index('toolkit_receipts_invoice_idx').on(t.invoiceId),
    check(
      'toolkit_receipts_ck',
      sql`${t.amountPaise} > 0 and ${t.method} in ('link', 'cash', 'bank', 'upi', 'cheque', 'other') and (${t.method} = 'link') = (${t.linkId} is not null) and (${t.reference} is null or char_length(${t.reference}) <= 64)`,
    ),
  ],
);

export type ToolkitSettings = typeof toolkitSettings.$inferSelect;
export type ToolkitClient = typeof toolkitClients.$inferSelect;
export type ToolkitQuote = typeof toolkitQuotes.$inferSelect;
export type ToolkitInvoice = typeof toolkitInvoices.$inferSelect;
export type ToolkitLink = typeof toolkitLinks.$inferSelect;
export type ToolkitReceipt = typeof toolkitReceipts.$inferSelect;
