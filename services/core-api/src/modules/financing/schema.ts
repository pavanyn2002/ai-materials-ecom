// Financing tables (docs/design/financing.md §2): a customer's applications to a lending partner
// and the disbursals it made for their milestones. No column holds an amount the customer owes
// (F8): the loan is the lender's. The consented fields are named, never stored with their values.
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
import type { KeyFactStatement, LendingProduct } from './lending';
import type { ApplicationStatus, ConsentField, DisbursalStatus, SubjectKind } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const financingApplications = pgTable(
  'financing_applications',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    /** What it finances: a project, or a trade account's purchases (R2-20, its org id). */
    subjectKind: text('subject_kind').$type<SubjectKind>().notNull(),
    subjectId: text('subject_id').notNull(),
    /** A project loan, a trade credit line (R2-20) or a working-capital line (R3-08). */
    product: text('product').$type<LendingProduct>().notNull(),
    amountPaise: paise('amount_paise').notNull(),
    tenureMonths: integer('tenure_months').notNull(),
    provider: text('provider').notNull(),
    /**
     * The provider instance that started it (adaptability.md §8, R3-32): its in-flight calls and
     * webhooks stay with that instance after a switch; null for the environment's default.
     */
    providerInstance: text('provider_instance'),
    /** The lender's reference; null until the lender has the application. */
    partnerRef: text('partner_ref'),
    status: text('status').$type<ApplicationStatus>().notNull(),
    /** F4: the consent recorded before the lender was called, and what it covered. */
    consentVersion: text('consent_version').notNull(),
    consentedAt: ts('consented_at').notNull(),
    consentFields: text('consent_fields').array().$type<ConsentField[]>().notNull(),
    continueUrl: text('continue_url'),
    sanctionedPaise: paise('sanctioned_paise'),
    kfs: jsonb('kfs').$type<KeyFactStatement>(),
    offerExpiresAt: ts('offer_expires_at'),
    kfsAcceptedAt: ts('kfs_accepted_at'),
    kfsVersion: text('kfs_version'),
    declineReason: text('decline_reason'),
    /** When the lender last received the consented data (working-capital-credit.md WC2). */
    sharedAt: ts('shared_at'),
    /** When the sweep last tried a monthly send, sent or not: a failing line waits 6 hours. */
    shareAttemptedAt: ts('share_attempted_at'),
    /** The consent withdrawn: nothing is sent after it (WC2). */
    consentWithdrawnAt: ts('consent_withdrawn_at'),
    /** When the lender was told of the withdrawal; the sweep tells it if the first try failed. */
    consentNoticeAt: ts('consent_notice_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('financing_applications_subject_idx').on(t.subjectKind, t.subjectId, t.createdAt),
    index('financing_applications_customer_idx').on(t.customerId, t.createdAt),
    // The sweep's monthly sends and withdrawal notices (working-capital-credit.md WC2).
    index('financing_applications_share_idx').on(t.product, t.status, t.sharedAt),
    uniqueIndex('financing_applications_partner_uq')
      .on(t.provider, t.partnerRef)
      .where(sql`${t.partnerRef} is not null`),
    // One open application per subject (financing.md §5, FINANCING_OPEN).
    uniqueIndex('financing_applications_open_uq')
      .on(t.subjectKind, t.subjectId)
      .where(sql`${t.status} in ('submitted', 'approved', 'accepted')`),
    // Its approval is the lender's: an amount, a KFS and an expiry together, never above the ask.
    check(
      'financing_applications_ck',
      sql`${t.amountPaise} > 0 and ${t.tenureMonths} between 1 and 360
        and (${t.sanctionedPaise} is null) = (${t.kfs} is null)
        and (${t.sanctionedPaise} is null or ${t.sanctionedPaise} between 1 and ${t.amountPaise})
        and (${t.status} not in ('approved', 'accepted') or ${t.kfs} is not null)
        and (${t.status} <> 'accepted' or ${t.kfsAcceptedAt} is not null)`,
    ),
  ],
);

export const financingDisbursals = pgTable(
  'financing_disbursals',
  {
    id: text('id').primaryKey(),
    applicationId: text('application_id')
      .notNull()
      .references(() => financingApplications.id),
    /** The milestone it pays (R2-18), with its hold; null for a trade credit drawdown. */
    milestoneId: text('milestone_id'),
    /** The checkout a trade credit line pays (R2-20): every share's hold of its one intent. */
    checkoutId: text('checkout_id'),
    intentId: text('intent_id').notNull().unique(),
    holdId: text('hold_id'),
    amountPaise: paise('amount_paise').notNull(),
    status: text('status').$type<DisbursalStatus>().notNull(),
    partnerDisbursalRef: text('partner_disbursal_ref'),
    failureReason: text('failure_reason'),
    /** When the lender was last asked; the job asks again 15 minutes on until it answers. */
    askedAt: ts('asked_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('financing_disbursals_application_idx').on(t.applicationId, t.status),
    uniqueIndex('financing_disbursals_hold_uq').on(t.holdId),
    // The lender's own reference, once it gave one.
    uniqueIndex('financing_disbursals_ref_uq')
      .on(t.partnerDisbursalRef)
      .where(sql`${t.partnerDisbursalRef} is not null`),
    index('financing_disbursals_unasked_idx')
      .on(t.status, t.askedAt)
      .where(sql`${t.partnerDisbursalRef} is null`),
    uniqueIndex('financing_disbursals_checkout_uq')
      .on(t.checkoutId)
      .where(sql`${t.checkoutId} is not null`),
    // A milestone's disbursal with its hold, or a checkout's drawdown: one or the other.
    check(
      'financing_disbursals_ck',
      sql`${t.amountPaise} > 0 and (${t.milestoneId} is null) <> (${t.checkoutId} is null) and (${t.milestoneId} is null) = (${t.holdId} is null)`,
    ),
  ],
);

export type Application = typeof financingApplications.$inferSelect;
export type Disbursal = typeof financingDisbursals.$inferSelect;
