// The review moderation queue's rules (reviews.md §3, §4): the published reject reasons, what a
// row shows and where its subject lives in Ops. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { age } from './orders';

export type OpsReview =
  CoreApiPaths['/admin/reviews']['get']['responses'][200]['content']['application/json']['reviews'][number];
export type ReviewStatus = OpsReview['status'];
export type RejectReason = NonNullable<OpsReview['rejectReason']>;
/** A business's reply waiting for Ops, with the review it answers (reviews.md §11). */
export type OpsReply =
  CoreApiPaths['/admin/reviews/replies']['get']['responses'][200]['content']['application/json']['replies'][number];

export const REVIEW_STATUSES: readonly ReviewStatus[] = ['pending', 'published', 'rejected'];

export const REVIEW_STATUS: Record<ReviewStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'warning' },
  published: { label: 'Published', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
};

/** The published moderation criteria (reviews.md §3, R6): the only reasons to reject. */
export const REJECT_REASONS: Record<RejectReason, string> = {
  personal_data: 'Personal data (phone numbers, addresses, others’ names, faces)',
  abusive: 'Abusive',
  not_about_the_work: 'Not about the work',
  advertising: 'Advertising',
  unlawful: 'Unlawful',
};

export const isRejectReason = (value: string): value is RejectReason =>
  Object.hasOwn(REJECT_REASONS, value);

export const KIND_LABEL: Record<OpsReview['subjectKind'], string> = {
  quick_job: 'Quick job',
  project: 'Project',
  materials_order: 'Materials order',
};

/** The Ops page for a review's subject, where there is one (none for quick jobs yet). */
export function subjectHref(kind: OpsReview['subjectKind'], id: string): string | null {
  if (kind === 'materials_order') return `/queues/materials-orders/${id}`;
  if (kind === 'project') return `/projects/${id}`;
  return null;
}

/** "★★★☆☆" for the eye and "3 out of 5 stars" for everyone. */
export function stars(rating: number): { glyphs: string; label: string } {
  const n = Math.min(5, Math.max(0, Math.round(rating)));
  return { glyphs: '★'.repeat(n) + '☆'.repeat(5 - n), label: `${n} out of 5 stars` };
}

const EXCERPT_CHARS = 80;

/** The first words of a review's text, on one line. */
export function excerpt(body: string | null): string {
  const flat = (body ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '(rating only)';
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : flat;
}

export interface ReviewRow {
  id: string;
  status: ReviewStatus;
  rating: number;
  body: string | null;
  excerpt: string;
  displayName: string;
  org: string;
  kind: string;
  subjectId: string;
  subjectHref: string | null;
  photos: OpsReview['photos'];
  rejectReason: string | null;
  rejectNote: string | null;
  version: number;
  age: string;
}

/** A queue row; `linkSubjects` is false for staff who cannot open the subject's page. */
export function reviewRow(review: OpsReview, now: Date, linkSubjects: boolean): ReviewRow {
  return {
    id: review.id,
    status: review.status,
    rating: review.rating,
    body: review.body,
    excerpt: excerpt(review.body),
    displayName: review.displayName,
    org: review.orgName ?? review.orgId,
    kind: KIND_LABEL[review.subjectKind],
    subjectId: review.subjectId,
    subjectHref: linkSubjects ? subjectHref(review.subjectKind, review.subjectId) : null,
    photos: review.photos.map((p) => ({
      id: p.id,
      thumbUrl: httpUrl(p.thumbUrl),
      mediumUrl: httpUrl(p.mediumUrl),
    })),
    rejectReason: review.rejectReason ? REJECT_REASONS[review.rejectReason] : null,
    rejectNote: review.rejectNote,
    version: review.version,
    // Since the last change: a customer's edit sends a review back to pending (R5).
    age: age(review.updatedAt, now),
  };
}

/** The API's refusal in this queue's words: generic codes would talk about orders and commerce. */
export function reviewError(code: string): string {
  if (code === 'INVALID_TRANSITION' || code === 'NOT_FOUND') return 'review_state';
  if (code === 'FORBIDDEN') return 'review_forbidden';
  return code;
}

/** The decision's `version` from the form: a whole number of 1 or more, else null. */
export function versionOf(value: string): number | null {
  return /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;
}

/** The optional note to the customer: empty is none, else 3 to 500 characters (null: refused). */
export function rejectNoteOf(value: string): { note: string | undefined } | null {
  const note = value.trim();
  if (!note) return { note: undefined };
  return note.length >= 3 && note.length <= 500 ? { note } : null;
}

/** Only http(s) links reach an href or src. */
export const httpUrl = (url: string | null): string | null =>
  url && /^https?:\/\//i.test(url) ? url : null;
