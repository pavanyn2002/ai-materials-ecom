// Enquiry tables (docs/design/adaptability.md §5.2; R3-22): partners' offerings on a line, the
// customers' enquiries about them, and each enquiry's booking with its money mode. No phone, name
// or address of the customer is kept here: the CRM lead holds the contact (sealed), Scheduling the
// visit, Payments the money. Custom fields (§6.1) on offerings and enquiries, never on bookings.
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
import type { ReraExemption } from './rera-rules';
import type { ItemRef } from '../customise';
import type {
  BookingStatus,
  CancellationRule,
  EnquiryParty,
  EnquiryStatus,
  MoneyMode,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type OfferingStatus = 'draft' | 'published' | 'archived';

/** Custom fields' column, index and CHECK (§6.1), as every record type has them. */
const customColumn = () => jsonb('custom').$type<Record<string, unknown>>().notNull().default({});

export const enquiryOfferings = pgTable(
  'enquiry_offerings',
  {
    id: text('id').primaryKey(),
    partnerOrgId: text('partner_org_id').notNull(),
    lineCode: text('line_code').notNull(),
    /** The line's catalogue service when it was made, for its custom fields' scope. */
    serviceCode: text('service_code').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    city: text('city').notNull(),
    /** The two-letter state, for the release's place of supply (invoices-and-tax.md). */
    stateCode: text('state_code').notNull(),
    pincode: text('pincode').notNull(),
    /** GST included; optional (a line priced by the offering needs it to book). */
    pricePaise: bigint('price_paise', { mode: 'bigint' }),
    /** Public catalogue images (Media ids), in order. */
    photos: text('photos')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The line's required documents by code: the partner's own Media attachments. */
    documents: jsonb('documents').$type<Record<string, string>>().notNull().default({}),
    /**
     * FG-04: on a property-sale line, the promoter's RERA project registration number as the
     * state's RERA prints it, or why there is none (rera-rules.ts); never both.
     */
    reraProjectNumber: text('rera_project_number'),
    reraExemption: text('rera_exemption').$type<ReraExemption>(),
    status: text('status').$type<OfferingStatus>().notNull(),
    publishedAt: ts('published_at'),
    archivedAt: ts('archived_at'),
    archivedBy: text('archived_by'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    custom: customColumn(),
  },
  (t) => [
    index('enquiry_offerings_line_idx').on(t.lineCode, t.status, t.city),
    index('enquiry_offerings_partner_idx').on(t.partnerOrgId, t.status),
    index('enquiry_offerings_custom_gin').using('gin', t.custom),
    check(
      'enquiry_offerings_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    check(
      'enquiry_offerings_ck',
      sql`${t.status} in ('draft', 'published', 'archived')
        and ${t.lineCode} ~ '^[a-z][a-z0-9_]{1,39}$'
        and (${t.pricePaise} is null or ${t.pricePaise} > 0)
        and cardinality(${t.photos}) <= 12
        and jsonb_typeof(${t.documents}) = 'object'
        and char_length(${t.title}) between 1 and 120
        and char_length(${t.summary}) <= 2000
        and ${t.pincode} ~ '^[1-9][0-9]{5}$'
        and ${t.stateCode} ~ '^[A-Z]{2}$'
        and (${t.status} <> 'published' or ${t.publishedAt} is not null)`,
    ),
    check(
      'enquiry_offerings_rera_ck',
      sql`(${t.reraProjectNumber} is null or char_length(${t.reraProjectNumber}) between 5 and 80)
        and (${t.reraExemption} is null or ${t.reraExemption} in ('resale', 'small_project'))
        and (${t.reraProjectNumber} is null or ${t.reraExemption} is null)`,
    ),
  ],
);

export const enquiries = pgTable(
  'enquiries',
  {
    id: text('id').primaryKey(),
    lineCode: text('line_code').notNull(),
    /** The `enquiry_line` revision it was made under (A3): later revisions apply to new ones. */
    lineRef: jsonb('line_ref').$type<ItemRef>().notNull(),
    offeringId: text('offering_id')
      .notNull()
      .references(() => enquiryOfferings.id),
    partnerOrgId: text('partner_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    /** The CRM lead it is linked to (crm.md L1: the customer's open lead for their number). */
    leadId: text('lead_id'),
    serviceCode: text('service_code').notNull(),
    /** The offering's place, for staff scoped to cities (cities.md C7). */
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    status: text('status').$type<EnquiryStatus>().notNull(),
    /** What the customer wrote: personal data, erased on request. */
    message: text('message'),
    /** The current visit (Scheduling's `viewing` booking), if one is booked. */
    visitBookingId: text('visit_booking_id'),
    visitStartsAt: ts('visit_starts_at'),
    visitedAt: ts('visited_at'),
    /** Why it was lost or cancelled, and by whom; reasons are erased with the person. */
    endReason: text('end_reason'),
    endedBy: text('ended_by').$type<EnquiryParty>(),
    closedAt: ts('closed_at'),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    custom: customColumn(),
  },
  (t) => [
    index('enquiries_customer_idx').on(t.customerId, t.createdAt),
    index('enquiries_partner_idx').on(t.partnerOrgId, t.status),
    index('enquiries_queue_idx').on(t.status, t.updatedAt),
    index('enquiries_offering_idx').on(t.offeringId),
    index('enquiries_custom_gin').using('gin', t.custom),
    check(
      'enquiries_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    check(
      'enquiries_ck',
      sql`${t.status} in ('new', 'contacted', 'visit_scheduled', 'visited', 'booking_requested', 'booked', 'closed', 'lost', 'cancelled')
        and (${t.message} is null or char_length(${t.message}) <= 2000)
        and (${t.endReason} is null or char_length(${t.endReason}) <= 500)
        and (${t.endedBy} is null or ${t.endedBy} in ('customer', 'partner', 'staff', 'system'))
        and (${t.status} <> 'visit_scheduled' or ${t.visitBookingId} is not null)`,
    ),
  ],
);

/**
 * One booking per enquiry at a time (`recorded`, `opening`, `awaiting_payment`, `held`): its money
 * mode, amount and cancellation rule are pinned from the line when it is asked for. Money moves
 * only at Payments; these columns mirror where it is.
 */
export const enquiryBookings = pgTable(
  'enquiry_bookings',
  {
    id: text('id').primaryKey(),
    enquiryId: text('enquiry_id')
      .notNull()
      .references(() => enquiries.id),
    money: text('money').$type<MoneyMode>().notNull(),
    status: text('status').$type<BookingStatus>().notNull(),
    /** GST included; null for mode `none`. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }),
    /** The event or start date the cancellation rule and the release are measured from. */
    eventAt: ts('event_at'),
    cancellation: jsonb('cancellation').$type<CancellationRule>().notNull(),
    releaseAfterHours: integer('release_after_hours').notNull(),
    /** The enquiry's state when it was asked for: a lapsed payment goes back there. */
    requestedFrom: text('requested_from').$type<EnquiryStatus>().notNull(),
    requestedBy: text('requested_by').$type<EnquiryParty>().notNull(),
    intentId: text('intent_id'),
    linkId: text('link_id'),
    /** The payment link's address, or the intent's checkout, for the customer to pay. */
    payUrl: text('pay_url'),
    checkout: jsonb('checkout').$type<Record<string, unknown>>(),
    holdId: text('hold_id'),
    heldAt: ts('held_at'),
    releaseAfter: ts('release_after'),
    refundPaise: bigint('refund_paise', { mode: 'bigint' }),
    refundedPaise: bigint('refunded_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** The release's breakdown, kept before it is sent so a retry sends exactly it (paise strings). */
    releaseBreakdown: jsonb('release_breakdown').$type<Record<string, unknown>>(),
    /** Why the last release or refund attempt failed; the sweep tries again. */
    moneyError: text('money_error'),
    releasedAt: ts('released_at'),
    endedAt: ts('ended_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // One booking in play per enquiry; money that came after one was given up is only refunded.
    uniqueIndex('enquiry_bookings_live_uq')
      .on(t.enquiryId)
      .where(sql`${t.status} in ('recorded', 'opening', 'awaiting_payment', 'held')`),
    index('enquiry_bookings_due_idx').on(t.status, t.releaseAfter),
    index('enquiry_bookings_hold_idx').on(t.holdId),
    check(
      'enquiry_bookings_ck',
      sql`${t.money} in ('none', 'partner_link', 'hold')
        and ${t.status} in ('recorded', 'opening', 'awaiting_payment', 'held', 'refund_due', 'refunding', 'released', 'refunded', 'void')
        and (${t.money} = 'none') = (${t.amountPaise} is null)
        and (${t.money} <> 'none' or ${t.status} in ('recorded', 'void'))
        and (${t.money} = 'none' or ${t.status} <> 'recorded')
        and (${t.amountPaise} is null or ${t.amountPaise} > 0)
        and (${t.refundPaise} is null or ${t.refundPaise} between 0 and ${t.amountPaise})
        and ${t.refundedPaise} >= 0
        and (${t.amountPaise} is null or ${t.refundedPaise} <= ${t.amountPaise})
        and (${t.status} not in ('held', 'refund_due', 'refunding', 'released') or ${t.holdId} is not null)
        and ${t.releaseAfterHours} between 0 and 720`,
    ),
  ],
);
