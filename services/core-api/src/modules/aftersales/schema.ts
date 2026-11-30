// Aftersales tables (docs/design/warranties.md §2). A warranty copies its terms from Catalogue when
// registered and never changes them (W2); its documents are the customer's own uploads.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { RequestRoute, RequestStatus } from './request-rules';
import type { SourceKind, VoidReason, WarrantyKind, WarrantyStatus } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const aftersalesWarranties = pgTable(
  'aftersales_warranties',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    kind: text('kind').$type<WarrantyKind>().notNull(),
    sourceKind: text('source_kind').$type<SourceKind>().notNull(),
    /** The order, the project or the quick job. */
    sourceId: text('source_id').notNull(),
    /** An order line's number; null for a project or a quick job. */
    lineNo: integer('line_no'),
    variantId: text('variant_id'),
    productId: text('product_id'),
    serviceCode: text('service_code'),
    title: text('title').notNull(),
    /** Who answers for it (compliance §5.6): the seller of the goods or the vendor of the work. */
    partyOrgId: text('party_org_id').notNull(),
    /** The site it was delivered to or worked at. */
    addressId: text('address_id').notNull(),
    months: integer('months').notNull(),
    terms: text('terms').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    /** The customer's own `attachment` uploads: a warranty card, a bill (§4). */
    documentIds: text('document_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: text('status').$type<WarrantyStatus>().notNull(),
    voidReason: text('void_reason').$type<VoidReason>(),
    voidNote: text('void_note'),
    remindedAt: ts('reminded_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // W1: one warranty per source; registering again does nothing.
    uniqueIndex('aftersales_warranties_source_uq').on(
      t.sourceKind,
      t.sourceId,
      sql`coalesce(${t.lineNo}, 0)`,
    ),
    index('aftersales_warranties_customer_idx').on(t.customerId, t.endsOn),
    index('aftersales_warranties_status_idx').on(t.status, t.endsOn),
    check(
      'aftersales_warranties_ck',
      sql`${t.kind} in ('product', 'service')
        and ${t.sourceKind} in ('order_line', 'project', 'quick_job')
        and ${t.status} in ('active', 'expired', 'void')
        and (${t.kind} = 'product') = (${t.sourceKind} = 'order_line')
        and ((${t.sourceKind} = 'order_line') = (${t.lineNo} is not null and ${t.variantId} is not null and ${t.productId} is not null))
        and ((${t.kind} = 'service') = (${t.serviceCode} is not null))
        and ${t.months} between 1 and 600
        and char_length(${t.terms}) between 1 and 2000
        and char_length(${t.title}) between 1 and 200
        and ${t.endsOn} >= ${t.startsOn}
        and cardinality(${t.documentIds}) <= 30
        and ((${t.status} = 'void') = (${t.voidReason} is not null))`,
    ),
  ],
);

export type Warranty = typeof aftersalesWarranties.$inferSelect;

/**
 * A service request filed from a warranty (§2, §3): a claim to the vendor or the seller while the
 * warranty is in force, else paid work (W3). Its route is fixed when filed; a claim carries both
 * SLA deadlines (W4); one live request per warranty (W5).
 */
export const aftersalesServiceRequests = pgTable(
  'aftersales_service_requests',
  {
    id: text('id').primaryKey(),
    warrantyId: text('warranty_id')
      .notNull()
      .references(() => aftersalesWarranties.id),
    customerId: text('customer_id').notNull(),
    route: text('route').$type<RequestRoute>().notNull(),
    /** Who answers a claim: the warranty's party; null when paid. */
    partyOrgId: text('party_org_id'),
    description: text('description').notNull(),
    /** The customer's own `site_photo` uploads (0–6). */
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: text('status').$type<RequestStatus>().notNull(),
    /** The revisit on the vendor's calendar (`site_visit`), while booked. */
    bookingId: text('booking_id'),
    visitStartsAt: ts('visit_starts_at'),
    /** The vendor's own `proof_photo` uploads of the revisit (1–20). */
    proofPhotoIds: text('proof_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    visitedAt: ts('visited_at'),
    /** The seller's warranty return in Commerce (W6). */
    returnId: text('return_id'),
    /** A paid request's quick job, while booked. */
    quickJobId: text('quick_job_id'),
    declineReason: text('decline_reason'),
    resolution: text('resolution'),
    respondBy: ts('respond_by'),
    resolveBy: ts('resolve_by'),
    respondedAt: ts('responded_at'),
    respondBreachedAt: ts('respond_breached_at'),
    resolveBreachedAt: ts('resolve_breached_at'),
    level: integer('level').notNull().default(0),
    /** The Ops colleague who took it. */
    assigneeId: text('assignee_id'),
    resolvedAt: ts('resolved_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // W5: one live request per warranty.
    uniqueIndex('aftersales_service_requests_live_uq')
      .on(t.warrantyId)
      .where(sql`${t.status} not in ('resolved', 'closed', 'withdrawn')`),
    index('aftersales_service_requests_status_idx').on(t.status, t.resolveBy),
    index('aftersales_service_requests_party_idx').on(t.partyOrgId, t.status),
    index('aftersales_service_requests_customer_idx').on(t.customerId, t.createdAt),
    check(
      'aftersales_service_requests_ck',
      sql`${t.route} in ('vendor', 'seller', 'paid')
        and ${t.status} in ('open', 'in_progress', 'declined', 'done', 'resolved', 'closed', 'withdrawn')
        and (${t.route} = 'paid') = (${t.partyOrgId} is null)
        and (${t.route} = 'paid') = (${t.respondBy} is null)
        and (${t.respondBy} is null) = (${t.resolveBy} is null)
        and char_length(${t.description}) between 1 and 2000
        and cardinality(${t.photoIds}) <= 20
        and cardinality(${t.proofPhotoIds}) <= 50
        and (${t.status} <> 'done' or (${t.visitedAt} is not null and cardinality(${t.proofPhotoIds}) > 0))
        and (${t.status} <> 'declined' or ${t.declineReason} is not null)
        and (${t.bookingId} is null or ${t.route} = 'vendor')
        and (${t.returnId} is null or ${t.route} = 'seller')
        and (${t.quickJobId} is null or ${t.route} = 'paid')
        and (${t.status} <> 'resolved' or ${t.resolvedAt} is not null)
        and (${t.status} <> 'closed' or ${t.resolution} is not null)`,
    ),
  ],
);

export type ServiceRequest = typeof aftersalesServiceRequests.$inferSelect;
