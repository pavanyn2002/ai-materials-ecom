// Invoice discounting's tables (docs/design/lender-financing.md §2, TX-05; migration 0208): a
// business's consents to share with a lender, each for one purpose, lender and invoice, with its
// end and revocation (L1, L3); and its requests to discount an invoice. No column holds what the
// supplier owes the lender (the KFS names the advance; the loan is the lender's). The consented
// fields are named, never stored with the values sent.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { InvoiceKfs } from './invoice-lender';
import type { InvoiceConsentField, InvoiceRequestStatus, ReceivableState } from './invoice-rules';
import type { MilestoneConsentField } from './milestone-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const financingConsents = pgTable(
  'financing_consents',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    /** The owner who consented. */
    givenBy: text('given_by').notNull(),
    /** TP-09 adds `milestone_discounting` (milestone-discounting.md MD4). */
    purpose: text('purpose').$type<'invoice_discounting' | 'milestone_discounting'>().notNull(),
    /** The lender's adapter key: the consent is to that lender only. */
    provider: text('provider').notNull(),
    subjectKind: text('subject_kind').$type<'order' | 'milestone'>().notNull(),
    subjectId: text('subject_id').notNull(),
    fields: text('fields')
      .array()
      .$type<(InvoiceConsentField | MilestoneConsentField)[]>()
      .notNull(),
    /** The consent text's version. */
    consentVersion: text('consent_version').notNull(),
    givenAt: ts('given_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    revokedBy: text('revoked_by'),
    /** When the lender was told it ended or was revoked; the sweep retries until it is. */
    lenderNotifiedAt: ts('lender_notified_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('financing_consents_org_idx').on(t.orgId, t.givenAt),
    index('financing_consents_given_by_idx').on(t.givenBy),
    index('financing_consents_subject_idx').on(t.subjectKind, t.subjectId),
    // The sweep: consents ended or revoked whose lender has not been told.
    index('financing_consents_notice_idx')
      .on(t.expiresAt)
      .where(sql`${t.lenderNotifiedAt} is null`),
    check(
      'financing_consents_ck',
      sql`((${t.purpose} = 'invoice_discounting' and ${t.subjectKind} = 'order')
          or (${t.purpose} = 'milestone_discounting' and ${t.subjectKind} = 'milestone'))
        and ${t.expiresAt} > ${t.givenAt} and cardinality(${t.fields}) between 1 and 10
        and (${t.revokedAt} is null) = (${t.revokedBy} is null)
        and (${t.revokedAt} is null or ${t.revokedAt} >= ${t.givenAt}) and ${t.version} >= 1`,
    ),
  ],
);

export const financingInvoiceRequests = pgTable(
  'financing_invoice_requests',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    /**
     * TP-09 (milestone-discounting.md §2, U1): what is offered, a seller order's invoice or a
     * contractor's project milestone; exactly one of the two ids is set.
     */
    subjectKind: text('subject_kind').$type<'order' | 'milestone'>().notNull().default('order'),
    /** The seller order whose invoice is offered. */
    orderId: text('order_id'),
    /** The project milestone offered (a milestone's label, amount and release in the columns below). */
    milestoneId: text('milestone_id'),
    consentId: text('consent_id')
      .notNull()
      .references(() => financingConsents.id),
    provider: text('provider').notNull(),
    /** The lender's reference; null until the lender has the request. */
    partnerRef: text('partner_ref'),
    status: text('status').$type<InvoiceRequestStatus>().notNull(),
    /** What was shared, frozen at the request (§4). */
    invoiceNumber: text('invoice_number').notNull(),
    invoicePaise: bigint('invoice_paise', { mode: 'bigint' }).notNull(),
    /** The invoice's date: the order was dispatched with it. */
    invoicedAt: ts('invoiced_at').notNull(),
    expectedReleaseAt: ts('expected_release_at').notNull(),
    requestedBy: text('requested_by').notNull(),
    continueUrl: text('continue_url'),
    kfs: jsonb('kfs').$type<InvoiceKfs>(),
    offerExpiresAt: ts('offer_expires_at'),
    /** L4: when an owner was first shown the KFS. */
    kfsShownAt: ts('kfs_shown_at'),
    kfsAcceptedAt: ts('kfs_accepted_at'),
    kfsVersion: text('kfs_version'),
    acceptedBy: text('accepted_by'),
    /** When the lender was told of the acceptance; the sweep retries until it is. */
    acceptanceSentAt: ts('acceptance_sent_at'),
    declineReason: text('decline_reason'),
    disbursedAt: ts('disbursed_at'),
    partnerDisbursalRef: text('partner_disbursal_ref'),
    closedAt: ts('closed_at'),
    /** The invoice's payment as last sent to the lender under the consent (§4). */
    sharedState: text('shared_state').$type<ReceivableState>(),
    sharedAt: ts('shared_at'),
    /** When the sweep last tried an update, sent or not: a failing one waits 6 hours. */
    shareAttemptedAt: ts('share_attempted_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('financing_invoice_requests_org_idx').on(t.orgId, t.createdAt),
    index('financing_invoice_requests_status_idx').on(t.status, t.updatedAt),
    index('financing_invoice_requests_consent_idx').on(t.consentId),
    // E8: one open request per invoice.
    uniqueIndex('financing_invoice_requests_open_uq')
      .on(t.orderId)
      .where(sql`${t.status} in ('submitted', 'approved', 'accepted', 'disbursed')`),
    // MD3: one open request per milestone.
    uniqueIndex('financing_invoice_requests_open_milestone_uq')
      .on(t.milestoneId)
      .where(sql`${t.status} in ('submitted', 'approved', 'accepted', 'disbursed')`),
    check(
      'financing_invoice_requests_subject_ck',
      sql`(${t.subjectKind} = 'order' and ${t.orderId} is not null and ${t.milestoneId} is null)
        or (${t.subjectKind} = 'milestone' and ${t.milestoneId} is not null and ${t.orderId} is null)`,
    ),
    uniqueIndex('financing_invoice_requests_partner_uq')
      .on(t.provider, t.partnerRef)
      .where(sql`${t.partnerRef} is not null`),
    check(
      'financing_invoice_requests_ck',
      sql`${t.status} in ('submitted', 'approved', 'accepted', 'disbursed', 'closed', 'declined', 'withdrawn', 'expired')
        and ${t.invoicePaise} > 0 and ${t.version} >= 1
        and (${t.kfs} is null) = (${t.offerExpiresAt} is null)
        and (${t.status} not in ('approved', 'accepted', 'disbursed', 'closed') or ${t.kfs} is not null)
        and (${t.status} not in ('accepted', 'disbursed', 'closed') or (${t.kfsAcceptedAt} is not null and ${t.kfsShownAt} is not null and ${t.acceptedBy} is not null))
        and (${t.status} not in ('disbursed', 'closed') or ${t.disbursedAt} is not null)
        and (${t.status} <> 'closed' or ${t.closedAt} is not null)
        and (${t.sharedState} is null or ${t.sharedState} in ('held', 'released', 'claimed', 'returning', 'refunded'))`,
    ),
  ],
);

export type FinancingConsent = typeof financingConsents.$inferSelect;
export type InvoiceRequest = typeof financingInvoiceRequests.$inferSelect;
