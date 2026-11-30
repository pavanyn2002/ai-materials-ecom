// The customer's rating of {Brand} at a job's final release (docs/design/two-way-feedback.md §4),
// beside their review of the professional. core-api stays the authority (F1–F3): these rules only
// decide what to show and send. The customer's routes never carry a professional's rating of them
// (F4), so nothing here could show one.
import type { CoreApiPaths, createCoreApiClient } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import type { SubjectKind } from './reviews';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type FeedbackPath = CoreApiPaths['/v1/feedback/{subjectKind}/{subjectId}'];

export type MyFeedback = FeedbackPath['get']['responses'][200]['content']['application/json'];
export type FeedbackKind = 'project' | 'quick_job';

export const MAX_FEEDBACK_COMMENT = 500;

/** Only projects and quick jobs end in a release with a rating of us; materials orders do not. */
export const ratesUs = (kind: SubjectKind): kind is FeedbackKind =>
  kind === 'project' || kind === 'quick_job';

/**
 * The customer's feedback on a job, or null when there is none to give (another kind, 404) or it
 * did not load: the prompt is extra, and must never break R1-15's review page.
 */
export async function loadFeedback(
  api: CoreApi,
  kind: SubjectKind,
  id: string,
): Promise<MyFeedback | null> {
  if (!ratesUs(kind)) return null;
  const { data, response } = await api.GET('/v1/feedback/{subjectKind}/{subjectId}', {
    params: { path: { subjectKind: kind, subjectId: id } },
  });
  if (response.status === 404 || !data) return null;
  return data;
}

const Rating = z.coerce.number().int().min(1).max(5);
const Comment = z.string().trim().max(MAX_FEEDBACK_COMMENT);

/** Stars and an optional comment, or the code of what is wrong. */
export function platformForm(
  form: FormData,
): { input: { rating: number; comment?: string } } | { error: string } {
  const rating = Rating.safeParse(form.get('rating'));
  if (!rating.success) return { error: 'feedback_rating' };
  const comment = Comment.safeParse(form.get('comment') ?? '');
  if (!comment.success) return { error: 'feedback_comment' };
  return { input: { rating: rating.data, ...(comment.data ? { comment: comment.data } : {}) } };
}
