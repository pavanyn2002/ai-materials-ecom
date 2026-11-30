// The customer_reviews table (docs/design/reviews.md §2). A review's text and display name are the
// reviewer's own words and never logged; audit rows record the rating and the decision only.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { RejectReason, ReplyStatus, ReviewStatus, SubjectKind } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const customerReviews = pgTable(
  'customer_reviews',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').$type<SubjectKind>().notNull(),
    subjectId: text('subject_id').notNull(),
    reviewerId: text('reviewer_id').notNull(),
    /** The vendor (jobs, projects) or seller (orders) reviewed. */
    orgId: text('org_id').notNull(),
    rating: smallint('rating').notNull(),
    body: text('body'),
    displayName: text('display_name').notNull(),
    photoIds: text('photo_ids').array().notNull(),
    status: text('status').$type<ReviewStatus>().notNull(),
    rejectReason: text('reject_reason').$type<RejectReason>(),
    rejectNote: text('reject_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    publishedAt: ts('published_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('customer_reviews_subject_uq').on(t.subjectKind, t.subjectId),
    index('customer_reviews_queue_idx').on(t.status, t.updatedAt),
    index('customer_reviews_org_idx').on(t.orgId, t.status, t.publishedAt),
    check(
      'customer_reviews_ck',
      sql`${t.rating} between 1 and 5
        and ${t.subjectKind} in ('quick_job', 'project', 'materials_order')
        and ${t.status} in ('pending', 'published', 'rejected')
        and (${t.status} = 'rejected') = (${t.rejectReason} is not null)
        and (${t.status} = 'published') = (${t.publishedAt} is not null)
        and cardinality(${t.photoIds}) <= 20`,
    ),
  ],
);

export type Review = typeof customerReviews.$inferSelect;

/**
 * A vendor's reply to one of its reviews (reviews.md §11; TF-10): one per review, deleted with it
 * (a customer's withdrawal) and when the customer's words are erased (data-rights.md §6). Its text
 * is the business's own words and, like a review's, never logged.
 */
export const reviewReplies = pgTable(
  'review_replies',
  {
    reviewId: text('review_id')
      .primaryKey()
      .references(() => customerReviews.id, { onDelete: 'cascade' }),
    /** The reviewed organisation, which alone may reply. */
    orgId: text('org_id').notNull(),
    body: text('body').notNull(),
    status: text('status').$type<ReplyStatus>().notNull(),
    rejectReason: text('reject_reason').$type<RejectReason>(),
    rejectNote: text('reject_note'),
    /** The member of the business who wrote this version. */
    writtenBy: text('written_by').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    publishedAt: ts('published_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('review_replies_queue_idx').on(t.status, t.updatedAt),
    index('review_replies_org_idx').on(t.orgId),
    check(
      'review_replies_ck',
      sql`${t.status} in ('pending', 'published', 'rejected')
        and (${t.status} = 'rejected') = (${t.rejectReason} is not null)
        and (${t.status} = 'published') = (${t.publishedAt} is not null)
        and char_length(${t.body}) between 2 and 1000
        and ${t.version} >= 1`,
    ),
  ],
);

export type ReviewReply = typeof reviewReplies.$inferSelect;
