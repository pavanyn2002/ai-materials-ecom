// Reviews' part in a person's data rights (docs/design/data-rights.md §6; reviews.md §2).
// Export: the reviews they wrote, with the moderation's reason and note; never the moderator. The
// businesses' replies to them too (reviews.md §11): they answer, and may quote or name, the
// customer; the reply's text, status and dates, never who wrote or moderated it.
// Erasure: detach. A review's rating is part of the vendor's or seller's score, which others rely
// on, so the row stays with its rating, subject and dates; the text becomes "[erased]", the display
// name "Erased customer", and the photos (their own uploads, which Media deletes) are dropped.
// The business's replies to their reviews go too: they answer, and may quote or name, them
// (reviews.md §11). Blocks nothing.
import {
  ERASED_NAME,
  ERASED_TEXT,
  safeRows,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { PartErasure, PersonalDataPart } from '../privacy';
import { customerReviews, reviewReplies } from './schema';

export function reviewsPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;
  const theirs = (userId: string) => eq(customerReviews.reviewerId, userId);

  return {
    name: 'core-api.reviews',

    async export(userId): Promise<PersonalRecords> {
      const reviews = await db
        .select({
          id: customerReviews.id,
          subjectKind: customerReviews.subjectKind,
          subjectId: customerReviews.subjectId,
          orgId: customerReviews.orgId,
          rating: customerReviews.rating,
          body: customerReviews.body,
          displayName: customerReviews.displayName,
          photoIds: customerReviews.photoIds,
          status: customerReviews.status,
          rejectReason: customerReviews.rejectReason,
          rejectNote: customerReviews.rejectNote,
          publishedAt: customerReviews.publishedAt,
          createdAt: customerReviews.createdAt,
          updatedAt: customerReviews.updatedAt,
        })
        .from(customerReviews)
        .where(theirs(userId))
        .orderBy(asc(customerReviews.createdAt));
      const replies = await db
        .select({
          reviewId: reviewReplies.reviewId,
          orgId: reviewReplies.orgId,
          body: reviewReplies.body,
          status: reviewReplies.status,
          publishedAt: reviewReplies.publishedAt,
          createdAt: reviewReplies.createdAt,
          updatedAt: reviewReplies.updatedAt,
        })
        .from(reviewReplies)
        .innerJoin(customerReviews, eq(customerReviews.id, reviewReplies.reviewId))
        .where(theirs(userId))
        .orderBy(asc(reviewReplies.createdAt));
      return { reviews: safeRows(reviews), reviewReplies: safeRows(replies) };
    },

    blockers: async () => [],

    erase(userId): Promise<PartErasure> {
      return db.transaction(async (tx) => {
        // Only rows not yet detached, so a second erase changes nothing and counts nothing.
        const named = await tx
          .update(customerReviews)
          .set({ displayName: ERASED_NAME, photoIds: [] })
          .where(
            and(
              theirs(userId),
              or(
                ne(customerReviews.displayName, ERASED_NAME),
                sql`cardinality(${customerReviews.photoIds}) > 0`,
              ),
            ),
          )
          .returning({ id: customerReviews.id });
        const texts = await tx
          .update(customerReviews)
          .set({ body: ERASED_TEXT })
          .where(
            and(
              theirs(userId),
              isNotNull(customerReviews.body),
              ne(customerReviews.body, ERASED_TEXT),
            ),
          )
          .returning({ id: customerReviews.id });
        const detached = new Set([...named, ...texts].map((r) => r.id));
        const replies = await tx
          .delete(reviewReplies)
          .where(
            inArray(
              reviewReplies.reviewId,
              tx.select({ id: customerReviews.id }).from(customerReviews).where(theirs(userId)),
            ),
          )
          .returning({ reviewId: reviewReplies.reviewId });
        const deleted: Record<string, number> =
          replies.length > 0 ? { reviewReplies: replies.length } : {};
        return {
          deleted,
          detached: { reviews: detached.size },
          held: [],
        };
      });
    },
  };
}
