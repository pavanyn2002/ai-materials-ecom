// A customer's review of finished work (docs/design/reviews.md): what can be reviewed and where its
// form lives, the review's state and the published moderation criteria in words, the name the form
// suggests, and the form's parsing. core-api stays the authority (R1, R5, R6): these rules only
// decide what to show and send.
import type { CoreApiPaths, createCoreApiClient } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountReviews } from '../../i18n/messages/lib-account-reviews';
import { formPhotoIds, JOB_ID, MEDIA_ID, ORDER_ID } from './ids';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type ReviewPath = CoreApiPaths['/v1/reviews/{subjectKind}/{subjectId}'];

export type MyReview = ReviewPath['get']['responses'][200]['content']['application/json'];
export type Review = NonNullable<MyReview['review']>;
export type SubjectKind = Review['subjectKind'];
export type RejectReason = NonNullable<Review['rejectReason']>;

export const PROJECT_ID = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * As the API takes them (reviews.md §2). The route's six photos are the hard bound;
 * `reviews.limits.max_photos` (public, R2-74) may set fewer, and the pages pass the value in force.
 */
export const MAX_REVIEW_PHOTOS = 6;
export const MAX_REVIEW_TEXT = 2000;
export const Rating = z.coerce.number().int().min(1).max(5);
export const ReviewText = z.string().trim().max(MAX_REVIEW_TEXT);
export const DisplayName = z.string().trim().min(2).max(40);

const t = (locale: Locale) => translator(locale, libAccountReviews);

/** Each kind's id and its page in the customer area. */
export const SUBJECTS: Record<SubjectKind, { id: RegExp; page: string }> = {
  quick_job: { id: JOB_ID, page: '/account/jobs' },
  project: { id: PROJECT_ID, page: '/account/projects' },
  materials_order: { id: ORDER_ID, page: '/account/materials-orders' },
};

/** When a kind opens for a review (R1), in words: "once the job is done". */
export const reviewOpens = (kind: SubjectKind, locale: Locale): string =>
  t(locale)(`opens.${kind}`);

export const subjectPath = (kind: SubjectKind, id: string) => `${SUBJECTS[kind].page}/${id}`;
export const reviewPath = (kind: SubjectKind, id: string) => `${subjectPath(kind, id)}/review`;

/** The subject a form names, when its kind is known and the id is one of that kind. */
export function reviewSubject(
  kind: unknown,
  id: unknown,
): { kind: SubjectKind; id: string } | null {
  if (typeof kind !== 'string' || !Object.hasOwn(SUBJECTS, kind) || typeof id !== 'string') {
    return null;
  }
  return SUBJECTS[kind as SubjectKind].id.test(id) ? { kind: kind as SubjectKind, id } : null;
}

/**
 * The published moderation criteria (R6, IS 19000), each the reason a review may be held back
 * for, in plain words.
 */
const REJECT_REASONS = [
  'personal_data',
  'abusive',
  'not_about_the_work',
  'advertising',
  'unlawful',
] as const satisfies readonly RejectReason[];

export const criteria = (locale: Locale): Record<RejectReason, { title: string; text: string }> => {
  const say = t(locale);
  const entries = REJECT_REASONS.map(
    (reason) => [reason, { title: say(`title.${reason}`), text: say(`text.${reason}`) }] as const,
  );
  return Object.fromEntries(entries) as Record<RejectReason, { title: string; text: string }>;
};

/**
 * The name the form suggests: a first name and the last name's initial ("Asha R."), from the
 * customer's own name. Nothing when there is no name, or it does not look like one (a phone
 * number or an email is personal data, not a name to publish).
 */
export function suggestedName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || !parts.every((p) => /^\p{L}[\p{L}\p{M}.'’-]*$/u.test(p))) return '';
  const first = parts[0]!;
  const last = parts.length > 1 ? parts[parts.length - 1]! : '';
  const suggestion = last ? `${first} ${last[0]!.toLocaleUpperCase('en-IN')}.` : first;
  return DisplayName.safeParse(suggestion).success ? suggestion : '';
}

export interface ReviewInput {
  rating: number;
  body?: string;
  displayName: string;
  /** Photos already on the review that the customer kept. */
  keepPhotoIds: string[];
  /** New photos, already uploaded through /api/uploads (R1-52 APP-16). */
  photoIds: string[];
}

/** The review form's fields, or the code of the first thing wrong with them. */
export function reviewForm(
  form: FormData,
  /** `reviews.limits.max_photos` in force. */
  maxPhotos: number = MAX_REVIEW_PHOTOS,
): { input: ReviewInput } | { error: string } {
  const rating = Rating.safeParse(form.get('rating'));
  if (!rating.success) return { error: 'review_rating' };
  const body = ReviewText.safeParse(form.get('body') ?? '');
  if (!body.success) return { error: 'review_text' };
  const displayName = DisplayName.safeParse(form.get('displayName') ?? '');
  if (!displayName.success) return { error: 'review_name' };
  const keepPhotoIds = [
    ...new Set(
      form
        .getAll('keepPhoto')
        .filter((v): v is string => typeof v === 'string' && MEDIA_ID.test(v)),
    ),
  ];
  const photoIds = formPhotoIds(form).filter((id) => !keepPhotoIds.includes(id));
  if (keepPhotoIds.length + photoIds.length > maxPhotos) return { error: 'review_photos' };
  return {
    input: {
      rating: rating.data,
      ...(body.data ? { body: body.data } : {}),
      displayName: displayName.data,
      keepPhotoIds,
      photoIds,
    },
  };
}

/** The customer's review of a subject and whether it is open for one; null when not theirs. */
export async function loadReview(
  api: CoreApi,
  kind: SubjectKind,
  id: string,
): Promise<MyReview | null> {
  const { data, response } = await api.GET('/v1/reviews/{subjectKind}/{subjectId}', {
    params: { path: { subjectKind: kind, subjectId: id } },
  });
  if (response.status === 404) return null;
  if (!data) throw new Error(`review failed with HTTP ${response.status}`);
  return data;
}
