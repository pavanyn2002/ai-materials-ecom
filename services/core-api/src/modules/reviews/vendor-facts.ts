// A vendor's published reviews as plain facts (docs/design/vendor-scorecards.md §6, V1), read here
// so that other modules take them through Reviews' public API, never its table (plan §4, T1).
import type { Db } from '@platform/outbox';
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import { customerReviews } from './schema';

/** A published review of the vendor's project or quick job. */
export interface ReviewFact {
  id: string;
  subjectKind: string;
  subjectId: string;
  rating: number;
  publishedAt: Date;
}

/** The review subjects that are a vendor's work (materials orders are sellers'). */
const VENDOR_WORK = ['project', 'quick_job'] as const;

/** R3 (reviews.md): published reviews of the vendor's work only, by when they were published. */
export async function vendorReviewFacts(
  db: Db,
  orgId: string,
  w: { from: Date; until: Date },
): Promise<ReviewFact[]> {
  const rows = await db
    .select({
      id: customerReviews.id,
      subjectKind: customerReviews.subjectKind,
      subjectId: customerReviews.subjectId,
      rating: customerReviews.rating,
      publishedAt: customerReviews.publishedAt,
    })
    .from(customerReviews)
    .where(
      and(
        eq(customerReviews.orgId, orgId),
        eq(customerReviews.status, 'published'),
        inArray(customerReviews.subjectKind, [...VENDOR_WORK]),
        gte(customerReviews.publishedAt, w.from),
        lt(customerReviews.publishedAt, w.until),
      ),
    );
  return rows.flatMap((r) => (r.publishedAt ? [{ ...r, publishedAt: r.publishedAt }] : []));
}
