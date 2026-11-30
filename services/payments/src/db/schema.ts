// Payments & Ledger schema (docs/design/payments-ledger.md §3). Amounts are integer paise in
// bigint columns. Journal entries and postings are immutable and every entry sums to zero;
// both are enforced by triggers in migration 0001 (ADR-0009).
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { LevyAmountJson, LineLevyJson } from '../invoices/levies';

export { auditLog } from '@platform/db-kit';
export { consumedEvents, outboxEvents } from '@platform/outbox';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type AccountType = 'asset' | 'liability' | 'revenue' | 'expense';
export type PartyKind = 'customer' | 'vendor' | 'seller';

export const ledgerAccounts = pgTable('ledger_accounts', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  type: text('type').$type<AccountType>().notNull(),
  normalBalance: text('normal_balance').$type<'debit' | 'credit'>().notNull(),
  /** Party kinds a posting may name; empty means the account takes no party. */
  partyKinds: text('party_kinds').array().$type<PartyKind[]>().notNull(),
  active: boolean('active').notNull().default(true),
  chartVersion: integer('chart_version').notNull(),
});

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: text('id').primaryKey(),
    /** Unique per business operation; a replay returns the original entry. */
    idempotencyKey: text('idempotency_key').notNull().unique(),
    /** Hash of the request, so a replay with different content is refused. */
    requestHash: text('request_hash').notNull(),
    kind: text('kind').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    effectiveAt: ts('effective_at').notNull(),
    description: text('description').notNull(),
    reversesEntryId: text('reverses_entry_id'),
    createdBy: text('created_by').notNull(),
    requestId: text('request_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('journal_entries_source_idx').on(t.sourceType, t.sourceId),
    // An entry can be reversed once; NULLs (entries that reverse nothing) do not collide.
    uniqueIndex('journal_entries_reverses_uq').on(t.reversesEntryId),
  ],
);

export const postings = pgTable(
  'postings',
  {
    id: text('id').primaryKey(),
    entryId: text('entry_id')
      .notNull()
      .references(() => journalEntries.id),
    accountCode: text('account_code')
      .notNull()
      .references(() => ledgerAccounts.code),
    /** The customer, vendor or seller this line is about (usr_ or org_ id). */
    partyRef: text('party_ref'),
    /** Signed: positive is a debit, negative is a credit. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    lineRole: text('line_role').notNull(),
    effectiveAt: ts('effective_at').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('postings_entry_idx').on(t.entryId),
    index('postings_account_party_idx').on(t.accountCode, t.partyRef, t.effectiveAt),
  ],
);

/** Manual entries need two people: one proposes, a different one approves (maker-checker). */
/** A manual entry's states: a second person approves or rejects it (R3-42 types responses). */
export const MANUAL_ENTRY_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ManualEntryStatus = (typeof MANUAL_ENTRY_STATUSES)[number];

export const manualEntries = pgTable('manual_entries', {
  id: text('id').primaryKey(),
  kind: text('kind').$type<'adjustment' | 'tax_remittance' | 'reversal' | 'write_off'>().notNull(),
  description: text('description').notNull(),
  lines: jsonb('lines')
    .$type<{ account: string; partyRef?: string; amountPaise: string; role: string }[]>()
    .notNull(),
  reversesEntryId: text('reverses_entry_id'),
  effectiveAt: ts('effective_at').notNull(),
  status: text('status').$type<ManualEntryStatus>().notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
  decidedBy: text('decided_by'),
  decidedAt: ts('decided_at'),
  decisionNote: text('decision_note'),
  entryId: text('entry_id'),
});

/**
 * `payment_link`: an off-platform client paid an onboarded vendor's link (compliance §5.2).
 * `enquiry_booking`: a booking on an enquiry line, released after its event or refunded by the
 * line's cancellation rule on the same release and refund paths (adaptability.md §5.2, D-ADAPT-8).
 * `inspection`: a project's inspection fee, the customer's until the inspection is done, then
 * earned as {Brand}'s own revenue (`earn`), or refunded (inspection-fees.md IF3, TF-13).
 * `design_fee`: a designer's fee milestone, released to the designer business on the customer's
 * word or on time, or refunded by the designer (design-fees-escrow.md, TP-03).
 */
export type HoldPurpose =
  | 'order'
  | 'milestone'
  | 'quick_job'
  | 'payment_link'
  | 'enquiry_booking'
  | 'inspection'
  | 'design_fee';
/**
 * `pa`: the aggregator's escrow. `escrow_bank`: a project's sub-account at the escrow bank.
 * `supplier_credit` (supplier-credit.md D1, TD-17): the supplier's own credit; the hold holds no
 * money and posts nothing, so its invoice, credit notes, disputes and release work as any order's.
 */
export type HoldCustody = 'pa' | 'escrow_bank' | 'supplier_credit';
export type HoldStatus =
  'requested' | 'held' | 'releasing' | 'released' | 'refunding' | 'refunded' | 'void';

/** Money captured for one order or milestone, held at the aggregator until released or refunded. */
export const holds = pgTable(
  'holds',
  {
    id: text('id').primaryKey(),
    customerRef: text('customer_ref').notNull(),
    purpose: text('purpose').$type<HoldPurpose>().notNull(),
    purposeRef: text('purpose_ref').notNull(),
    /** The requested amount until capture, then the captured amount. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /**
     * Refunds requested, awaiting approval, instructed or completed; failed ones are removed. It
     * includes {Brand}'s contribution returned with them, so `amount - refunded` is what is left.
     */
    refundedPaise: bigint('refunded_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * What {Brand} paid into the hold for a promotion (promotions.md §5): the customer paid the
     * amount less this. Refunds return it to {Brand}, never to the customer (P5).
     */
    contributionPaise: bigint('contribution_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** The part of `refunded_paise` that went back to {Brand}. */
    contributionReturnedPaise: bigint('contribution_returned_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * What part releases paid out of the hold while it stays `held` (money-edges.md M1, FG-12):
     * the accepted part of an order released while the rest stays disputed. What is left to
     * release or refund is `amount - refunded - released_in_parts`.
     */
    releasedInPartsPaise: bigint('released_in_parts_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    status: text('status').$type<HoldStatus>().notNull(),
    paymentIntentId: text('payment_intent_id').notNull(),
    /** A summary of `hold_disputes`, rewritten with its rows: true while any dispute is open. */
    disputed: boolean('disputed').notNull().default(false),
    /** The newest open dispute's reference, or null. */
    disputeRef: text('dispute_ref'),
    autoReleaseAt: ts('auto_release_at'),
    /** The breakdown the auto-release job will use, as wire JSON (amounts in paise strings). */
    scheduledBreakdown: jsonb('scheduled_breakdown').$type<Record<string, string>>(),
    /** Why the last auto-release attempt failed; the job skips the hold until rescheduled. */
    autoReleaseError: text('auto_release_error'),
    heldAt: ts('held_at'),
    releasedAt: ts('released_at'),
    refundedAt: ts('refunded_at'),
    voidedAt: ts('voided_at'),
    /**
     * Where the money sits (bank-escrow.md EB1): `pa`, the aggregator's escrow; `escrow_bank`, a
     * project's sub-account at the escrow bank (D11, D25). Fixed when the hold is opened.
     */
    custody: text('custody').$type<HoldCustody>().notNull().default('pa'),
    version: integer('version').notNull().default(0),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('holds_customer_idx').on(t.customerRef, t.status),
    index('holds_purpose_idx').on(t.purposeRef),
    // A split intent funds every hold that names it (marketplace-orders.md §6).
    index('holds_intent_idx').on(t.paymentIntentId),
    // I5: a hold never refunds more than it holds; the customer pays at least a paisa of it, and
    // only {Brand}'s own contribution goes back to {Brand} (promotions.md P2, P5).
    check('holds_amounts_ck', sql`amount_paise > 0 and refunded_paise between 0 and amount_paise`),
    check('holds_custody_ck', sql`custody in ('pa', 'escrow_bank', 'supplier_credit')`),
    // M1: parts released and refunds together never take more than the hold holds.
    check(
      'holds_parts_ck',
      sql`released_in_parts_paise >= 0 and refunded_paise + released_in_parts_paise <= amount_paise`,
    ),
    check(
      'holds_contribution_ck',
      sql`contribution_paise between 0 and amount_paise - 1
        and contribution_returned_paise between 0 and contribution_paise
        and refunded_paise - contribution_returned_paise <= amount_paise - contribution_paise`,
    ),
  ],
);

/**
 * One party's freeze on a hold (payments-ledger.md §4.1): while any row is open, nothing releases
 * the hold. Only the party that opened it, or Finance, clears it, so one party cannot undo
 * another's (R1-52).
 */
export const holdDisputes = pgTable(
  'hold_disputes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    holdId: text('hold_id').notNull(),
    disputeRef: text('dispute_ref').notNull(),
    /** The actor ref that opened it: a service's client id, or a staff user id. */
    openedBy: text('opened_by').notNull(),
    openedAt: ts('opened_at').notNull(),
    clearedBy: text('cleared_by'),
    clearedAt: ts('cleared_at'),
  },
  (t) => [
    // One open dispute per party and reference; a cleared one can be raised again.
    uniqueIndex('hold_disputes_open_uq')
      .on(t.holdId, t.openedBy, t.disputeRef)
      .where(sql`${t.clearedAt} is null`),
    index('hold_disputes_hold_idx').on(t.holdId),
  ],
);

export type IntentStatus = 'created' | 'captured' | 'expired';

export const paymentIntents = pgTable(
  'payment_intents',
  {
    id: text('id').primaryKey(),
    customerRef: text('customer_ref').notNull(),
    holdId: text('hold_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    capturedPaise: bigint('captured_paise', { mode: 'bigint' }),
    status: text('status').$type<IntentStatus>().notNull(),
    provider: text('provider').notNull(),
    /**
     * The payments aggregator instance the order was made at (adaptability.md §8, R3-33): the
     * capture, its holds' refunds and payouts and its virtual account stay there. Null is the
     * environment's aggregator (PAYMENTS_PROVIDER), as every intent made before, and every bank
     * escrow deposit (whose bank is its project account's).
     */
    providerInstance: text('provider_instance'),
    providerOrderRef: text('provider_order_ref').notNull().unique(),
    providerPaymentRef: text('provider_payment_ref'),
    /** What the client needs to open the aggregator's checkout; replayed on a retried request. */
    checkout: jsonb('checkout').$type<Record<string, unknown>>().notNull(),
    method: text('method'),
    /**
     * How the customer pays: the aggregator's checkout, a bank transfer (bank-transfers.md), or a
     * deposit into the project's escrow sub-account at the bank (bank-escrow.md).
     */
    methodRequested: text('method_requested')
      .$type<'checkout' | 'bank_transfer' | 'bank_escrow' | 'supplier_credit'>()
      .notNull()
      .default('checkout'),
    /** A bank-transfer intent: the credits so far (B2). */
    paidPaise: bigint('paid_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** When its virtual account was closed at the aggregator. */
    vaClosedAt: ts('va_closed_at'),
    /** A no-cost EMI checkout's plan: the order is paid by it only (financing.md F3). */
    emiPlan: jsonb('emi_plan').$type<{ tenureMonths: number; issuer?: string }>(),
    /** The aggregator's offer the capture used, as it reported it (financing.md §4). */
    offerRef: text('offer_ref'),
    lastFailureCode: text('last_failure_code'),
    capturedAt: ts('captured_at'),
    /**
     * A top-up (partial-payments.md D4): the held hold this later payment adds to. It opens no
     * hold of its own (`hold_id` names the same hold). Null for every intent that opens holds.
     */
    topUpHoldId: text('top_up_hold_id'),
    /** The hold's amount when the top-up was opened: one that has moved since funds nothing (D5). */
    topUpBasePaise: bigint('top_up_base_paise', { mode: 'bigint' }),
    expiresAt: ts('expires_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('payment_intents_expiry_idx').on(t.status, t.expiresAt),
    index('payment_intents_top_up_idx').on(t.topUpHoldId),
    check('payment_intents_amount_ck', sql`amount_paise > 0`),
    // bank-transfers.md B2: the credits counted never exceed the amount; the rest is refunded.
    check(
      'payment_intents_method_ck',
      sql`method_requested in ('checkout', 'bank_transfer', 'bank_escrow', 'supplier_credit') and paid_paise >= 0 and paid_paise <= amount_paise`,
    ),
  ],
);

/** Credits to a bank-transfer intent's virtual account (bank-transfers.md §2), each once (B1). */
export const bankTransferCredits = pgTable(
  'bank_transfer_credits',
  {
    id: text('id').primaryKey(),
    intentId: text('intent_id')
      .notNull()
      .references(() => paymentIntents.id),
    providerPaymentRef: text('provider_payment_ref').notNull().unique(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** What of it funded the hold; the rest was refunded (B2, B3). */
    appliedPaise: bigint('applied_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** Its F1 entry. */
    entryId: text('entry_id').notNull(),
    /**
     * The bank's own reference for the credit (UTR), where the aggregator reports one
     * (money-edges.md M3): what the buyer's bank statement shows. Null when none was given.
     */
    utr: text('utr'),
    receivedAt: ts('received_at').notNull(),
  },
  (t) => [
    index('bank_transfer_credits_intent_idx').on(t.intentId),
    check(
      'bank_transfer_credits_ck',
      sql`${t.amountPaise} > 0 and ${t.appliedPaise} >= 0 and ${t.appliedPaise} <= ${t.amountPaise}`,
    ),
  ],
);

export type RefundStatus =
  'awaiting_approval' | 'requested' | 'instructed' | 'completed' | 'failed' | 'rejected';

export const refunds = pgTable(
  'refunds',
  {
    id: text('id').primaryKey(),
    /**
     * `hold`: money returned from a hold. `excess_payment`: a duplicate or late payment.
     * `platform`: {Brand} refunds the source of a hold's payment from its own money, leaving the
     * hold as it is (a sample fee, samples.md S6).
     */
    kind: text('kind').$type<'hold' | 'excess_payment' | 'platform'>().notNull(),
    customerRef: text('customer_ref').notNull(),
    holdId: text('hold_id').notNull(),
    providerPaymentRef: text('provider_payment_ref').notNull(),
    /** What goes back to the customer's source. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** {Brand}'s contribution on the refunded part, returned to {Brand} (promotions.md §5). */
    contributionPaise: bigint('contribution_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    status: text('status').$type<RefundStatus>().notNull(),
    reason: text('reason').notNull(),
    providerRefundRef: text('provider_refund_ref').unique(),
    /** The F6 entry (hold to refunds payable), reversed if the aggregator fails the refund. */
    entryId: text('entry_id'),
    requestedBy: text('requested_by').notNull(),
    approvedBy: text('approved_by'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    failureCode: text('failure_code'),
    instructedAt: ts('instructed_at'),
    completedAt: ts('completed_at'),
    /**
     * A refund of a topped-up hold that no single payment could take is split in rows, one per
     * payment (partial-payments.md D9): each carries the first row's id here, the first included.
     * Null on every refund that is one row.
     */
    requestId: text('request_id'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    requestHash: text('request_hash').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('refunds_hold_idx').on(t.holdId),
    index('refunds_request_idx').on(t.requestId),
    index('refunds_status_idx').on(t.status, t.createdAt),
    check('refunds_amount_ck', sql`amount_paise > 0 and contribution_paise >= 0`),
  ],
);

/** Every verified webhook, stored before processing so nothing is lost (payments-ledger.md §9). */
export const providerEvents = pgTable(
  'provider_events',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    eventType: text('event_type').notNull(),
    /** The provider-neutral event the adapter parsed from the payload. */
    event: jsonb('event').$type<Record<string, unknown>>().notNull(),
    /**
     * The aggregator's raw body, for forensics only: it carries the payer's contact, VPA, card or
     * bank details. Erased after PAYLOAD_RETENTION_DAYS (src/retention.ts); `event` stays.
     */
    payload: jsonb('payload'),
    receivedAt: ts('received_at').notNull(),
    processedAt: ts('processed_at'),
    attempts: integer('attempts').notNull().default(0),
    processingError: text('processing_error'),
  },
  (t) => [
    uniqueIndex('provider_events_uq').on(t.provider, t.providerEventId),
    index('provider_events_pending_idx').on(t.processedAt, t.receivedAt),
    // The retention purge's scan: payloads not yet erased, oldest first.
    index('provider_events_payload_idx')
      .on(t.receivedAt)
      .where(sql`${t.payload} is not null`),
  ],
);

export type BreakKind =
  | 'AMOUNT_MISMATCH'
  | 'DUPLICATE_PAYMENT'
  | 'LATE_PAYMENT'
  /** The aggregator reports something the ledger has no record of. */
  | 'MISSING_IN_LEDGER'
  /** The ledger recorded something the aggregator has not reported within the grace period. */
  | 'MISSING_IN_REPORT'
  | 'AMOUNT_DIFFERS'
  /** funds_at_pa differs from the aggregator's escrow balance (I4). */
  | 'ESCROW_BALANCE'
  /** The postings do not sum to zero overall or within an entry (I1, I7). */
  | 'TRIAL_BALANCE'
  /** A payout pending a day with nothing happening to it, usually waiting for its payee. */
  | 'PAYOUT_WAITING'
  /** funds_at_escrow_bank differs from the escrow bank statement's closing balance (EB5). */
  | 'ESCROW_BANK_BALANCE'
  /** {Brand}'s share of an escrow release failed at the bank; Finance retries it (EB4). */
  | 'ESCROW_SHARE_FAILED'
  /** The bank's statement reported one movement two ways (EB5). */
  | 'ESCROW_STATEMENT_CONFLICT'
  /** A subscription charge without its entry or invoice, or with other amounts (P4). */
  | 'SUBSCRIPTION_UNMATCHED'
  /**
   * A subscription charged past its `max_charges` (project-billing.md B1, a project fee's cap):
   * recorded, since the money arrived; Finance refunds it.
   */
  | 'CHARGE_OVER_CAP'
  /**
   * A release named a withholding head Payments cannot post (adaptability.md §4.3, §13): not in
   * force, or of a kind or account this release does not know. Refused, never posted; Finance's.
   */
  | 'WITHHOLDING_HEAD_UNKNOWN'
  /**
   * A payee's year by head (`withholding_totals`) disagrees with its year totals for today's two
   * heads (ECOM_TDS with `tds_paise`, GST_TCS with `tcs_paise`) even after it is recomputed from
   * the stored breakdowns: the year totals themselves are off. Finance's.
   */
  | 'WITHHOLDING_TOTALS_DIFFER'
  /**
   * An invoice {Brand} owes a levy on (adaptability.md §4.2, R3-16: a s.9(5) supply's) disagrees
   * with its release entry's `levy_payable` postings for that levy. Finance's.
   */
  | 'LEVY_POSTING_DIFFERS'
  /**
   * One part of a refund split across a hold's payments failed at the aggregator while another
   * part was not (partial-payments.md D9): its money is back in the hold and the request stays
   * unsettled. Finance's.
   */
  | 'REFUND_PART_FAILED';

/** Disagreements between the books and the aggregator; Finance explains or writes them off. */
export const reconciliationBreaks = pgTable(
  'reconciliation_breaks',
  {
    id: text('id').primaryKey(),
    runId: text('run_id'),
    kind: text('kind').$type<BreakKind>().notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    holdId: text('hold_id'),
    ledgerRef: text('ledger_ref'),
    providerRef: text('provider_ref'),
    status: text('status').$type<'open' | 'explained' | 'written_off'>().notNull(),
    note: text('note'),
    resolvedBy: text('resolved_by'),
    /** The approved write-off entry (F11) when the break was written off. */
    resolutionEntryId: text('resolution_entry_id'),
    resolvedAt: ts('resolved_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('reconciliation_breaks_status_idx').on(t.status, t.holdId),
    // One break per write-off entry (ops-finance.md F2): an approved write-off clears one break.
    uniqueIndex('reconciliation_breaks_entry_uq').on(t.resolutionEntryId),
    // One open held-head break per hold (R3-17), however many releases race to open it.
    uniqueIndex('reconciliation_breaks_held_head_uq')
      .on(t.holdId, t.kind)
      .where(sql`${t.status} = 'open' and ${t.kind} = 'WITHHOLDING_HEAD_UNKNOWN'`),
  ],
);

/**
 * The breakdown a hold was released with (F2/F3), kept as submitted. One final release per hold
 * (`part` null), and before it any number of part releases (money-edges.md M1), numbered from 1.
 */
export const releaseBreakdowns = pgTable(
  'release_breakdowns',
  {
    id: text('id').primaryKey(),
    holdId: text('hold_id').notNull(),
    /** A part release's number on its hold, from 1; null for the release of what is left. */
    part: integer('part'),
    /** A part release's caller-scoped Idempotency-Key and the hash of its request (M1). */
    requestKey: text('request_key').unique(),
    requestHash: text('request_hash'),
    payeeRef: text('payee_ref').notNull(),
    /** The payee's sub-merchant at release: its GSTIN and PAN are the ones the returns report. */
    subMerchantId: text('sub_merchant_id').notNull(),
    lines: jsonb('lines').$type<Record<string, string>>().notNull(),
    linesHash: text('lines_hash').notNull(),
    entryId: text('entry_id').notNull(),
    submittedBy: text('submitted_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('release_breakdowns_final_uq')
      .on(t.holdId)
      .where(sql`${t.part} is null`),
    uniqueIndex('release_breakdowns_part_uq')
      .on(t.holdId, t.part)
      .where(sql`${t.part} is not null`),
    check(
      'release_breakdowns_part_ck',
      sql`(${t.part} is null and ${t.requestKey} is null) or (${t.part} >= 1 and ${t.requestKey} is not null and ${t.requestHash} is not null)`,
    ),
  ],
);

export type PayoutStatus = 'pending' | 'instructed' | 'settled' | 'failed';

/** Money owed to a vendor or seller after a release, moved by an aggregator transfer (F4). */
export const payouts = pgTable(
  'payouts',
  {
    id: text('id').primaryKey(),
    payeeRef: text('payee_ref').notNull(),
    payeeKind: text('payee_kind').$type<'vendor' | 'seller'>().notNull(),
    holdId: text('hold_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<PayoutStatus>().notNull(),
    provider: text('provider').notNull(),
    providerTransferRef: text('provider_transfer_ref').unique(),
    /**
     * The bank's reference (UTR) of the transfer that reached the payee, where the aggregator
     * reports one with its settlement (money-edges.md M3).
     */
    utr: text('utr'),
    /** Attempts since the last manual retry; three failures fail the payout. */
    attempts: integer('attempts').notNull().default(0),
    /** Manual retries; each one asks the aggregator for a new transfer (`:retryN`). */
    retries: integer('retries').notNull().default(0),
    /** A Finance person asked to retry this failed payout; a second one approves (SVC-8). */
    retryRequestedBy: text('retry_requested_by'),
    retryRequestedAt: ts('retry_requested_at'),
    lastError: text('last_error'),
    failureCode: text('failure_code'),
    instructedAt: ts('instructed_at'),
    settledAt: ts('settled_at'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('payouts_hold_idx').on(t.holdId),
    index('payouts_status_idx').on(t.status, t.createdAt),
    check('payouts_amount_ck', sql`amount_paise > 0`),
  ],
);

/** Running totals per payee and financial year, updated with each release (194-O, GSTR-8). */
export const partyFyTotals = pgTable(
  'party_fy_totals',
  {
    partyRef: text('party_ref').notNull(),
    financialYear: text('financial_year').notNull(),
    grossPaise: bigint('gross_paise', { mode: 'bigint' }).notNull(),
    tdsPaise: bigint('tds_paise', { mode: 'bigint' }).notNull(),
    tcsPaise: bigint('tcs_paise', { mode: 'bigint' }).notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.partyRef, t.financialYear] })],
);

/**
 * A payee's financial year by withholding head (adaptability.md §4.3): the gross of the releases
 * the head applied to, its base and what it withheld. Beside `party_fy_totals`, whose TDS and TCS
 * equal ECOM_TDS's and GST_TCS's `withheld_paise`. Derived: `withholding_totals_of(year)` (0029)
 * recomputes it from the stored breakdowns, as the backfill did and the daily run does when it
 * finds today's two off (`releases/withholding-totals.ts`).
 */
export const withholdingTotals = pgTable(
  'withholding_totals',
  {
    payeeRef: text('payee_ref').notNull(),
    financialYear: text('financial_year').notNull(),
    head: text('head').notNull(),
    grossPaise: bigint('gross_paise', { mode: 'bigint' }).notNull(),
    basePaise: bigint('base_paise', { mode: 'bigint' }).notNull(),
    withheldPaise: bigint('withheld_paise', { mode: 'bigint' }).notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.payeeRef, t.financialYear, t.head] }),
    check(
      'withholding_totals_ck',
      sql`${t.grossPaise} >= 0 and ${t.basePaise} >= 0 and ${t.withheldPaise} >= 0 and ${t.head} ~ '^[A-Z][A-Z0-9_]{1,39}$'`,
    ),
  ],
);

export const SUB_MERCHANT_STATUSES = [
  'created',
  'activated',
  'needs_clarification',
  'suspended',
] as const;
export type SubMerchantStatus = (typeof SUB_MERCHANT_STATUSES)[number];

/**
 * A payee's linked account at the aggregator. KYC and bank details go to the aggregator and are
 * not kept here beyond the last four digits and the sealed PAN (payments-ledger.md §11). A party
 * has one open sub-merchant; replacing it closes the old one, which is never paid again (SVC-17).
 */
export const subMerchants = pgTable(
  'sub_merchants',
  {
    id: text('id').primaryKey(),
    partyRef: text('party_ref').notNull(),
    partyKind: text('party_kind').$type<'vendor' | 'seller'>().notNull(),
    provider: text('provider').notNull(),
    /**
     * The aggregator instance the linked account is at (adaptability.md §8, R3-33); null is the
     * environment's aggregator. A party has one open account per instance: money taken on an
     * instance is paid out to the party's account there.
     */
    providerInstance: text('provider_instance'),
    providerAccountRef: text('provider_account_ref').notNull().unique(),
    /** The aggregator's view of the account (its webhooks). */
    status: text('status').$type<SubMerchantStatus>().notNull(),
    bankLast4: text('bank_last4').notNull(),
    /** A copy of Vendor Network's classification (D13); the source of truth lives there. */
    gstClassification: text('gst_classification').$type<'registered' | 'unregistered'>().notNull(),
    gstin: text('gstin'),
    /** The deductee's PAN for the 194-O return, sealed with PAYMENTS_DATA_KEY (SVC-13). */
    panEnc: text('pan_enc').notNull(),
    panLast4: text('pan_last4').notNull(),
    /** A keyed hash (PAYMENTS_HMAC_KEY) of the onboarding request: a replay or a change. */
    requestHash: text('request_hash').notNull(),
    /** Vendor Network says the party's details changed: nothing new is paid to it (SVC-17). */
    outdatedAt: ts('outdated_at'),
    /** Replaced: closed at the aggregator and never paid again. */
    closedAt: ts('closed_at'),
    replacedBy: text('replaced_by'),
    createdBy: text('created_by').notNull(),
    activatedAt: ts('activated_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('sub_merchants_open_uq')
      .on(t.partyRef, sql`coalesce(${t.providerInstance}, '')`)
      .where(sql`${t.closedAt} is null`),
    index('sub_merchants_party_idx').on(t.partyRef, t.createdAt),
  ],
);

/**
 * The payments aggregator's readiness check (adaptability.md §8, D41, R3-33), one row per
 * aggregator instance in force: how many active payees there are (an open, activated linked
 * account at any aggregator) and how many of them lack one at this instance. The instance takes
 * no intents until `missing` reaches 0, which sets `ready_at` once; a later payee does not take it
 * back. A new item under the same key (a retired instance made again) checks afresh.
 */
export const providerReadiness = pgTable(
  'provider_readiness',
  {
    /** The instance's key, `payments:<name>`. */
    providerInstance: text('provider_instance').primaryKey(),
    /** The register's item it was checked for. */
    itemId: text('item_id').notNull(),
    payees: integer('payees').notNull(),
    missing: integer('missing').notNull(),
    readyAt: ts('ready_at'),
    checkedAt: ts('checked_at').notNull(),
  },
  () => [check('provider_readiness_ck', sql`payees >= 0 and missing >= 0 and missing <= payees`)],
);

/**
 * One day's settlement report from the aggregator (payments-ledger.md §9). A day is imported
 * once it is over; importing it again adds the lines the aggregator reported since (SVC-23).
 */
export const settlementReports = pgTable(
  'settlement_reports',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    /** The aggregator instance whose report it is (adaptability.md §8); null: the environment's. */
    providerInstance: text('provider_instance'),
    /** The IST calendar day the report covers, `YYYY-MM-DD`. */
    reportDate: text('report_date').notNull(),
    lineCount: integer('line_count').notNull(),
    importedBy: text('imported_by').notNull(),
    importedAt: ts('imported_at').notNull(),
  },
  (t) => [
    uniqueIndex('settlement_reports_day_uq').on(
      t.provider,
      sql`coalesce(${t.providerInstance}, '')`,
      t.reportDate,
    ),
  ],
);

export type SettlementLineType = 'payment' | 'refund' | 'transfer' | 'settlement' | 'adjustment';

/** A line of a settlement report and what in the ledger it matched. */
export const settlementLines = pgTable(
  'settlement_lines',
  {
    id: text('id').primaryKey(),
    reportId: text('report_id').notNull(),
    lineType: text('line_type').$type<SettlementLineType>().notNull(),
    providerRef: text('provider_ref').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    feePaise: bigint('fee_paise', { mode: 'bigint' }).notNull(),
    taxPaise: bigint('tax_paise', { mode: 'bigint' }).notNull(),
    occurredAt: ts('occurred_at').notNull(),
    /** `capture`, `refund` or `payout`, and its id, once matched. */
    matchedRecordType: text('matched_record_type'),
    matchedRecordId: text('matched_record_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // A transaction appears in one report only; a re-import never doubles it.
    uniqueIndex('settlement_lines_ref_uq').on(t.lineType, t.providerRef),
    index('settlement_lines_matched_idx').on(t.matchedRecordType, t.matchedRecordId),
  ],
);

/**
 * A daily check of the books against the aggregator (I4) and against themselves (I1, I7). One row
 * per day: running a day again re-checks it and rewrites its row (SVC-23).
 */
export const reconciliationRuns = pgTable(
  'reconciliation_runs',
  {
    id: text('id').primaryKey(),
    runDate: text('run_date').notNull(),
    ledgerFundsAtPaPaise: bigint('ledger_funds_at_pa_paise', { mode: 'bigint' }).notNull(),
    paEscrowBalancePaise: bigint('pa_escrow_balance_paise', { mode: 'bigint' }),
    trialBalancePaise: bigint('trial_balance_paise', { mode: 'bigint' }).notNull(),
    breaksFound: integer('breaks_found').notNull(),
    startedBy: text('started_by').notNull(),
    startedAt: ts('started_at').notNull(),
    finishedAt: ts('finished_at').notNull(),
  },
  (t) => [uniqueIndex('reconciliation_runs_date_uq').on(t.runDate)],
);

// Invoices (docs/design/invoices-and-tax.md §3). Invoices are immutable (trigger in migration
// 0007); the PDF arrives later and lives in invoice_documents so the invoice row never changes.

/** The next number per series and financial year (CGST Rule 46: consecutive, unique per FY). */
export const invoiceSeries = pgTable(
  'invoice_series',
  {
    prefix: text('prefix').notNull(),
    financialYear: text('financial_year').notNull(),
    nextNumber: integer('next_number').notNull(),
  },
  (t) => [primaryKey({ columns: [t.prefix, t.financialYear] })],
);

/**
 * `supply`: a registered supplier's own tax invoice, issued on its behalf (milestones.md Q3): at
 * release for services, at dispatch with lines for goods (materials-orders.md Q4). `credit_note`:
 * the supplier's credit note against a goods invoice, for what was refunded (C7).
 */
export type InvoiceKind =
  | 'commission'
  | 'platform_fee'
  | 'service_9_5'
  | 'supply'
  | 'credit_note'
  /** {Brand}'s invoice for a Pro subscription's charge (pro-subscription.md §2). */
  | 'subscription'
  /**
   * {Brand}'s invoice for a service it supplies to a customer in its own name, today a paid
   * inspection, issued when its hold is earned (inspection-fees.md §4, TF-13).
   */
  | 'platform_service'
  /**
   * A supplier's debit note against its goods invoice when the price of what was invoiced goes up
   * (CGST Act s.34(3); s.2(38): it includes a supplementary invoice), covered by money already in
   * the order's hold (gst-documents.md D1), in its own series (FG-05).
   */
  | 'debit_note';

/** {Brand}'s legal entity on an invoice, as the `brand.legal.*` settings had it on its date. */
export interface PlatformIssuer {
  entityName: string;
  gstin: string;
  address: string;
  pan: string;
  cin: string;
}

export const invoices = pgTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    /** Unique per issuer: each supplier's series is its own (Rule 46). */
    number: text('number').notNull(),
    kind: text('kind').$type<InvoiceKind>().notNull(),
    issuerGstin: text('issuer_gstin').notNull(),
    /** The supplier's legal name on `supply` invoices; null where {Brand} is the issuer. */
    issuerName: text('issuer_name'),
    /** The supplier's registered business address (Rule 46); null where {Brand} is the issuer. */
    issuerAddress: text('issuer_address'),
    /**
     * The party the supplier is here (a seller's or vendor's organisation) on `supply` invoices
     * and their credit notes; null where {Brand} is the issuer. A GSTIN is not unique to a party,
     * so a party's own documents are found by this, never by GSTIN.
     */
    issuerRef: text('issuer_ref'),
    /**
     * {Brand}'s legal entity in force at `issued_at` (the `brand.legal.*` settings, R2-75): the
     * issuer where {Brand} issues, the platform issuing on a supplier's behalf otherwise. Kept, so
     * a later change of name or address never changes an invoice. Null on invoices issued before
     * R2-75, which print the shipped entity they were issued under.
     */
    platformIssuer: jsonb('platform_issuer').$type<PlatformIssuer>(),
    recipientKind: text('recipient_kind').$type<PartyKind>().notNull(),
    recipientRef: text('recipient_ref').notNull(),
    recipientGstin: text('recipient_gstin'),
    /**
     * A business buyer's legal name and address on its goods invoices and credit notes
     * (trade-accounts.md T3); null for a consumer, who is named by `recipient_ref`.
     */
    recipientName: text('recipient_name'),
    recipientAddress: text('recipient_address'),
    /**
     * The unregistered vendor whose service a `service_9_5` invoice is for (consumer-protection-
     * 2026.md CP4): printed "Service provided by" beside {Brand}'s name. Null on every other
     * invoice, and on one released before TC-01.
     */
    providerName: text('provider_name'),
    /** Two-digit GST state code; intra-state when it equals the issuer's. */
    placeOfSupply: text('place_of_supply').notNull(),
    sacCode: text('sac_code').notNull(),
    description: text('description').notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    cgstPaise: bigint('cgst_paise', { mode: 'bigint' }).notNull(),
    sgstPaise: bigint('sgst_paise', { mode: 'bigint' }).notNull(),
    igstPaise: bigint('igst_paise', { mode: 'bigint' }).notNull(),
    /**
     * Its levies besides GST by code (adaptability.md §4.2, R3-16): a goods invoice's lines'
     * summed, a release invoice's from its breakdown. `[]` and 0 without one, as on every invoice
     * issued before levies (0030).
     */
    levies: jsonb('levies')
      .$type<LevyAmountJson[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    levyPaise: bigint('levy_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
    holdId: text('hold_id').notNull(),
    /** The release entry; null for goods invoices and credit notes, issued outside a release. */
    entryId: text('entry_id'),
    /** A credit or debit note's invoice. */
    originalInvoiceId: text('original_invoice_id'),
    /** Issued once per key (goods invoices: per hold; credit notes: the caller's key). */
    requestKey: text('request_key').unique(),
    requestHash: text('request_hash'),
    issuedAt: ts('issued_at').notNull(),
    /**
     * E-invoicing (adaptability.md §4.4, R3-18): null where no IRN is required (a consumer's
     * invoice, a seller's or vendor's own, a registration or date it does not apply to). Else
     * `pending` until the IRP registers it (its PDF waits and recipients do not see it), `failed`
     * when the IRP refused it (Finance's queue), `registered` with its IRN, `cancelled` within 24
     * hours. The IRN, acknowledgement and signed QR code never change once set (0031's guard).
     */
    einvoiceStatus: text('einvoice_status').$type<EInvoiceStatus>(),
    irn: text('irn'),
    irnAckNo: text('irn_ack_no'),
    irnAckAt: ts('irn_ack_at'),
    signedQr: text('signed_qr'),
    irnCancelledAt: ts('irn_cancelled_at'),
  },
  (t) => [
    // I3: each kind once per hold; a goods invoice may have several credit and debit notes.
    // M1 (FG-12): a hold released in parts has each release's own commission invoice, so the
    // release entry is part of the key (null for the goods invoice, issued outside a release).
    uniqueIndex('invoices_hold_kind_uq')
      .on(t.holdId, t.kind, sql`coalesce(${t.entryId}, '')`)
      .where(sql`${t.kind} not in ('credit_note', 'debit_note')`),
    uniqueIndex('invoices_issuer_number_uq').on(t.issuerGstin, t.number),
    index('invoices_recipient_idx').on(t.recipientRef, t.issuedAt),
    index('invoices_issuer_ref_idx').on(t.issuerRef, t.issuedAt),
    check(
      'invoices_amounts_ck',
      sql`taxable_paise > 0 AND levy_paise >= 0 AND total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise + levy_paise`,
    ),
    check('invoices_levies_ck', sql`levy_paise = levy_sum(levies)`),
    check(
      'invoices_provider_name_ck',
      sql`provider_name IS NULL OR (kind = 'service_9_5' AND char_length(provider_name) BETWEEN 1 AND 200)`,
    ),
    uniqueIndex('invoices_irn_uq').on(t.irn),
    // Finance's queue (R3-18): the documents still waiting for their IRN.
    index('invoices_einvoice_idx')
      .on(t.einvoiceStatus, t.issuedAt)
      .where(sql`${t.einvoiceStatus} in ('pending', 'failed')`),
    check(
      'invoices_einvoice_ck',
      sql`(einvoice_status IS NULL OR einvoice_status IN ('pending', 'failed')) AND irn IS NULL AND irn_ack_no IS NULL AND irn_ack_at IS NULL AND signed_qr IS NULL AND irn_cancelled_at IS NULL OR einvoice_status IS NOT NULL AND einvoice_status IN ('registered', 'cancelled') AND irn IS NOT NULL AND irn_ack_no IS NOT NULL AND irn_ack_at IS NOT NULL AND signed_qr IS NOT NULL AND (irn_cancelled_at IS NULL) = (einvoice_status = 'registered')`,
    ),
  ],
);

/** Where an invoice stands with the IRP (adaptability.md §4.4). */
export type EInvoiceStatus = 'pending' | 'failed' | 'registered' | 'cancelled';

/**
 * An invoice's requests to the IRP (R3-18): one row per invoice that needs an IRN, made on its
 * first attempt. Attempts back off while the GSP is down; the last error is what Finance's queue
 * shows; the signed invoice and a cancellation's reason are kept with the provider that did it.
 */
export const einvoiceRequests = pgTable(
  'einvoice_requests',
  {
    invoiceId: text('invoice_id')
      .primaryKey()
      .references(() => invoices.id),
    /** The adapter that registered (or last tried) it: work keeps its instance (§8). */
    provider: text('provider'),
    /**
     * The provider instance it was first sent through (adaptability.md §8, R3-32): its later
     * attempts and its cancellation stay there; null for the environment's adapter.
     */
    providerInstance: text('provider_instance'),
    /** The IRP schema version the payload was built under (`tax.einvoice.schema_version`). */
    schemaVersion: text('schema_version'),
    attempts: integer('attempts').notNull().default(0),
    /** When the job tries again; null once registered or refused. */
    nextAttemptAt: ts('next_attempt_at'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    /**
     * The recipient's legal name and registered address as Network gives them (core-api), where
     * the invoice holds none: what the IRP is sent and the PDF prints. Read again on Finance's
     * retry; never on the invoice itself, which stays as issued (I2).
     */
    buyerName: text('buyer_name'),
    buyerAddress: text('buyer_address'),
    signedInvoice: text('signed_invoice'),
    cancelReason: text('cancel_reason'),
    cancelRemark: text('cancel_remark'),
    cancelledBy: text('cancelled_by'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('einvoice_requests_due_idx').on(t.nextAttemptAt),
    check('einvoice_requests_ck', sql`attempts >= 0`),
  ],
);

/** A goods invoice's or credit note's lines (Rule 46: description, HSN, quantity, value, tax). */
export const invoiceLines = pgTable(
  'invoice_lines',
  {
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id),
    lineNo: integer('line_no').notNull(),
    /** A credit note's line: the invoice line it credits. */
    originalLineNo: integer('original_line_no'),
    description: text('description').notNull(),
    hsnCode: text('hsn_code').notNull(),
    /** A decimal string, up to three places. */
    quantity: text('quantity').notNull(),
    /** The GST unit quantity code (UQC): NOS, BOX, BAG… */
    unit: text('unit').notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    /**
     * A seller's own promotion's discount before GST on a goods line (seller-promotions.md S5,
     * CGST Act s.15(3)(a)): recorded on the invoice; `taxable_paise` is already net of it.
     */
    discountPaise: bigint('discount_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    gstRateBps: integer('gst_rate_bps').notNull(),
    cgstPaise: bigint('cgst_paise', { mode: 'bigint' }).notNull(),
    sgstPaise: bigint('sgst_paise', { mode: 'bigint' }).notNull(),
    igstPaise: bigint('igst_paise', { mode: 'bigint' }).notNull(),
    /**
     * The line's levies besides GST (R3-16), each with its computation, rate and base; on a
     * credit note's line, its share of the credited line's. `[]` and 0 without one.
     */
    levies: jsonb('levies')
      .$type<LineLevyJson[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    levyPaise: bigint('levy_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.invoiceId, t.lineNo] }),
    check(
      'invoice_lines_amounts_ck',
      sql`taxable_paise > 0 AND levy_paise >= 0 AND total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise + levy_paise`,
    ),
    check('invoice_lines_levies_ck', sql`levy_paise = levy_sum(levies)`),
    check('invoice_lines_discount_ck', sql`discount_paise >= 0`),
  ],
);

export const invoiceDocuments = pgTable(
  'invoice_documents',
  {
    invoiceId: text('invoice_id')
      .primaryKey()
      .references(() => invoices.id),
    mediaId: text('media_id').notNull(),
    /**
     * The template the PDF was printed with, as core-api's definition register names it
     * (adaptability.md §6.4, A3; 0032); null: the shipped template, as on every PDF before.
     */
    templateRef: jsonb('template_ref').$type<{
      kind: string;
      key: string;
      itemId: string;
      revision: number;
    }>(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check(
      'invoice_documents_template_ref_ck',
      sql`${t.templateRef} is null or (jsonb_typeof(${t.templateRef}) = 'object' and ${t.templateRef} ->> 'itemId' is not null and ${t.templateRef} ->> 'revision' is not null)`,
    ),
  ],
);

export type PaymentLinkStatus = 'created' | 'paid';

/** Links for onboarded vendors' off-platform clients (invoices-and-tax.md §3, I6). */
export const paymentLinks = pgTable(
  'payment_links',
  {
    id: text('id').primaryKey(),
    payeeRef: text('payee_ref').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    purposeRef: text('purpose_ref').notNull(),
    description: text('description').notNull(),
    status: text('status').$type<PaymentLinkStatus>().notNull(),
    provider: text('provider').notNull(),
    /** The aggregator instance the link is at (adaptability.md §8); its paid intent keeps it. */
    providerInstance: text('provider_instance'),
    providerLinkRef: text('provider_link_ref').notNull().unique(),
    shortUrl: text('short_url').notNull(),
    expiresAt: ts('expires_at').notNull(),
    /** The hold opened when the link was paid. */
    holdId: text('hold_id').unique(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('payment_links_payee_idx').on(t.payeeRef, t.createdAt),
    check('payment_links_amount_ck', sql`amount_paise > 0`),
  ],
);

// Bank escrow (docs/design/bank-escrow.md §2, D11, D25): a project's sub-account at the escrow
// bank, each milestone's deposit into it, the credits, {Brand}'s share released out of it, and the
// bank's daily statement with what each line matched.

/** A project's sub-account under the tripartite agreement; one per project. */
export const escrowAccounts = pgTable('escrow_accounts', {
  id: text('id').primaryKey(),
  projectRef: text('project_ref').notNull().unique(),
  customerRef: text('customer_ref').notNull(),
  vendorRef: text('vendor_ref').notNull(),
  provider: text('provider').notNull(),
  /**
   * The escrow bank instance the sub-account is at (adaptability.md §8, R3-33): every deposit,
   * hold, release and refund of the project stays there. Null: the environment's bank.
   */
  providerInstance: text('provider_instance'),
  providerAccountRef: text('provider_account_ref').notNull().unique(),
  createdBy: text('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
});

export type EscrowDepositStatus = 'awaiting' | 'held' | 'expired';

/**
 * One milestone's deposit (§5.3 "bank-escrow deposit"): opened with its intent, `held` once a
 * credit funds the hold and the bank has marked it held, `expired` when its window closed unpaid.
 */
export const escrowDeposits = pgTable(
  'escrow_deposits',
  {
    intentId: text('intent_id')
      .primaryKey()
      .references(() => paymentIntents.id),
    holdId: text('hold_id')
      .notNull()
      .unique()
      .references(() => holds.id),
    accountId: text('account_id')
      .notNull()
      .references(() => escrowAccounts.id),
    status: text('status').$type<EscrowDepositStatus>().notNull(),
    /** The bank's lien on the funding credit (holdFunds). */
    providerHoldRef: text('provider_hold_ref'),
    heldAt: ts('held_at'),
    /** When the deposit was closed at the bank after it ended. */
    closedAt: ts('closed_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('escrow_deposits_account_idx').on(t.accountId),
    check('escrow_deposits_status_ck', sql`status in ('awaiting', 'held', 'expired')`),
  ],
);

/** Money that reached a deposit, each credit once (EB2); its F1 on funds_at_escrow_bank. */
export const escrowCredits = pgTable(
  'escrow_credits',
  {
    id: text('id').primaryKey(),
    intentId: text('intent_id')
      .notNull()
      .references(() => paymentIntents.id),
    providerCreditRef: text('provider_credit_ref').notNull().unique(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** What of it funded the hold; the rest was refunded. */
    appliedPaise: bigint('applied_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    entryId: text('entry_id').notNull(),
    creditedAt: ts('credited_at').notNull(),
    receivedAt: ts('received_at').notNull(),
  },
  (t) => [
    index('escrow_credits_intent_idx').on(t.intentId),
    check(
      'escrow_credits_ck',
      sql`${t.amountPaise} > 0 and ${t.appliedPaise} >= 0 and ${t.appliedPaise} <= ${t.amountPaise}`,
    ),
  ],
);

export type PlatformShareStatus = 'pending' | 'instructed' | 'settled' | 'failed';

/**
 * {Brand}'s part of a released escrow hold (commission, fees, the tax it remits): released from
 * the escrow account to {Brand}'s bank (EB4, F5 on the escrow account). One per hold.
 */
export const escrowPlatformShares = pgTable(
  'escrow_platform_shares',
  {
    id: text('id').primaryKey(),
    holdId: text('hold_id')
      .notNull()
      .unique()
      .references(() => holds.id),
    accountId: text('account_id')
      .notNull()
      .references(() => escrowAccounts.id),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<PlatformShareStatus>().notNull(),
    providerRef: text('provider_ref').unique(),
    attempts: integer('attempts').notNull().default(0),
    /** Approved retries; each sends the share under a new key (`:retryN`). */
    retries: integer('retries').notNull().default(0),
    /** A Finance person asked to retry this failed share; a second one approves (SVC-8). */
    retryRequestedBy: text('retry_requested_by'),
    retryRequestedAt: ts('retry_requested_at'),
    lastError: text('last_error'),
    failureCode: text('failure_code'),
    entryId: text('entry_id'),
    instructedAt: ts('instructed_at'),
    settledAt: ts('settled_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('escrow_platform_shares_status_idx').on(t.status, t.createdAt),
    check('escrow_platform_shares_amount_ck', sql`amount_paise > 0`),
    check(
      'escrow_platform_shares_status_ck',
      sql`status in ('pending', 'instructed', 'settled', 'failed')`,
    ),
  ],
);

/** One day of the escrow bank's statement, imported once the day is over (EB5). */
export const escrowStatements = pgTable(
  'escrow_statements',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    /** The bank instance whose statement it is (adaptability.md §8); null: the environment's. */
    providerInstance: text('provider_instance'),
    /** The IST day, `YYYY-MM-DD`. */
    statementDate: text('statement_date').notNull(),
    openingBalancePaise: bigint('opening_balance_paise', { mode: 'bigint' }).notNull(),
    closingBalancePaise: bigint('closing_balance_paise', { mode: 'bigint' }).notNull(),
    /** funds_at_escrow_bank at the end of the day, as the import found it. */
    ledgerBalancePaise: bigint('ledger_balance_paise', { mode: 'bigint' }).notNull(),
    lineCount: integer('line_count').notNull(),
    /** Breaks the latest import of the day found new. */
    breaksFound: integer('breaks_found').notNull(),
    importedBy: text('imported_by').notNull(),
    importedAt: ts('imported_at').notNull(),
  },
  (t) => [
    uniqueIndex('escrow_statements_day_uq').on(
      t.provider,
      sql`coalesce(${t.providerInstance}, '')`,
      t.statementDate,
    ),
  ],
);

/** A statement line and the record it matched: a credit, a payout, a share or a refund. */
export const escrowStatementLines = pgTable(
  'escrow_statement_lines',
  {
    id: text('id').primaryKey(),
    statementId: text('statement_id')
      .notNull()
      .references(() => escrowStatements.id),
    providerRef: text('provider_ref').notNull().unique(),
    accountRef: text('account_ref').notNull(),
    direction: text('direction').$type<'credit' | 'debit'>().notNull(),
    kind: text('kind').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    occurredAt: ts('occurred_at').notNull(),
    /** `credit`, `payout`, `platform_share` or `refund`, and its id, once matched. */
    matchedRecordType: text('matched_record_type'),
    matchedRecordId: text('matched_record_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('escrow_statement_lines_statement_idx').on(t.statementId),
    index('escrow_statement_lines_matched_idx').on(t.matchedRecordType, t.matchedRecordId),
    check(
      'escrow_statement_lines_ck',
      sql`amount_paise > 0 and direction in ('credit', 'debit') and kind in ('deposit', 'release', 'refund', 'charge', 'other')`,
    ),
  ],
);

/** The breaks an import of a statement opened, so Finance sees them by statement. */
export const escrowStatementBreaks = pgTable(
  'escrow_statement_breaks',
  {
    statementId: text('statement_id')
      .notNull()
      .references(() => escrowStatements.id),
    breakId: text('break_id')
      .notNull()
      .references(() => reconciliationBreaks.id),
  },
  (t) => [primaryKey({ columns: [t.statementId, t.breakId] })],
);

// The Pro subscription's billing (docs/design/pro-subscription.md §2): the aggregator's monthly
// plans by amount, a vendor's subscription with its frozen price, and each charge with its journal
// entry and {Brand}'s invoice. {Brand}'s own takings, never held for anyone (W7).

/** One monthly plan per total charged; the aggregator charges subscriptions by plan. */
export const billingPlans = pgTable(
  'billing_plans',
  {
    id: text('id').primaryKey(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    provider: text('provider').notNull(),
    /** Set once the aggregator made it; a retry with the same id asks again. */
    providerPlanRef: text('provider_plan_ref'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [uniqueIndex('billing_plans_amount_uq').on(t.provider, t.amountPaise)],
);

export type BillingStatus =
  'created' | 'authenticated' | 'active' | 'halted' | 'cancelled' | 'completed';

/**
 * What a subscription bills (project-billing.md §2): the Pro plan (pro-subscription.md), or a
 * project's monthly workspace fee (TV-03), whose `subject_ref` is the project.
 */
export const BILLING_PURPOSES = ['pro_plan', 'project_fee'] as const;
export type BillingPurpose = (typeof BILLING_PURPOSES)[number];

/** Who an invoice is to, as the invoices print it (Rule 46). */
export interface BillingRecipient {
  name: string;
  gstin: string | null;
  /** Two-digit GST state code; null when not known (the head office's state is the place). */
  stateCode: string | null;
  address: string | null;
}

export const billingSubscriptions = pgTable(
  'billing_subscriptions',
  {
    id: text('id').primaryKey(),
    /** The vendor's organisation. */
    partyRef: text('party_ref').notNull(),
    planId: text('plan_id')
      .notNull()
      .references(() => billingPlans.id),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }).notNull(),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
    recipient: jsonb('recipient').$type<BillingRecipient>().notNull(),
    /** Pro's plan or a project's fee (project-billing.md §2). */
    purpose: text('purpose').$type<BillingPurpose>().notNull().default('pro_plan'),
    /** A project fee's project (`prj_…`); null for the Pro plan. */
    subjectRef: text('subject_ref'),
    /**
     * The most charges the aggregator is asked for: a project fee's cap in months (B1); Pro's ten
     * years. The subscription is `completed` at that count.
     */
    maxCharges: integer('max_charges').notNull().default(120),
    provider: text('provider').notNull(),
    /** Null until the aggregator answered; the same key asks again. */
    providerSubscriptionRef: text('provider_subscription_ref').unique(),
    authUrl: text('auth_url'),
    startAt: ts('start_at').notNull(),
    status: text('status').$type<BillingStatus>().notNull(),
    currentPeriodStart: ts('current_period_start'),
    currentPeriodEnd: ts('current_period_end'),
    cancelledAt: ts('cancelled_at'),
    /** Scoped to the caller (`<client>:<key>`). */
    idempotencyKey: text('idempotency_key').notNull().unique(),
    requestHash: text('request_hash').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('billing_subscriptions_party_idx').on(t.partyRef, t.createdAt),
    check(
      'billing_subscriptions_amounts_ck',
      sql`taxable_paise > 0 AND gst_paise >= 0 AND total_paise = taxable_paise + gst_paise`,
    ),
    check(
      'billing_subscriptions_purpose_ck',
      sql`${t.purpose} in ('pro_plan', 'project_fee')
        and (${t.purpose} = 'project_fee') = (${t.subjectRef} is not null)
        and ${t.maxCharges} between 1 and 120`,
    ),
    index('billing_subscriptions_subject_idx').on(t.subjectRef),
  ],
);

/** P4: one row per aggregator payment, with its entry and invoice made in the same transaction. */
export const billingCharges = pgTable(
  'billing_charges',
  {
    id: text('id').primaryKey(),
    subscriptionId: text('subscription_id')
      .notNull()
      .references(() => billingSubscriptions.id),
    partyRef: text('party_ref').notNull(),
    providerPaymentRef: text('provider_payment_ref').notNull().unique(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }).notNull(),
    periodStart: ts('period_start').notNull(),
    periodEnd: ts('period_end').notNull(),
    entryId: text('entry_id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    chargedAt: ts('charged_at').notNull(),
  },
  (t) => [
    index('billing_charges_subscription_idx').on(t.subscriptionId),
    index('billing_charges_charged_idx').on(t.chargedAt),
    check(
      'billing_charges_amounts_ck',
      sql`taxable_paise > 0 AND gst_paise >= 0 AND amount_paise = taxable_paise + gst_paise`,
    ),
  ],
);

// Sponsored placement (docs/design/sponsored-placement.md §6): a seller's monthly ad invoice, a
// receivable recovered from its payouts, and each recovery with the release it came out of.

export type AdInvoiceStatus = 'open' | 'recovered';

/** {Brand}'s tax invoice to a seller for a month's sponsored clicks, owed until recovered (A9). */
export const adInvoices = pgTable(
  'ad_invoices',
  {
    id: text('id').primaryKey(),
    /** core-api's statement (`adi_…`): one invoice per statement. */
    statementRef: text('statement_ref').notNull().unique(),
    payeeRef: text('payee_ref').notNull(),
    month: text('month').notNull(),
    clicks: integer('clicks').notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }).notNull(),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
    invoiceId: text('invoice_id').notNull(),
    /** Dr ads_receivable · Cr advertising_revenue, gst_output_fees_payable. */
    entryId: text('entry_id').notNull(),
    recoveredPaise: bigint('recovered_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    status: text('status').$type<AdInvoiceStatus>().notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('ad_invoices_payee_idx').on(t.payeeRef, t.status, t.createdAt),
    check(
      'ad_invoices_ck',
      sql`${t.taxablePaise} > 0 and ${t.gstPaise} >= 0
        and ${t.totalPaise} = ${t.taxablePaise} + ${t.gstPaise}
        and ${t.recoveredPaise} >= 0 and ${t.recoveredPaise} <= ${t.totalPaise}
        and ${t.status} in ('open', 'recovered')
        and (${t.status} = 'recovered') = (${t.recoveredPaise} = ${t.totalPaise})`,
    ),
  ],
);

/** What a release took from its payout for an ad invoice (A9). */
export const adRecoveries = pgTable(
  'ad_recoveries',
  {
    id: text('id').primaryKey(),
    adInvoiceId: text('ad_invoice_id').notNull(),
    /** The release it came out of; its payout is the hold's. */
    holdId: text('hold_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** Dr vendor_payable · Cr ads_receivable. */
    entryId: text('entry_id').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ad_recoveries_invoice_hold_uq').on(t.adInvoiceId, t.holdId),
    index('ad_recoveries_hold_idx').on(t.holdId),
    check('ad_recoveries_amount_ck', sql`${t.amountPaise} > 0`),
  ],
);

/**
 * A worker's payout details for a business's wage runs (wage-payouts.md §2, W2; FN TP-04): the UPI
 * id or the account number sealed with PAYMENTS_DATA_KEY, a masked form, one active a worker.
 */
export const wageBeneficiaries = pgTable(
  'wage_beneficiaries',
  {
    id: text('id').primaryKey(),
    /** The business paying (core-api's organisation id). */
    payerRef: text('payer_ref').notNull(),
    /** The worker (core-api's labour profile id). */
    workerRef: text('worker_ref').notNull(),
    method: text('method').$type<'upi' | 'bank'>().notNull(),
    detailsEnc: text('details_enc').notNull(),
    ifsc: text('ifsc'),
    masked: text('masked').notNull(),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref').notNull(),
    status: text('status').$type<'active' | 'replaced'>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('wage_beneficiaries_active_uq')
      .on(t.payerRef, t.workerRef)
      .where(sql`${t.status} = 'active'`),
    check(
      'wage_beneficiaries_ck',
      sql`${t.method} in ('upi', 'bank') and ${t.status} in ('active', 'replaced') and (${t.method} = 'bank') = (${t.ifsc} is not null)`,
    ),
  ],
);

/** One payout of one wage line, ever (wage-payouts.md W3): the business's own account pays it. */
export const wagePayouts = pgTable(
  'wage_payouts',
  {
    id: text('id').primaryKey(),
    payerRef: text('payer_ref').notNull(),
    runRef: text('run_ref').notNull(),
    lineRef: text('line_ref').notNull(),
    beneficiaryId: text('beneficiary_id')
      .notNull()
      .references(() => wageBeneficiaries.id),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<'processing' | 'paid' | 'failed'>().notNull(),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    failureCode: text('failure_code'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('wage_payouts_line_uq').on(t.lineRef),
    index('wage_payouts_run_idx').on(t.payerRef, t.runRef),
    check(
      'wage_payouts_ck',
      sql`${t.amountPaise} > 0 and ${t.status} in ('processing', 'paid', 'failed') and (${t.status} = 'failed') = (${t.failureCode} is not null)`,
    ),
  ],
);

// Money edges (docs/design/money-edges.md, FG-12): a refund owed to a buyer after its supplier
// was paid out becomes the supplier's debt, set off against its next payouts (M2).

export type SetOffStatus = 'open' | 'recovered' | 'written_off' | 'cancelled';

/**
 * What a payee owes back after {Brand} refunded its buyer from its own money because the hold was
 * already paid out (M2): recovered from the payee's next releases, oldest first, through the
 * ledger, or written off by two Finance people. Cancelled when the buyer's refund fails.
 */
export const setOffs = pgTable(
  'set_offs',
  {
    id: text('id').primaryKey(),
    payeeRef: text('payee_ref').notNull(),
    payeeKind: text('payee_kind').$type<'vendor' | 'seller'>().notNull(),
    /** The hold whose refund the payee owes: it was released (in part or whole) to the payee. */
    holdId: text('hold_id').notNull(),
    /** {Brand}'s own refund to the buyer (`kind = 'platform'`) that this recovers. */
    refundId: text('refund_id').notNull().unique(),
    /** The caller's own reference for why (core-api's payout recovery). */
    sourceRef: text('source_ref').notNull(),
    reason: text('reason').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    recoveredPaise: bigint('recovered_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    writtenOffPaise: bigint('written_off_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    status: text('status').$type<SetOffStatus>().notNull(),
    /** Dr payee_set_off_receivable · Cr promotion_expense: the refund's cost moved to the payee. */
    entryId: text('entry_id').notNull(),
    writeOffRequestedBy: text('write_off_requested_by'),
    writeOffRequestedAt: ts('write_off_requested_at'),
    writeOffNote: text('write_off_note'),
    writtenOffBy: text('written_off_by'),
    writtenOffAt: ts('written_off_at'),
    /** Dr write_offs · Cr payee_set_off_receivable, for what was left when it was written off. */
    writeOffEntryId: text('write_off_entry_id'),
    cancelledAt: ts('cancelled_at'),
    openedBy: text('opened_by').notNull(),
    requestKey: text('request_key').notNull().unique(),
    requestHash: text('request_hash').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('set_offs_payee_idx').on(t.payeeRef, t.status, t.createdAt),
    index('set_offs_status_idx').on(t.status, t.createdAt),
    // One live set-off per caller's source; a cancelled one (its refund failed) may be asked again.
    uniqueIndex('set_offs_source_uq')
      .on(t.openedBy, t.sourceRef)
      .where(sql`${t.status} <> 'cancelled'`),
    check(
      'set_offs_ck',
      sql`${t.amountPaise} > 0 and ${t.recoveredPaise} >= 0 and ${t.writtenOffPaise} >= 0
        and ${t.recoveredPaise} + ${t.writtenOffPaise} <= ${t.amountPaise}
        and ${t.status} in ('open', 'recovered', 'written_off', 'cancelled')
        and (${t.status} = 'recovered') = (${t.recoveredPaise} = ${t.amountPaise})
        and (${t.status} = 'written_off') = (${t.writtenOffPaise} > 0)
        and (${t.status} <> 'cancelled' or ${t.recoveredPaise} = 0)`,
    ),
  ],
);

/** What one release took from its payout for a set-off (M2): one row per set-off and release. */
export const setOffRecoveries = pgTable(
  'set_off_recoveries',
  {
    id: text('id').primaryKey(),
    setOffId: text('set_off_id').notNull(),
    /** The release (`release_breakdowns.id`) whose payout it came out of. */
    releaseId: text('release_id').notNull(),
    holdId: text('hold_id').notNull(),
    payeeRef: text('payee_ref').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** Dr vendor_payable · Cr payee_set_off_receivable. */
    entryId: text('entry_id').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('set_off_recoveries_uq').on(t.setOffId, t.releaseId),
    index('set_off_recoveries_payee_idx').on(t.payeeRef, t.createdAt),
    check('set_off_recoveries_amount_ck', sql`${t.amountPaise} > 0`),
  ],
);
