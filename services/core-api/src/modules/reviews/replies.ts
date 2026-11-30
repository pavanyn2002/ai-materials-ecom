// Vendors' replies to their reviews (docs/design/reviews.md §11, Q2; TF-10): while
// `reviews.replies.enabled` is on, the reviewed business writes one reply to a published review;
// it waits for Ops, who publish it or reject it on the review's published criteria (R6), naming
// the version they read (R4); rewriting it sends it back to `pending` (R5). A reply shows only
// under its published review and only while the setting is on, so turning it off is a full
// switch back: nothing is deleted. A review its customer had erased takes none (data-rights.md §6):
// erasure removed the reply it had, and its words are no longer there to answer.
import { ERASED_NAME } from '@platform/contracts/data-rights';
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { shippedSettings, type SettingsReader } from '../settings';
import {
  OWN_REVIEWS_LIMIT,
  QUEUE_LIMIT,
  REPLY,
  type RejectReason,
  type ReplyStatus,
} from './rules';
import {
  customerReviews as reviews,
  reviewReplies as replies,
  type Review,
  type ReviewReply,
} from './schema';
import { REVIEW_REPLIES } from './settings';
import type { Actor } from './service';

/** What a page shows of a published reply. */
export interface PublishedReply {
  body: string;
  publishedAt: Date;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such review.');
const repliesOff = () =>
  new AppError('REVIEW_REPLIES_OFF', 409, 'Replies to reviews are not offered at the moment.');

/** The published replies of these reviews, by review id: none while replies are off. */
export async function publishedRepliesOf(
  db: Db,
  settings: SettingsReader,
  reviewIds: readonly string[],
): Promise<Map<string, PublishedReply>> {
  if (reviewIds.length === 0 || !settings.at(REVIEW_REPLIES)) return new Map();
  const rows = await db
    .select({ reviewId: replies.reviewId, body: replies.body, publishedAt: replies.publishedAt })
    .from(replies)
    .where(and(inArray(replies.reviewId, [...reviewIds]), eq(replies.status, 'published')));
  return new Map(rows.map((r) => [r.reviewId, { body: r.body, publishedAt: r.publishedAt! }]));
}

export function createReviewReplies({
  db,
  clock,
  settings = shippedSettings,
  orgNames,
}: {
  db: Db;
  clock: Clock;
  settings?: SettingsReader | undefined;
  /** Network's names, for Ops' queue. */
  orgNames: (orgIds: readonly string[]) => Promise<Map<string, string>>;
}) {
  const enabled = () => settings.at(REVIEW_REPLIES);

  const audit = (
    exec: Pick<Db, 'insert'>,
    actor: Actor,
    action: string,
    reviewId: string,
    after: unknown,
  ) =>
    writeAudit(
      exec,
      {
        actor: { type: actor.type, id: actor.id },
        action,
        aggregate: { type: 'review', id: reviewId },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** R4 for replies: Ops decide on the version they read. */
  async function decide(
    reviewId: string,
    version: number,
    to: Exclude<ReplyStatus, 'pending'>,
    actor: Actor,
    reject?: { reason: RejectReason; note?: string | undefined },
  ): Promise<ReviewReply> {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(replies)
        .where(eq(replies.reviewId, reviewId))
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such reply.');
      if (row.version !== version)
        throw new AppError('REPLY_CHANGED', 409, 'The reply changed since you read it.');
      REPLY.assert(row.status, to);
      const now = clock.now();
      const [updated] = await tx
        .update(replies)
        .set({
          status: to,
          rejectReason: reject?.reason ?? null,
          rejectNote: reject?.note ?? null,
          decidedBy: actor.id,
          decidedAt: now,
          publishedAt: to === 'published' ? now : null,
          version: row.version + 1,
          updatedAt: now,
        })
        .where(eq(replies.reviewId, reviewId))
        .returning();
      await audit(tx, actor, `review.reply_${to}`, reviewId, { reason: reject?.reason ?? null });
      return updated!;
    });
  }

  return {
    enabled,

    /**
     * The business's own published reviews, newest first, each with its reply in any status (the
     * business sees Ops' reason for a rejected one).
     */
    async ofOrg(orgId: string): Promise<{ review: Review; reply: ReviewReply | null }[]> {
      const rows = await db
        .select({ review: reviews, reply: replies })
        .from(reviews)
        .leftJoin(replies, eq(replies.reviewId, reviews.id))
        .where(and(eq(reviews.orgId, orgId), eq(reviews.status, 'published')))
        .orderBy(desc(reviews.publishedAt))
        .limit(OWN_REVIEWS_LIMIT);
      return rows.map((r) => ({ review: r.review, reply: r.reply }));
    },

    /** Writes or rewrites the business's reply to one of its published reviews; it waits for Ops. */
    async write(orgId: string, reviewId: string, body: string, actor: Actor): Promise<ReviewReply> {
      if (!enabled()) throw repliesOff();
      const now = clock.now();
      return db.transaction(async (tx) => {
        const [review] = await tx
          .select({
            orgId: reviews.orgId,
            status: reviews.status,
            displayName: reviews.displayName,
          })
          .from(reviews)
          .where(eq(reviews.id, reviewId))
          .for('share');
        if (!review || review.orgId !== orgId) throw notFound();
        if (review.status !== 'published')
          throw new AppError('REVIEW_NOT_PUBLISHED', 409, 'Reply once the review is published.');
        // Erasure detaches every one of the customer's reviews under this name (personal-data.ts).
        if (review.displayName === ERASED_NAME) {
          throw new AppError(
            'REVIEW_ERASED',
            409,
            'Its customer erased their words from this review, so it takes no reply.',
          );
        }
        // One statement, so two writes at once both land and the version counts them (§7).
        const [row] = await tx
          .insert(replies)
          .values({
            reviewId,
            orgId,
            body,
            status: 'pending',
            writtenBy: actor.id,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: replies.reviewId,
            set: {
              body,
              status: 'pending',
              rejectReason: null,
              rejectNote: null,
              writtenBy: actor.id,
              decidedBy: null,
              decidedAt: null,
              publishedAt: null,
              version: sql`${replies.version} + 1`,
              updatedAt: now,
            },
          })
          .returning();
        await audit(tx, actor, 'review.reply_submitted', reviewId, { version: row!.version });
        return row!;
      });
    },

    /** The business withdraws its reply; the audit row keeps that it existed, not its text. */
    async withdraw(orgId: string, reviewId: string, actor: Actor): Promise<void> {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .delete(replies)
          .where(and(eq(replies.reviewId, reviewId), eq(replies.orgId, orgId)))
          .returning({ reviewId: replies.reviewId });
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such reply.');
        await audit(tx, actor, 'review.reply_withdrawn', reviewId, {});
      });
    },

    /** Ops' queue of replies, newest first, each with the review it answers. */
    async queue(status: ReplyStatus) {
      const rows = await db
        .select({ reply: replies, review: reviews })
        .from(replies)
        .innerJoin(reviews, eq(reviews.id, replies.reviewId))
        .where(eq(replies.status, status))
        .orderBy(desc(replies.updatedAt))
        .limit(QUEUE_LIMIT);
      const names = await orgNames([...new Set(rows.map((r) => r.reply.orgId))]);
      return rows.map((r) => ({ ...r, orgName: names.get(r.reply.orgId) ?? null }));
    },

    publish: (reviewId: string, version: number, actor: Actor) =>
      decide(reviewId, version, 'published', actor),

    reject: (
      reviewId: string,
      version: number,
      reason: RejectReason,
      note: string | undefined,
      actor: Actor,
    ) => decide(reviewId, version, 'rejected', actor, { reason, note }),
  };
}

export type ReviewReplies = ReturnType<typeof createReviewReplies>;
