// Quick jobs table (docs/design/quick-jobs.md §2). The customer's notes may hold personal data and
// are never logged; the site's address stays in Identity, with its city, pincode and state copied
// for matching and the place of supply.
import { sql } from 'drizzle-orm';
import {
  bigint,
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
import type { ItemRef } from '../customise';
import type { QuickJobStatus } from '@platform/contracts/statuses';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** Who carries the job's GST (Q5): the registered vendor, or the platform under s.9(5). */
export type GstPayer = 'vendor' | 'platform';

export const quickJobs = pgTable(
  'quick_jobs',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    /** The package quote it was booked from; null only for an AMC visit (amc-plans.md §2). */
    packageQuoteId: text('package_quote_id'),
    serviceCode: text('service_code').notNull(),
    packageName: text('package_name').notNull(),
    quantity: text('quantity').notNull(),
    unit: text('unit').notNull(),
    addressId: text('address_id').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    /** The site's GST state code, the place of supply (invoices-and-tax.md §2). */
    siteStateCode: text('site_state_code').notNull(),
    notes: text('notes'),
    /** Null only for an installation not scheduled yet (installation.md N4). */
    startsAt: ts('starts_at'),
    minutes: integer('minutes').notNull(),
    /** The Scheduling booking holding the vendor's time (Q3); null once let go. */
    bookingId: text('booking_id'),
    /** The vendor whose calendar holds the time: proposed, then confirmed by Ops. */
    vendorOrgId: text('vendor_org_id'),
    /** Vendors that declined this job; never proposed for it again. */
    declinedBy: text('declined_by')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Fixed when Ops confirms the vendor (Q5): its own supply, or the platform's s.9(5). */
    gstPayer: text('gst_payer').$type<GstPayer>(),
    amountPaise: paise('amount_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    feePaise: paise('fee_paise').notNull(),
    feeGstPaise: paise('fee_gst_paise').notNull(),
    intentId: text('intent_id'),
    holdId: text('hold_id'),
    status: text('status').$type<QuickJobStatus>().notNull(),
    proofPhotoIds: text('proof_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    completedAt: ts('completed_at'),
    autoReleaseAt: ts('auto_release_at'),
    /** When the overdue sweep last tried to release it: next tried 15 minutes on, last (§8). */
    releaseTriedAt: ts('release_tried_at'),
    /** When the sweep last asked for a cancellation's refund, as above (Q6). */
    refundTriedAt: ts('refund_tried_at'),
    /** A split's refund to the customer (dispute-settlement.md); the rest is released. */
    splitRefundPaise: paise('split_refund_paise'),
    /** When Payments confirmed the split's refund: the release may follow. */
    splitRefundedAt: ts('split_refunded_at'),
    issue: text('issue'),
    releasedAt: ts('released_at'),
    cancelReason: text('cancel_reason'),
    cancelledBy: text('cancelled_by').$type<'customer' | 'staff' | 'system'>(),
    confirmedAt: ts('confirmed_at'),
    confirmedBy: text('confirmed_by'),
    acceptedAt: ts('accepted_at'),
    /** An installation's goods: the seller order and its line (installation.md §2, N6). */
    orderId: text('order_id'),
    variantId: text('variant_id'),
    /** When the installation's goods order was delivered: it may be scheduled then (N4). */
    deliveredAt: ts('delivered_at'),
    /** An AMC visit: its plan's subscription, its number and its due date (amc-plans.md §2). */
    amcSubscriptionId: text('amc_subscription_id'),
    amcVisitNo: integer('amc_visit_no'),
    dueOn: date('due_on', { mode: 'string' }),
    /** The stage template revision it was booked under (adaptability.md §5.1, A3); null: shipped. */
    stageTemplate: jsonb('stage_template').$type<ItemRef>(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * Custom fields' values by field name (adaptability.md §6.1, D-ADAPT-9): read and written only
     * through the customise module, which strips what a caller may not read.
     */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // §6.1: filters by containment; each filterable field also gets an expression index from
    // the activation job (`cfx_…`, not in this schema).
    index('quick_jobs_custom_gin').using('gin', t.custom),
    check(
      'quick_jobs_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    // A city-scoped queue's PIN prefix condition (cities.md C7, L3).
    index('quick_jobs_pincode_idx').on(t.pincode.op('text_pattern_ops')),
    check(
      'quick_jobs_money_ck',
      sql`${t.amountPaise} > 0 and ${t.gstPaise} >= 0 and ${t.taxablePaise} > 0 and ${t.amountPaise} = ${t.gstPaise} + ${t.taxablePaise} and ${t.feePaise} >= 0 and ${t.feeGstPaise} >= 0`,
    ),
    // amc-plans.md §2: a visit's three fields come together, and only a visit has no quote.
    check(
      'quick_jobs_amc_ck',
      sql`((${t.amcSubscriptionId} is null) = (${t.amcVisitNo} is null) and (${t.amcSubscriptionId} is null) = (${t.dueOn} is null) and (${t.packageQuoteId} is null) = (${t.amcSubscriptionId} is not null) and (${t.amcVisitNo} is null or ${t.amcVisitNo} between 1 and 12))`,
    ),
    index('quick_jobs_status_idx').on(t.status, t.startsAt),
    index('quick_jobs_vendor_idx').on(t.vendorOrgId, t.status),
    index('quick_jobs_customer_idx').on(t.customerId, t.createdAt),
    uniqueIndex('quick_jobs_hold_uq').on(t.holdId),
    // Q7: a package quote books one live job.
    uniqueIndex('quick_jobs_package_quote_uq')
      .on(t.packageQuoteId)
      .where(sql`${t.status} not in ('cancelled', 'refunding', 'refunded')`),
    // installation.md N6: an order line has one live installation.
    uniqueIndex('quick_jobs_order_line_uq')
      .on(t.orderId, t.variantId)
      .where(sql`${t.status} not in ('cancelled', 'refunding', 'refunded')`),
    // amc-plans.md A5: one visit per (subscription, visit number).
    uniqueIndex('quick_jobs_amc_visit_uq').on(t.amcSubscriptionId, t.amcVisitNo),
  ],
);

export type QuickJob = typeof quickJobs.$inferSelect;
