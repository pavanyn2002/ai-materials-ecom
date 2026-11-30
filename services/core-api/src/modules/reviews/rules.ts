// Review rules (docs/design/reviews.md §3): what can be reviewed, the moderation states and the
// published reasons a review may be rejected for. Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';

export const SUBJECT_KINDS = ['quick_job', 'project', 'materials_order'] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];
/** The id prefix of each kind's subject. */
export const SUBJECT_PREFIX: Record<SubjectKind, 'qjb' | 'prj' | 'mto'> = {
  quick_job: 'qjb',
  project: 'prj',
  materials_order: 'mto',
};

export const REVIEW_STATUSES = ['pending', 'published', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/**
 * Ops' decisions; the customer's edits send any review back to `pending` (R5) outside this table.
 * A published review can still be taken down when it turns out to break the criteria.
 */
export const REVIEW = stateMachine<ReviewStatus>('review', {
  pending: ['published', 'rejected'],
  published: ['rejected'],
  rejected: [],
});

/** R6: the published moderation criteria. A low rating is never a reason. */
export const REJECT_REASONS = [
  'personal_data',
  'abusive',
  'not_about_the_work',
  'advertising',
  'unlawful',
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const MAX_BODY = 2000;

/**
 * A vendor's reply to a published review (reviews.md §11, Q2; TF-10): one per review, moderated by
 * Ops on the same published criteria before it shows, and shown only under its published review
 * while `reviews.replies.enabled` is on. Rewriting it sends it back to `pending`, as R5 does a
 * review.
 */
export const REPLY_STATUSES = ['pending', 'published', 'rejected'] as const;
export type ReplyStatus = (typeof REPLY_STATUSES)[number];
export const REPLY = stateMachine<ReplyStatus>('review_reply', {
  pending: ['published', 'rejected'],
  published: ['rejected'],
  rejected: [],
});
export const MAX_REPLY = 1000;
export const MIN_REPLY = 2;
/** A vendor's own reviews, newest first, on its reply page. */
export const OWN_REVIEWS_LIMIT = 100;
/** The shipped photos per review: `reviews.limits.max_photos`' default. */
export const MAX_PHOTOS = 6;
/** The most photos a review holds: the database's ceiling, the route's bound (adaptability.md §7). */
export const REVIEW_PHOTOS_CEILING = 20;
/** Reviews on a public page; the stats count them all. */
export const LATEST_ON_PAGE = 20;
export const QUEUE_LIMIT = 100;

export interface Stats {
  count: number;
  /** One decimal, or null without reviews. */
  average: number | null;
  /** How many reviews gave one star, two, … five. */
  stars: [number, number, number, number, number];
}

/** R3: stats from the published reviews' ratings, grouped by rating. */
export function statsOf(byRating: readonly { rating: number; n: number }[]): Stats {
  const stars: Stats['stars'] = [0, 0, 0, 0, 0];
  for (const { rating, n } of byRating) stars[rating - 1] = (stars[rating - 1] ?? 0) + n;
  const count = stars.reduce((a, b) => a + b, 0);
  const sum = stars.reduce((a, n, i) => a + n * (i + 1), 0);
  return { count, average: count ? Math.round((sum / count) * 10) / 10 : null, stars };
}
