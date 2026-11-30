'use server';
// Ops' decisions on a review (reviews.md §3, R4, R6): publish, or reject for a published reason
// (a takedown when it was published). Each names the version the page showed, so an edit by the
// customer since is refused (REVIEW_CHANGED) and the queue reloads with the new text.
import { redirect } from 'next/navigation';
import { bulkQuery, runEach, selectedValues } from '../../../../lib/bulk';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { isRejectReason, rejectNoteOf, reviewError, versionOf } from '../../../../lib/reviews';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const REVIEW_ID = /^rev_[0-9A-HJKMNP-TV-Z]{26}$/;
const QUEUE = '/queues/reviews';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(QUEUE, params));

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The review and version from the form, and an API client for a staff member who may decide. */
async function context(form: FormData) {
  const id = text(form, 'reviewId');
  const version = versionOf(text(form, 'version'));
  if (!REVIEW_ID.test(id) || version === null) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'reviews:moderate')) back({ error: 'review_forbidden' });
  return { api: coreApi(staff.token), path: { id }, version };
}

export async function publishReview(form: FormData) {
  const { api, path, version } = await context(form);
  const { error } = await api.POST('/admin/reviews/{id}/publish', {
    params: { path },
    body: { version },
  });
  if (error) back({ error: reviewError(errorCode(error)) });
  back({ notice: 'review_published' });
}

export async function rejectReview(form: FormData) {
  const { api, path, version } = await context(form);
  const reason = text(form, 'reason');
  if (!isRejectReason(reason)) return back({ error: 'review_reason' });
  const note = rejectNoteOf(text(form, 'note'));
  if (!note) return back({ error: 'review_note' });
  const { error } = await api.POST('/admin/reviews/{id}/reject', {
    params: { path },
    body: { version, reason, ...(note.note ? { note: note.note } : {}) },
  });
  if (error) back({ error: reviewError(errorCode(error)) });
  back({ notice: form.get('takedown') === 'true' ? 'review_taken_down' : 'review_rejected' });
}

/** Bulk (ops-operations.md §4.5): publish each selected review on the version shown, in turn. */
export async function publishSelected(form: FormData) {
  const items = selectedValues(form.getAll('review'), /^rev_[0-9A-HJKMNP-TV-Z]{26}@[1-9]\d{0,8}$/);
  if (!items) return back({ error: 'bulk_none' });
  const staff = await requireStaff();
  if (!can(staff, 'reviews:moderate')) return back({ error: 'review_forbidden' });
  const api = coreApi(staff.token);
  const versions = new Map(items.map((item) => item.split('@') as [string, string]));
  const result = await runEach('publish', [...versions.keys()], async (id) => {
    const { error } = await api.POST('/admin/reviews/{id}/publish', {
      params: { path: { id } },
      body: { version: Number(versions.get(id)) },
    });
    return error ? reviewError(errorCode(error)) : null;
  });
  redirect(withQuery(QUEUE, bulkQuery(result)));
}

/** A business's reply (reviews.md §11): its review, version and the decision's API client. */
async function replyContext(form: FormData) {
  const id = text(form, 'reviewId');
  const version = versionOf(text(form, 'version'));
  if (!REVIEW_ID.test(id) || version === null) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'reviews:moderate')) back({ error: 'review_forbidden' });
  return { api: coreApi(staff.token), path: { id }, version };
}

/** The API's refusal of a reply decision in this page's words. */
const replyError = (code: string) =>
  code === 'INVALID_TRANSITION' || code === 'NOT_FOUND' ? 'reply_state' : reviewError(code);

export async function publishReply(form: FormData) {
  const { api, path, version } = await replyContext(form);
  const { error } = await api.POST('/admin/reviews/{id}/reply/publish', {
    params: { path },
    body: { version },
  });
  if (error) back({ error: replyError(errorCode(error)) });
  back({ notice: 'reply_published' });
}

export async function rejectReply(form: FormData) {
  const { api, path, version } = await replyContext(form);
  const reason = text(form, 'reason');
  if (!isRejectReason(reason)) return back({ error: 'review_reason' });
  const note = rejectNoteOf(text(form, 'note'));
  if (!note) return back({ error: 'review_note' });
  const { error } = await api.POST('/admin/reviews/{id}/reply/reject', {
    params: { path },
    body: { version, reason, ...(note.note ? { note: note.note } : {}) },
  });
  if (error) back({ error: replyError(errorCode(error)) });
  back({ notice: 'reply_rejected' });
}
