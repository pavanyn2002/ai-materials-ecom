// Reviews (docs/design/reviews.md): a customer's review of their own finished job, project or
// order (R1), moderated by Ops before it shows (R4–R6), and the stats computed from what shows (R3).
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  LATEST_ON_PAGE,
  QUEUE_LIMIT,
  REVIEW,
  statsOf,
  type RejectReason,
  type ReviewStatus,
  type Stats,
  type SubjectKind,
} from './rules';
import { customerReviews as reviews, type Review } from './schema';
import { publishedRepliesOf } from './replies';
import { REVIEW_PHOTOS } from './settings';
import { shippedSettings, type SettingsReader } from '../settings';

export interface ReviewSubject {
  customerId: string;
  /** The vendor or seller; null only before a quick job has one (so never once finished). */
  orgId: string | null;
  /** R1: completed (quick job), handed over (project) or delivered (order). */
  finished: boolean;
}

export interface PhotoLink {
  id: string;
  thumbUrl: string | null;
  mediumUrl: string | null;
}

/** What Reviews reads elsewhere, wired in app.ts (§6). */
export interface ReviewPorts {
  subject(kind: SubjectKind, id: string): Promise<ReviewSubject | undefined>;
  /** Which of these ids are the user's own uploaded site photos. */
  ownPhotos(userId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Links to the variants (never the original, R7) of the user's photos that are processed. */
  photoLinks(userId: string, ids: readonly string[]): Promise<PhotoLink[]>;
  orgNames(orgIds: readonly string[]): Promise<Map<string, string>>;
}

export interface Actor {
  type: 'user' | 'staff';
  id: string;
  requestId?: string | undefined;
}

export interface ReviewInput {
  rating: number;
  body?: string | undefined;
  displayName: string;
  photoIds: string[];
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such review.');

export function createReviews({
  db,
  clock,
  ports,
  settings = shippedSettings,
}: {
  db: Db;
  clock: Clock;
  ports: ReviewPorts;
  /** The register (S3): the photos a review takes, and whether replies show (§11). */
  settings?: SettingsReader | undefined;
}) {
  const audit = (
    exec: Pick<Db, 'insert'>,
    actor: Actor,
    action: string,
    id: string,
    after: unknown,
  ) =>
    writeAudit(
      exec,
      {
        actor: { type: actor.type, id: actor.id },
        action,
        aggregate: { type: 'review', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** The subject if it is this customer's; someone else's is as good as missing (404). */
  async function ownSubject(customerId: string, kind: SubjectKind, id: string) {
    const subject = await ports.subject(kind, id);
    if (!subject || subject.customerId !== customerId)
      throw new AppError('NOT_FOUND', 404, 'Nothing to review here.');
    return subject;
  }

  async function find(kind: SubjectKind, subjectId: string): Promise<Review | undefined> {
    const [row] = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.subjectKind, kind), eq(reviews.subjectId, subjectId)));
    return row;
  }

  /** Photo links per review, best effort: a review shows without photos rather than fail (§7). */
  async function photosOf(rows: readonly Review[]): Promise<Map<string, PhotoLink[]>> {
    const out = new Map<string, PhotoLink[]>();
    await Promise.all(
      rows.map(async (r) => {
        const links = await ports.photoLinks(r.reviewerId, r.photoIds).catch(() => []);
        const byId = new Map(links.map((l) => [l.id, l]));
        out.set(
          r.id,
          r.photoIds.flatMap((id) => byId.get(id) ?? []),
        );
      }),
    );
    return out;
  }

  /** R4: Ops decide on the version they read; a review edited since is refused. */
  async function decide(
    id: string,
    version: number,
    to: Exclude<ReviewStatus, 'pending'>,
    actor: Actor,
    reject?: { reason: RejectReason; note?: string | undefined },
  ): Promise<Review> {
    return db.transaction(async (tx) => {
      const [row] = await tx.select().from(reviews).where(eq(reviews.id, id)).for('update');
      if (!row) throw notFound();
      if (row.version !== version)
        throw new AppError('REVIEW_CHANGED', 409, 'The review changed since you read it.');
      REVIEW.assert(row.status, to);
      const now = clock.now();
      const [updated] = await tx
        .update(reviews)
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
        .where(eq(reviews.id, id))
        .returning();
      await audit(tx, actor, `review.${to}`, id, { reason: reject?.reason ?? null });
      return updated!;
    });
  }

  return {
    /** Links to reviews' photos, best effort (§7). */
    photos: photosOf,

    /** The customer's view: whether the subject can be reviewed, and their review. */
    async mine(customerId: string, kind: SubjectKind, subjectId: string) {
      const subject = await ownSubject(customerId, kind, subjectId);
      return { eligible: subject.finished, review: await find(kind, subjectId) };
    },

    /** R1, R2, R5: write or replace the customer's review; it waits for moderation again. */
    async write(
      customerId: string,
      kind: SubjectKind,
      subjectId: string,
      input: ReviewInput,
      actor: Actor,
    ): Promise<Review> {
      const subject = await ownSubject(customerId, kind, subjectId);
      if (!subject.finished || !subject.orgId)
        throw new AppError('REVIEW_NOT_ELIGIBLE', 409, 'This can be reviewed once it is done.');
      const photoIds = [...new Set(input.photoIds)];
      // The database's ceiling is the route's bound; the register says how many (adaptability §7).
      const most = settings.at(REVIEW_PHOTOS);
      if (photoIds.length > most) {
        throw new AppError('REVIEW_INVALID', 422, `Add at most ${most} photos.`);
      }
      const own = await ports.ownPhotos(customerId, photoIds);
      if (own.size !== photoIds.length)
        throw new AppError('PHOTO_NOT_YOURS', 422, 'Add only photos you uploaded.');
      const now = clock.now();
      const content = {
        rating: input.rating,
        body: input.body || null,
        displayName: input.displayName,
        photoIds,
      };
      return db.transaction(async (tx) => {
        // One statement, so two writes at once both land and the version counts them (§7).
        const [row] = await tx
          .insert(reviews)
          .values({
            id: newId('rev'),
            subjectKind: kind,
            subjectId,
            reviewerId: customerId,
            orgId: subject.orgId!,
            ...content,
            status: 'pending',
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [reviews.subjectKind, reviews.subjectId],
            set: {
              ...content,
              status: 'pending',
              rejectReason: null,
              rejectNote: null,
              decidedBy: null,
              decidedAt: null,
              publishedAt: null,
              version: sql`${reviews.version} + 1`,
              updatedAt: now,
            },
          })
          .returning();
        await audit(tx, actor, 'review.submitted', row!.id, {
          rating: row!.rating,
          photos: photoIds.length,
          version: row!.version,
        });
        return row!;
      });
    },

    /** The customer withdraws their review; the audit row keeps that it existed, not its text. */
    async withdraw(customerId: string, kind: SubjectKind, subjectId: string, actor: Actor) {
      await ownSubject(customerId, kind, subjectId);
      await db.transaction(async (tx) => {
        const [row] = await tx
          .delete(reviews)
          .where(and(eq(reviews.subjectKind, kind), eq(reviews.subjectId, subjectId)))
          .returning({ id: reviews.id });
        if (!row) throw notFound();
        await audit(tx, actor, 'review.withdrawn', row.id, {});
      });
    },

    /** Ops' queue, newest first. */
    async queue(status: ReviewStatus) {
      const rows = await db
        .select()
        .from(reviews)
        .where(eq(reviews.status, status))
        .orderBy(desc(reviews.updatedAt))
        .limit(QUEUE_LIMIT);
      const [names, photos] = await Promise.all([
        ports.orgNames([...new Set(rows.map((r) => r.orgId))]),
        photosOf(rows),
      ]);
      return rows.map((r) => ({
        review: r,
        orgName: names.get(r.orgId) ?? null,
        photos: photos.get(r.id) ?? [],
      }));
    },

    publish: (id: string, version: number, actor: Actor) => decide(id, version, 'published', actor),

    reject: (
      id: string,
      version: number,
      reason: RejectReason,
      note: string | undefined,
      actor: Actor,
    ) => decide(id, version, 'rejected', actor, { reason, note }),

    /** R3: an organisation's stats from its published reviews only. */
    async summary(orgId: string): Promise<Stats> {
      const rows = await db
        .select({ rating: reviews.rating, n: count() })
        .from(reviews)
        .where(and(eq(reviews.orgId, orgId), eq(reviews.status, 'published')))
        .groupBy(reviews.rating);
      return statsOf(rows);
    },

    /**
     * Each organisation's stats as `summary` gives them, in one read (public-directory.md D2):
     * organisations without a published review are absent.
     */
    async summaries(orgIds: readonly string[]): Promise<Map<string, Stats>> {
      if (orgIds.length === 0) return new Map();
      const rows = await db
        .select({ orgId: reviews.orgId, rating: reviews.rating, n: count() })
        .from(reviews)
        .where(and(inArray(reviews.orgId, [...orgIds]), eq(reviews.status, 'published')))
        .groupBy(reviews.orgId, reviews.rating);
      const byOrg = new Map<string, { rating: number; n: number }[]>();
      for (const r of rows) byOrg.set(r.orgId, [...(byOrg.get(r.orgId) ?? []), r]);
      return new Map([...byOrg].map(([orgId, counted]) => [orgId, statsOf(counted)]));
    },

    /**
     * Which of these subjects have a review, whatever its moderation status: the review reminder
     * goes only to customers who wrote none (reviews.md Q3, TP-09).
     */
    async reviewed(kind: SubjectKind, subjectIds: readonly string[]): Promise<Set<string>> {
      if (subjectIds.length === 0) return new Set();
      const rows = await db
        .select({ subjectId: reviews.subjectId })
        .from(reviews)
        .where(and(eq(reviews.subjectKind, kind), inArray(reviews.subjectId, [...subjectIds])));
      return new Set(rows.map((r) => r.subjectId));
    },

    /**
     * The latest published reviews of an organisation, for its public page, each with the
     * business's published reply while replies are on (§11).
     */
    async latest(orgId: string) {
      const rows = await db
        .select()
        .from(reviews)
        .where(and(eq(reviews.orgId, orgId), eq(reviews.status, 'published')))
        .orderBy(desc(reviews.publishedAt))
        .limit(LATEST_ON_PAGE);
      const [photos, replies] = await Promise.all([
        photosOf(rows),
        publishedRepliesOf(
          db,
          settings,
          rows.map((r) => r.id),
        ),
      ]);
      return rows.map((r) => ({
        review: r,
        photos: photos.get(r.id) ?? [],
        reply: replies.get(r.id) ?? null,
      }));
    },
  };
}

export type Reviews = ReturnType<typeof createReviews>;
