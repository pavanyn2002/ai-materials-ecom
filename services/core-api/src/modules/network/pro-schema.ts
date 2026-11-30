// The Pro subscription's tables (docs/design/pro-subscription.md §2): one row per vendor business,
// made by its first trial or subscription, and the charges Payments told Network of. No personal
// data: organisations, member ids and Payments' ids only.
import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { ProStatus } from './pro-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const networkProSubscriptions = pgTable(
  'network_pro_subscriptions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull().unique(),
    status: text('status').$type<ProStatus>().notNull(),
    /** P2: kept for good, so the trial is once per business. */
    trialStartedAt: ts('trial_started_at'),
    trialEndsAt: ts('trial_ends_at'),
    /** The end of the last period charged; null before the first charge. */
    paidThrough: ts('paid_through'),
    /** Payments' latest subscription (`bsu_…`). */
    paymentsSubscriptionId: text('payments_subscription_id'),
    /** The price the latest subscription froze (P3). */
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }),
    totalPaise: bigint('total_paise', { mode: 'bigint' }),
    /** The business's own Idempotency-Key of that subscription: the same key answers again. */
    subscribeKey: text('subscribe_key'),
    /** The aggregator's page to authorise the mandate, while pending. */
    authUrl: text('auth_url'),
    cancelledAt: ts('cancelled_at'),
    cancelledBy: text('cancelled_by'),
    cancelReason: text('cancel_reason'),
    createdBy: text('created_by').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('network_pro_subscriptions_status_idx').on(t.status),
    // §3's states; the frozen price whole or not at all, its total the taxable value and GST (P3).
    check(
      'network_pro_subscriptions_ck',
      sql`${t.status} in ('trialing', 'pending', 'authorised', 'active', 'halted', 'cancelled')
        and (num_nulls(${t.taxablePaise}, ${t.gstPaise}, ${t.totalPaise}) = 3
          or (num_nulls(${t.taxablePaise}, ${t.gstPaise}, ${t.totalPaise}) = 0
            and ${t.totalPaise} = ${t.taxablePaise} + ${t.gstPaise}))`,
    ),
  ],
);

/** Payments' charges as its events told them (§2): the local copy Pro lists. */
export const networkProCharges = pgTable(
  'network_pro_charges',
  {
    chargeId: text('charge_id').primaryKey(),
    orgId: text('org_id').notNull(),
    paymentsSubscriptionId: text('payments_subscription_id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    periodStart: ts('period_start').notNull(),
    periodEnd: ts('period_end').notNull(),
    chargedAt: ts('charged_at').notNull(),
  },
  (t) => [index('network_pro_charges_org_idx').on(t.orgId, t.chargedAt)],
);

export type ProSubscription = typeof networkProSubscriptions.$inferSelect;
export type ProCharge = typeof networkProCharges.$inferSelect;
