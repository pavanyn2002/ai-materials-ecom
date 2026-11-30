// A business's purchase approvals (docs/design/purchasing.md §8, P10 to P13; plan TD-05): its
// policy, one row a version, written once and never changed (the latest is in force), and the
// requests to approve a purchase before it is placed: what exactly was asked for (the placement
// and its digest), who asked, who decided and as what, and the one checkout an approval let
// through. A request holds no stock and no price: it only says a member with the authority agreed
// to this purchase. Notes are members' own words, never logged (audit rows carry ids and counts).
import { sql } from 'drizzle-orm';
import {
  bigint,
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
  ApprovalSubjectKind,
  Placement,
  PurchaseApprovalStatus,
  PurchasePolicyBody,
} from './purchase-approval-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commercePurchasePolicies = pgTable(
  'commerce_purchase_policies',
  {
    /** The business whose purchases it governs (P1). */
    buyerOrgId: text('buyer_org_id').notNull(),
    /** 1, 2, …: the highest is in force. */
    version: integer('version').notNull(),
    body: jsonb('body').$type<PurchasePolicyBody>().notNull(),
    savedBy: text('saved_by').notNull(),
    savedAt: ts('saved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.buyerOrgId, t.version] }),
    check(
      'commerce_purchase_policies_ck',
      sql`${t.version} >= 1 and jsonb_typeof(${t.body}) = 'object' and octet_length(${t.body}::text) <= 32768`,
    ),
  ],
);

export type PurchasePolicy = typeof commercePurchasePolicies.$inferSelect;

export const commercePurchaseApprovals = pgTable(
  'commerce_purchase_approvals',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    /** What it is about: a saved purchase at one revision, or an RFQ's chosen bids. */
    subjectKind: text('subject_kind').$type<ApprovalSubjectKind>().notNull(),
    subjectId: text('subject_id').notNull(),
    subjectRevision: integer('subject_revision'),
    /** The request's digest: asking again for the same thing answers the same request. */
    stamp: text('stamp').notNull(),
    /** What was asked for: the site, how it is paid, each product's seller, units and amount. */
    snapshot: jsonb('snapshot').$type<Placement>().notNull(),
    /** Its goods before GST: what the policy's amounts and limits were read against. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** The business's site it is for; null when it names none. */
    procurementContextId: text('procurement_context_id'),
    /** The policy in force when it was asked. */
    policyVersion: integer('policy_version').notNull(),
    status: text('status').$type<PurchaseApprovalStatus>().notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    /** The requester's words to whoever decides. */
    note: text('note'),
    /** When it stops standing, approved or not (P11). */
    expiresAt: ts('expires_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** By what authority it was decided: an owner's role, or the policy's naming (P10). */
    decidedAs: text('decided_as').$type<'owner' | 'delegate'>(),
    decisionNote: text('decision_note'),
    /** The checkout it let through; null again if that checkout lapsed unpaid. */
    usedCheckoutId: text('used_checkout_id'),
    usedAt: ts('used_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_purchase_approvals_org_idx').on(t.buyerOrgId, t.status, t.requestedAt),
    // One request in play at a time for a subject.
    uniqueIndex('commerce_purchase_approvals_live_uq')
      .on(t.subjectKind, t.subjectId)
      .where(sql`${t.status} in ('pending', 'approved')`),
    index('commerce_purchase_approvals_checkout_idx')
      .on(t.usedCheckoutId)
      .where(sql`${t.usedCheckoutId} is not null`),
    foreignKey({
      name: 'commerce_purchase_approvals_policy_fk',
      columns: [t.buyerOrgId, t.policyVersion],
      foreignColumns: [commercePurchasePolicies.buyerOrgId, commercePurchasePolicies.version],
    }),
    check(
      'commerce_purchase_approvals_ck',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'withdrawn', 'stale', 'expired', 'used') and ${t.subjectKind} in ('saved_purchase', 'rfq', 'call_off', 'outside_po') and (${t.subjectKind} = 'saved_purchase') = (${t.subjectRevision} is not null) and (${t.subjectRevision} is null or ${t.subjectRevision} >= 1) and ${t.stamp} ~ '^[0-9a-f]{64}$' and jsonb_typeof(${t.snapshot}) = 'object' and ${t.amountPaise} >= 0 and ${t.version} >= 1 and ${t.expiresAt} > ${t.requestedAt} and (${t.note} is null or char_length(${t.note}) between 1 and 300) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 1 and 300) and ((${t.decidedBy} is null) = (${t.decidedAt} is null)) and ((${t.decidedBy} is null) = (${t.decidedAs} is null)) and (${t.decidedAs} is null or ${t.decidedAs} in ('owner', 'delegate')) and (${t.status} not in ('approved', 'rejected', 'used') or ${t.decidedBy} is not null) and (${t.status} <> 'pending' or ${t.decidedBy} is null) and ((${t.status} = 'used') = (${t.usedCheckoutId} is not null)) and ((${t.usedCheckoutId} is null) = (${t.usedAt} is null))`,
    ),
  ],
);

export type PurchaseApproval = typeof commercePurchaseApprovals.$inferSelect;
