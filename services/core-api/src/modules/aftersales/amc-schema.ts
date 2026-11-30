// AMC plan tables (docs/design/amc-plans.md §2). A subscription freezes its plan and its city's
// price when bought (A1); its visits are quick jobs in Projects, each paid into its own hold.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { AmcStatus, CancelledBy, PlanStatus } from './amc-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const aftersalesAmcPlans = pgTable(
  'aftersales_amc_plans',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    summary: text('summary').notNull(),
    serviceCode: text('service_code').notNull(),
    /** A quick-job package of the service: one visit's work and its length. */
    packageId: text('package_id').notNull(),
    visitsPerYear: integer('visits_per_year').notNull(),
    status: text('status').$type<PlanStatus>().notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('aftersales_amc_plans_status_idx').on(t.status, t.name),
    check(
      'aftersales_amc_plans_ck',
      sql`${t.status} in ('draft', 'active', 'archived')
        and ${t.visitsPerYear} between 1 and 12
        and char_length(${t.name}) between 1 and 80
        and char_length(${t.summary}) <= 500`,
    ),
  ],
);

/** A plan is offered in a city only with a price there: the year's taxable value. */
export const aftersalesAmcPrices = pgTable(
  'aftersales_amc_prices',
  {
    planId: text('plan_id').notNull(),
    city: text('city').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.city] }),
    check('aftersales_amc_prices_ck', sql`${t.taxablePaise} >= 100`),
  ],
);

export const aftersalesAmcSubscriptions = pgTable(
  'aftersales_amc_subscriptions',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    planId: text('plan_id').notNull(),
    planVersion: integer('plan_version').notNull(),
    /** Frozen from the plan when bought (A1). */
    name: text('name').notNull(),
    serviceCode: text('service_code').notNull(),
    packageId: text('package_id').notNull(),
    visits: integer('visits').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    /** What the customer pays: the visits' shares together (A1). */
    paidPaise: paise('paid_paise').notNull(),
    addressId: text('address_id').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    siteStateCode: text('site_state_code').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    /** The one payment: a split intent, one share per visit (A2). */
    intentId: text('intent_id').notNull(),
    /** The plan this one renews (Q7); one live renewal per plan (A5). */
    renewedFrom: text('renewed_from'),
    status: text('status').$type<AmcStatus>().notNull(),
    /** The latest visit whose window opening the customer was told of (§6). */
    notifiedVisitNo: integer('notified_visit_no').notNull().default(0),
    /** When the next visit's window opens: the sweep tells the customer then; null when none. */
    notifyOn: date('notify_on', { mode: 'string' }),
    /** Renewal reminders sent, 0–2 (Q7). */
    renewalReminders: integer('renewal_reminders').notNull().default(0),
    cancelReason: text('cancel_reason'),
    cancelledBy: text('cancelled_by').$type<CancelledBy>(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('aftersales_amc_subscriptions_status_idx').on(t.status, t.endsOn),
    index('aftersales_amc_subscriptions_notify_idx').on(t.status, t.notifyOn),
    index('aftersales_amc_subscriptions_customer_idx').on(t.customerId, t.createdAt),
    uniqueIndex('aftersales_amc_subscriptions_intent_uq').on(t.intentId),
    // A5: one live renewal per subscription; a renewal left unpaid lapses and frees it.
    uniqueIndex('aftersales_amc_subscriptions_renewal_uq')
      .on(t.renewedFrom)
      .where(sql`${t.renewedFrom} is not null and ${t.status} <> 'lapsed'`),
    check(
      'aftersales_amc_subscriptions_ck',
      sql`${t.status} in ('pending_payment', 'active', 'lapsed', 'cancelled', 'ended')
        and ${t.visits} between 1 and 12
        and ${t.taxablePaise} >= 100 * ${t.visits}
        and ${t.paidPaise} >= ${t.taxablePaise}
        and ${t.endsOn} > ${t.startsOn}
        and ${t.notifiedVisitNo} between 0 and ${t.visits}
        and ${t.renewalReminders} between 0 and 2
        and ((${t.status} = 'cancelled') = (${t.cancelledBy} is not null))
        and (${t.cancelledBy} is null or ${t.cancelledBy} in ('customer', 'staff'))`,
    ),
  ],
);

export type AmcPlan = typeof aftersalesAmcPlans.$inferSelect;
export type AmcPrice = typeof aftersalesAmcPrices.$inferSelect;
export type AmcSubscription = typeof aftersalesAmcSubscriptions.$inferSelect;
