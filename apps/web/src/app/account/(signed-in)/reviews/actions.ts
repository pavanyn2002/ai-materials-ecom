'use server';
// Writing and withdrawing a review (docs/design/reviews.md §3, §4), one set of actions behind the
// review pages of quick jobs, projects and materials orders. Each checks the session, calls
// core-api as the customer with the photos the form uploaded through /api/uploads (R1-52 APP-16),
// and comes back with a code the page turns into fixed words (W5).
import { redirect } from 'next/navigation';
import { platformForm } from '../../../../lib/account/feedback';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { reviewForm, reviewPath, reviewSubject } from '../../../../lib/account/reviews';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { storefrontSettings } from '../../../../lib/site-data';

const back = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);

async function context(form: FormData) {
  const subject = reviewSubject(form.get('subjectKind'), form.get('subjectId'));
  if (!subject) redirect('/account/projects');
  const path = reviewPath(subject.kind, subject.id);
  const customer = await requireCustomer(path);
  return {
    path,
    api: coreApi(customer.token),
    params: { path: { subjectKind: subject.kind, subjectId: subject.id } },
  };
}

export async function saveReview(form: FormData) {
  const { path, api, params } = await context(form);
  const parsed = reviewForm(form, (await storefrontSettings()).reviewPhotos);
  if ('error' in parsed) return back(path, { error: parsed.error });
  const { photoIds, keepPhotoIds, ...review } = parsed.input;
  const { data, error } = await api.PUT('/v1/reviews/{subjectKind}/{subjectId}', {
    params,
    body: { ...review, photoIds: [...keepPhotoIds, ...photoIds] },
  });
  if (!data) back(path, { error: errorCode(error) });
  back(path, { notice: 'review_sent' });
}

export async function withdrawReview(form: FormData) {
  const { path, api, params } = await context(form);
  const { response, error } = await api.DELETE('/v1/reviews/{subjectKind}/{subjectId}', {
    params,
  });
  if (!response.ok) back(path, { error: errorCode(error) });
  back(path, { notice: 'review_withdrawn' });
}

/** The customer's one rating of us at the job's release (two-way-feedback.md F3, F5). */
export async function ratePlatform(form: FormData) {
  const { path, api, params } = await context(form);
  if (params.path.subjectKind === 'materials_order') redirect(path);
  const parsed = platformForm(form);
  if ('error' in parsed) return back(path, { error: parsed.error });
  const { data, error } = await api.POST('/v1/feedback/{subjectKind}/{subjectId}/platform', {
    params: { path: { subjectKind: params.path.subjectKind, subjectId: params.path.subjectId } },
    body: parsed.input,
  });
  if (!data) back(path, { error: errorCode(error) });
  back(path, { notice: 'platform_rated' });
}
