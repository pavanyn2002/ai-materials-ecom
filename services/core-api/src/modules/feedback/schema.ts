// The feedback tables (docs/design/two-way-feedback.md §2). Comments are people's own words and may
// hold personal data: never logged, never in audit rows or events.
import { sql } from 'drizzle-orm';
import { check, index, pgTable, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { CustomerTag, Side, SubjectKind } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A vendor's rating of the customer it worked for: Ops and matching only, never public (F4). */
export const customerRatings = pgTable(
  'customer_ratings',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').$type<SubjectKind>().notNull(),
    subjectId: text('subject_id').notNull(),
    customerId: text('customer_id').notNull(),
    vendorOrgId: text('vendor_org_id').notNull(),
    ratedBy: text('rated_by').notNull(),
    rating: smallint('rating').notNull(),
    tags: text('tags').array().$type<CustomerTag[]>().notNull(),
    comment: text('comment'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // F3: one per job, written once.
    uniqueIndex('customer_ratings_subject_uq').on(t.subjectKind, t.subjectId),
    index('customer_ratings_customer_idx').on(t.customerId, t.createdAt),
    index('customer_ratings_created_idx').on(t.createdAt),
    check(
      'customer_ratings_ck',
      sql`${t.rating} between 1 and 5
        and ${t.subjectKind} in ('project', 'quick_job')
        and cardinality(${t.tags}) <= 8
        and (${t.comment} is null or char_length(${t.comment}) between 1 and 500)`,
    ),
  ],
);

/** Either side's rating of the platform: the platform score KPI (F5). */
export const platformRatings = pgTable(
  'platform_ratings',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').$type<SubjectKind>().notNull(),
    subjectId: text('subject_id').notNull(),
    side: text('side').$type<Side>().notNull(),
    ratedBy: text('rated_by').notNull(),
    /** The vendor organisation on the vendor side; null on the customer's. */
    orgId: text('org_id'),
    rating: smallint('rating').notNull(),
    comment: text('comment'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // F3: one per side per job, written once.
    uniqueIndex('platform_ratings_subject_uq').on(t.subjectKind, t.subjectId, t.side),
    index('platform_ratings_side_idx').on(t.side, t.createdAt),
    check(
      'platform_ratings_ck',
      sql`${t.rating} between 1 and 5
        and ${t.subjectKind} in ('project', 'quick_job')
        and ${t.side} in ('customer', 'vendor')
        and (${t.side} = 'vendor') = (${t.orgId} is not null)
        and (${t.comment} is null or char_length(${t.comment}) between 1 and 500)`,
    ),
  ],
);

export type CustomerRating = typeof customerRatings.$inferSelect;
export type PlatformRating = typeof platformRatings.$inferSelect;
