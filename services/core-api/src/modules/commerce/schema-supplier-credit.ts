// Supplier-funded buyer credit (docs/design/supplier-credit.md §3; TD-17): the supplier's
// opt-in, a credit account per supplier and buying business, one entry per order placed on it, the
// payments the supplier records and the over-limit approvals it gives. The platform keeps the book
// and never the money (SC1). Migration 0193.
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
} from 'drizzle-orm/pg-core';
import { materialsOrders } from './schema';
import { BOOK_KINDS, type BookKind } from './supplier-credit-book-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const CREDIT_ACCOUNT_STATUSES = ['active', 'paused', 'closed'] as const;
export type CreditAccountStatus = (typeof CREDIT_ACCOUNT_STATUSES)[number];
/** An entry is open until what is owed on it is paid or reversed away; due is read from its day. */
export const CREDIT_ENTRY_STATUSES = ['open', 'paid', 'reversed'] as const;
export type CreditEntryStatus = (typeof CREDIT_ENTRY_STATUSES)[number];
export const CREDIT_PAYMENT_METHODS = ['bank_transfer', 'upi', 'cheque', 'cash', 'other'] as const;
export type CreditPaymentMethod = (typeof CREDIT_PAYMENT_METHODS)[number];
export const CREDIT_OVER_LIMIT_STATUSES = [
  'asked',
  'approved',
  'refused',
  'used',
  'expired',
  'withdrawn',
] as const;
export type CreditOverLimitStatus = (typeof CREDIT_OVER_LIMIT_STATUSES)[number];

/** A payment's share in one entry, as the supplier's record allocated it. */
export interface CreditAllocation {
  entryId: string;
  /** Paise, as a decimal string. */
  paise: string;
}

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

/** D3: a supplier's own switch; off until it opts in from Seller Hub. */
export const commerceSupplierCreditSuppliers = pgTable(
  'commerce_supplier_credit_suppliers',
  {
    supplierOrgId: text('supplier_org_id').primaryKey(),
    offered: boolean('offered').notNull(),
    updatedBy: text('updated_by').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [check('commerce_supplier_credit_suppliers_ck', sql`${t.version} >= 1`)],
);
export type CreditSupplier = typeof commerceSupplierCreditSuppliers.$inferSelect;

/** D2: one account per supplier organisation and buying business, whatever outlet or site. */
export const commerceSupplierCreditAccounts = pgTable(
  'commerce_supplier_credit_accounts',
  {
    id: text('id').primaryKey(),
    supplierOrgId: text('supplier_org_id').notNull(),
    buyerOrgId: text('buyer_org_id').notNull(),
    status: text('status').$type<CreditAccountStatus>().notNull(),
    limitPaise: bigint('limit_paise', { mode: 'bigint' }).notNull(),
    termsDays: integer('terms_days').notNull(),
    /** Q7: the terms' version, bumped when the limit or days change; the buyer accepts a version. */
    termsVersion: integer('terms_version').notNull(),
    acceptedVersion: integer('accepted_version'),
    acceptedBy: text('accepted_by'),
    acceptedAt: ts('accepted_at'),
    /** D10: money the supplier recorded that no entry has taken yet; never negative. */
    unallocatedPaise: bigint('unallocated_paise', { mode: 'bigint' }).notNull(),
    openedBy: text('opened_by').notNull(),
    pausedReason: text('paused_reason'),
    /** D15: Ops paused it; the supplier cannot lift that, only Ops can resume it. */
    opsHold: boolean('ops_hold').notNull(),
    /**
     * FG-03 (msme-payments.md MP1, migration 0227): the supplier says the days are agreed with the
     * buyer in writing; part of the terms the buyer accepts. Decides an MSME supplier's cap.
     */
    writtenAgreement: boolean('written_agreement').notNull().default(false),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_supplier_credit_accounts_pair_uq').on(t.supplierOrgId, t.buyerOrgId),
    index('commerce_supplier_credit_accounts_buyer_idx').on(t.buyerOrgId, t.status),
    check(
      'commerce_supplier_credit_accounts_ck',
      sql`${t.status} in (${sql.raw(list(CREDIT_ACCOUNT_STATUSES))}) and ${t.limitPaise} > 0 and ${t.termsDays} between 1 and 365 and ${t.termsVersion} >= 1 and ${t.unallocatedPaise} >= 0 and (${t.acceptedVersion} is null) = (${t.acceptedAt} is null) and (${t.acceptedVersion} is null) = (${t.acceptedBy} is null) and (${t.status} <> 'paused' or ${t.pausedReason} is not null) and (${t.pausedReason} is null or char_length(${t.pausedReason}) between 3 and 500) and ${t.supplierOrgId} <> ${t.buyerOrgId} and ${t.version} >= 1`,
    ),
  ],
);
export type CreditAccount = typeof commerceSupplierCreditAccounts.$inferSelect;

/** D6, D8, D11, D12: one order placed on credit: what it came to, what is paid and reversed. */
export const commerceSupplierCreditEntries = pgTable(
  'commerce_supplier_credit_entries',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => commerceSupplierCreditAccounts.id),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    checkoutId: text('checkout_id').notNull(),
    holdId: text('hold_id').notNull(),
    /** The order's goods, freight and GST. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** The account's days when the order was placed: the terms the buyer accepted (D8). */
    termsDays: integer('terms_days').notNull(),
    reversedPaise: bigint('reversed_paise', { mode: 'bigint' }).notNull(),
    paidPaise: bigint('paid_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<CreditEntryStatus>().notNull(),
    /** D11: its hold carries an open dispute at Payments, as last looked at. */
    disputed: boolean('disputed').notNull(),
    /** IST days: the order delivered in full, and that day plus the account's terms (D8). */
    deliveredOn: date('delivered_on', { mode: 'string' }),
    dueOn: date('due_on', { mode: 'string' }),
    overLimitId: text('over_limit_id'),
    /** SC3: the refunds already given back, so none is taken twice. */
    reversalIds: jsonb('reversal_ids').$type<string[]>().notNull(),
    /** D13: the reminder offsets already sent, each once. */
    remindedOffsets: jsonb('reminded_offsets').$type<number[]>().notNull(),
    /**
     * FG-03 (msme-payments.md MP2, migration 0227): the supplier's Udyam number when the order was
     * placed under the MSMED Act's days (null: not), and whether the days were agreed in writing.
     */
    udyamNumber: text('udyam_number'),
    writtenAgreement: boolean('written_agreement').notNull().default(false),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_supplier_credit_entries_order_uq').on(t.orderId),
    index('commerce_supplier_credit_entries_account_idx').on(t.accountId, t.status),
    index('commerce_supplier_credit_entries_due_idx')
      .on(t.dueOn)
      .where(sql`${t.status} = 'open'`),
    check(
      'commerce_supplier_credit_entries_udyam_ck',
      sql`${t.udyamNumber} is null or ${t.udyamNumber} ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$'`,
    ),
    check(
      'commerce_supplier_credit_entries_ck',
      sql`${t.status} in (${sql.raw(list(CREDIT_ENTRY_STATUSES))}) and ${t.amountPaise} > 0 and ${t.termsDays} between 1 and 365 and ${t.reversedPaise} >= 0 and ${t.paidPaise} >= 0 and ${t.reversedPaise} + ${t.paidPaise} <= ${t.amountPaise} and (${t.status} = 'reversed') = (${t.reversedPaise} = ${t.amountPaise}) and (${t.status} = 'paid') = (${t.reversedPaise} < ${t.amountPaise} and ${t.reversedPaise} + ${t.paidPaise} = ${t.amountPaise}) and (${t.deliveredOn} is null) = (${t.dueOn} is null) and jsonb_typeof(${t.reversalIds}) = 'array' and jsonb_typeof(${t.remindedOffsets}) = 'array' and ${t.version} >= 1`,
    ),
  ],
);
export type CreditEntry = typeof commerceSupplierCreditEntries.$inferSelect;

/** D10: a payment the supplier says it received, and how it was applied; reversed, never edited. */
export const commerceSupplierCreditPayments = pgTable(
  'commerce_supplier_credit_payments',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => commerceSupplierCreditAccounts.id),
    supplierOrgId: text('supplier_org_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    receivedOn: date('received_on', { mode: 'string' }).notNull(),
    method: text('method').$type<CreditPaymentMethod>().notNull(),
    /** Free text that may name a person: registered for erasure (D14). */
    reference: text('reference'),
    note: text('note'),
    allocations: jsonb('allocations').$type<CreditAllocation[]>().notNull(),
    /** What no entry has taken yet; the account's `unallocated_paise` is their sum. */
    unallocatedPaise: bigint('unallocated_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<'recorded' | 'reversed'>().notNull(),
    recordedBy: text('recorded_by').notNull(),
    reversedBy: text('reversed_by'),
    reversedAt: ts('reversed_at'),
    reverseReason: text('reverse_reason'),
    /** The supplier's retry key: the same key again answers the same payment. */
    requestKey: text('request_key').notNull(),
    /** The buyer's "this is not ours": a note to the supplier; nothing changes by itself. */
    flaggedBy: text('flagged_by'),
    flaggedAt: ts('flagged_at'),
    flagNote: text('flag_note'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_supplier_credit_payments_key_uq').on(t.supplierOrgId, t.requestKey),
    index('commerce_supplier_credit_payments_account_idx').on(t.accountId, t.receivedOn),
    check(
      'commerce_supplier_credit_payments_ck',
      sql`${t.method} in (${sql.raw(list(CREDIT_PAYMENT_METHODS))}) and ${t.amountPaise} > 0 and ${t.unallocatedPaise} between 0 and ${t.amountPaise} and ${t.status} in ('recorded', 'reversed') and (${t.status} = 'reversed') = (${t.reversedAt} is not null) and (${t.reversedAt} is null) = (${t.reversedBy} is null) and (${t.reversedAt} is null) = (${t.reverseReason} is null) and (${t.reverseReason} is null or char_length(${t.reverseReason}) between 3 and 500) and (${t.reference} is null or char_length(${t.reference}) between 1 and 120) and (${t.note} is null or char_length(${t.note}) between 1 and 500) and (${t.flaggedAt} is null) = (${t.flaggedBy} is null) and (${t.flagNote} is null or char_length(${t.flagNote}) between 3 and 500) and jsonb_typeof(${t.allocations}) = 'array' and char_length(${t.requestKey}) between 8 and 80 and ${t.version} >= 1`,
    ),
  ],
);
export type CreditPayment = typeof commerceSupplierCreditPayments.$inferSelect;

/** D7: the supplier's approval of one checkout over the limit, for one amount, used once. */
export const commerceSupplierCreditOverLimits = pgTable(
  'commerce_supplier_credit_over_limits',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => commerceSupplierCreditAccounts.id),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<CreditOverLimitStatus>().notNull(),
    askedBy: text('asked_by').notNull(),
    note: text('note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionReason: text('decision_reason'),
    /** Set when approved: within these hours one checkout of at most the amount goes through. */
    expiresAt: ts('expires_at'),
    checkoutId: text('checkout_id'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_supplier_credit_over_limits_account_idx').on(t.accountId, t.status),
    check(
      'commerce_supplier_credit_over_limits_ck',
      sql`${t.status} in (${sql.raw(list(CREDIT_OVER_LIMIT_STATUSES))}) and ${t.amountPaise} > 0 and (${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.decidedAt} is null) = (${t.status} in ('asked', 'withdrawn')) and (${t.status} = 'used') = (${t.checkoutId} is not null) and (${t.note} is null or char_length(${t.note}) between 3 and 500) and (${t.decisionReason} is null or char_length(${t.decisionReason}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type CreditOverLimit = typeof commerceSupplierCreditOverLimits.$inferSelect;

/**
 * §12 (migration 0225): the credit book, what the buying business owes the supplier on the account,
 * one dated movement per change (an order drawn or given back, a payment recorded or reversed),
 * written in the change's own transaction and kept as written (a trigger refuses changes, CB3).
 * Its sum is the account's owed less paid ahead (CB1). No personal data.
 */
export const commerceSupplierCreditMovements = pgTable(
  'commerce_supplier_credit_movements',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => commerceSupplierCreditAccounts.id),
    supplierOrgId: text('supplier_org_id').notNull(),
    buyerOrgId: text('buyer_org_id').notNull(),
    kind: text('kind').$type<BookKind>().notNull(),
    /** Signed: + adds to what the buyer owes. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    occurredAt: ts('occurred_at').notNull(),
    orderId: text('order_id').references(() => materialsOrders.id),
    paymentId: text('payment_id').references(() => commerceSupplierCreditPayments.id),
    /** The record it comes from: the entry, `<entry>:<reversal key>` or the payment. */
    ref: text('ref').notNull(),
    postedAt: ts('posted_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_supplier_credit_movements_fact_uq').on(t.accountId, t.kind, t.ref),
    index('commerce_supplier_credit_movements_account_idx').on(t.accountId, t.occurredAt),
    index('commerce_supplier_credit_movements_supplier_idx').on(t.supplierOrgId, t.occurredAt),
    check(
      'commerce_supplier_credit_movements_ck',
      sql`${t.kind} in (${sql.raw(list(BOOK_KINDS))}) and ${t.amountPaise} <> 0 and (${t.kind} in ('drawn', 'payment_reversed')) = (${t.amountPaise} > 0) and (${t.kind} in ('drawn', 'given_back')) = (${t.orderId} is not null) and (${t.kind} in ('paid', 'payment_reversed')) = (${t.paymentId} is not null) and char_length(${t.ref}) between 1 and 200`,
    ),
  ],
);
export type CreditMovement = typeof commerceSupplierCreditMovements.$inferSelect;
