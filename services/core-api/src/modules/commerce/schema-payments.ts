// Payment visibility (docs/design/payment-visibility.md §3; plan TD-12): each seller order's
// latest check against Payments with what it found and since when, and what a supplier owes back
// for a return refunded after it was paid. Migration 0186.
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
import type { BalanceDueRule, BalanceStatus } from './deposit-rules';
import type { StoredFinding } from './payment-check-rules';
import { materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Y4 to Y6: the order's latest check; findings keep when each began or was first seen. */
export const commercePaymentChecks = pgTable(
  'commerce_payment_checks',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    findings: jsonb('findings').$type<StoredFinding[]>().notNull(),
    checkedAt: ts('checked_at').notNull(),
    /** When a check last found nothing. */
    cleanAt: ts('clean_at'),
    /** Stuck return refunds handed back to the returns' recovery (Y7). */
    recovered: integer('recovered').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_payment_checks_checked_idx').on(t.checkedAt),
    check(
      'commerce_payment_checks_ck',
      sql`jsonb_typeof(${t.findings}) = 'array' and ${t.recovered} >= 0 and ${t.version} >= 1`,
    ),
  ],
);
export type PaymentCheckRow = typeof commercePaymentChecks.$inferSelect;

export const RECOVERY_STATUSES = ['open', 'recovered', 'waived'] as const;
export type RecoveryStatus = (typeof RECOVERY_STATUSES)[number];

/** Y8: a return's refund the supplier owes back, its hold having been paid out; once per return. */
export const commercePayoutRecoveries = pgTable(
  'commerce_payout_recoveries',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    returnId: text('return_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<RecoveryStatus>().notNull(),
    /** How it was recovered: a bank transfer's reference, a deduction agreed. */
    reference: text('reference'),
    /** Ops' words; never the buyer's. */
    note: text('note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    openedAt: ts('opened_at').notNull(),
    /**
     * FG-12 (money-edges.md M2): Payments' set-off that refunded the buyer from the platform's
     * money and recovers it from the supplier's next payouts; its refund; the attempt (a refund
     * that failed is asked again under a new key); the last refusal, and when it was tried.
     */
    setOffId: text('set_off_id'),
    setOffRefundId: text('set_off_refund_id'),
    setOffAttempt: integer('set_off_attempt').notNull().default(0),
    setOffError: text('set_off_error'),
    setOffTriedAt: ts('set_off_tried_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_payout_recoveries_return_uq').on(t.returnId),
    uniqueIndex('commerce_payout_recoveries_set_off_uq').on(t.setOffId),
    index('commerce_payout_recoveries_order_idx').on(t.orderId),
    index('commerce_payout_recoveries_seller_idx').on(t.sellerOrgId, t.status),
    check(
      'commerce_payout_recoveries_ck',
      sql`${t.status} in ('open', 'recovered', 'waived') and ${t.amountPaise} > 0 and (${t.status} = 'open') = (${t.decidedAt} is null) and (${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.status} <> 'recovered' or ${t.reference} is not null) and (${t.reference} is null or char_length(${t.reference}) between 3 and 100) and (${t.note} is null or char_length(${t.note}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type PayoutRecovery = typeof commercePayoutRecoveries.$inferSelect;

/**
 * TD-16 (partial-payments.md §3, D2 to D8): a supplier order placed with a deposit: its frozen
 * terms, what it still owes, and the open or last balance payment. Migration 0192. No personal
 * data: ids, amounts and times.
 */
export const commerceOrderBalances = pgTable(
  'commerce_order_balances',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    checkoutId: text('checkout_id').notNull(),
    percentBps: integer('percent_bps').notNull(),
    /** What the buyer paid of it at checkout, and what they owe: together its price to them. */
    depositPaise: bigint('deposit_paise', { mode: 'bigint' }).notNull(),
    balancePaise: bigint('balance_paise', { mode: 'bigint' }).notNull(),
    dueRule: text('due_rule').$type<BalanceDueRule>().notNull(),
    /** The rule's days to pay, as frozen (D3). */
    payDays: integer('pay_days').notNull(),
    status: text('status').$type<BalanceStatus>().notNull(),
    /** The open or last balance payment at Payments (a top-up intent), and when it lapses. */
    intentId: text('intent_id'),
    intentExpiresAt: ts('intent_expires_at'),
    /** Balance payments begun; each has its own key at Payments (D5). */
    attempt: integer('attempt').notNull(),
    paidAt: ts('paid_at'),
    cancelledAt: ts('cancelled_at'),
    /** When Ops' `balance_overdue` exception was opened (D7). */
    overdueAt: ts('overdue_at'),
    sweptAt: ts('swept_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_order_balances_sweep_idx').on(t.status, t.sweptAt),
    index('commerce_order_balances_checkout_idx').on(t.checkoutId),
    check(
      'commerce_order_balances_ck',
      sql`${t.status} in ('due', 'paid', 'cancelled') and ${t.dueRule} in ('before_dispatch', 'on_delivery') and ${t.percentBps} between 1 and 9999 and ${t.depositPaise} > 0 and ${t.balancePaise} > 0 and ${t.payDays} between 1 and 90 and ${t.attempt} >= 0 and (${t.status} = 'paid') = (${t.paidAt} is not null) and (${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and (${t.intentId} is null) = (${t.intentExpiresAt} is null) and ${t.version} >= 1`,
    ),
  ],
);
export type OrderBalance = typeof commerceOrderBalances.$inferSelect;

export const PART_RELEASE_STATUSES = ['asked', 'released', 'refused'] as const;
export type PartReleaseStatus = (typeof PART_RELEASE_STATUSES)[number];

/**
 * FG-12 (money-edges.md M1): an order's accepted goods paid out to the supplier while a shortage or
 * held goods keep the rest of its money disputed. Recorded `asked` (with its key and breakdown)
 * before Payments is called, so a lost answer is asked again exactly; `released` with Payments'
 * part number; `refused` when Payments refused it for good (nothing moved). Migration 0235.
 */
export const commerceOrderPartReleases = pgTable(
  'commerce_order_part_releases',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    seq: integer('seq').notNull(),
    /** The part's lines, priced as the order priced them (with debit notes' shares). */
    lines: jsonb('lines').$type<StoredPartLine[]>().notNull(),
    /** What it takes out of the hold: its goods and, on the first part, the order's freight. */
    releasedPaise: bigint('released_paise', { mode: 'bigint' }).notNull(),
    feePaise: bigint('fee_paise', { mode: 'bigint' }).notNull(),
    /** The breakdown as sent (wire), replayed exactly under the key. */
    breakdown: jsonb('breakdown').$type<Record<string, unknown>>().notNull(),
    requestKey: text('request_key').notNull().unique(),
    status: text('status').$type<PartReleaseStatus>().notNull(),
    paymentsPart: integer('payments_part'),
    failureCode: text('failure_code'),
    createdAt: ts('created_at').notNull(),
    releasedAt: ts('released_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_order_part_releases_seq_uq').on(t.orderId, t.seq),
    // One at a time: a part asked and not yet answered blocks the next.
    uniqueIndex('commerce_order_part_releases_asked_uq')
      .on(t.orderId)
      .where(sql`${t.status} = 'asked'`),
    index('commerce_order_part_releases_seller_idx').on(t.sellerOrgId, t.createdAt),
    check(
      'commerce_order_part_releases_ck',
      sql`${t.status} in ('asked', 'released', 'refused') and ${t.seq} >= 1
        and ${t.releasedPaise} > 0 and ${t.feePaise} >= 0 and ${t.feePaise} < ${t.releasedPaise}
        and jsonb_typeof(${t.lines}) = 'array' and ${t.version} >= 1
        and (${t.status} = 'released') = (${t.paymentsPart} is not null)
        and (${t.status} = 'released') = (${t.releasedAt} is not null)
        and (${t.status} <> 'refused' or ${t.failureCode} is not null)`,
    ),
  ],
);
export type OrderPartRelease = typeof commerceOrderPartReleases.$inferSelect;

/** One line of a part release, as stored (strings, as a refund line). */
export interface StoredPartLine {
  lineNo: number;
  quantity: number;
  taxablePaise: string;
  gstPaise: string;
  totalPaise: string;
  levies?: { code: string; amountPaise: string }[];
  levyPaise?: string;
}
