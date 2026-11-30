'use server';
// A buyer's BOQs (docs/design/boq.md §4): make one from rows read in the browser, a template or a
// board (one attempt, one BOQ, W3); a large upload's first batch and the rest in turn (B6, TD-02),
// each answering the uploader instead of moving the page; a PDF read by the AI into draft rows (B9,
// one BOQ per file); fix or correct a row, or accept a draft as read (B7, B9); ask the AI about the
// rest; put it in the cart at the visitor's place, as the cart's own forms do, in batches the cart
// can hold (B5); delete it; open and close a business's sites (B11, purchasing.md P2). Each checks
// the session, calls core-api as the customer and comes back with a code (W5).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import {
  assistError,
  BOQ_ID,
  parseBatch,
  parseCorrection,
  parseNewBoq,
  parseRowFix,
  remainingParam,
  skippedParam,
} from '../../../../lib/account/boqs';
import { parsePdfRead, type PdfReadAnswer } from '../../../../lib/account/boq-pdf';
import type { BatchAnswer } from '../../../../lib/account/boq-upload';
import {
  boqsHref,
  CONTEXT_ID,
  newBoqHref,
  ORG_ID,
  ownershipOf,
} from '../../../../lib/account/boq-owners';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { parseBidsAsk } from '../../../../lib/account/rfqs';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { BOARD_ID } from '../../../../lib/storefront/boards';
import { visitorPlace } from '../../../../lib/site-data';

const LIST = '/account/boqs';
/** The longest site name core-api takes (purchasing.md P2). */
const MAX_SITE_NAME = 80;
const NEW = '/account/boqs/new';
const boqPath = (id: string) => `${LIST}/${id}`;
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);

/** B11: the making page a form came from, with the business and site it was for. */
function newPageOf(form: FormData): string {
  const owned = ownershipOf(form);
  if (!owned.ok || !owned.value.orgId) return NEW;
  return newBoqHref({ orgId: owned.value.orgId, contextId: owned.value.contextId ?? null });
}
const notice = (path: string, code: NoticeCode, more: Record<string, string> = {}) =>
  back(path, { notice: code, ...more });

/** Made by the uploader in one go, a template or a board; errors go back where the form was. */
export async function postBoq(form: FormData) {
  const boardId = String(form.get('boardId') ?? '');
  const from = BOARD_ID.test(boardId) ? `/account/boards/${boardId}` : newPageOf(form);
  const customer = await requireCustomer(from);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) return back(from, { error: 'form' });
  const parsed = parseNewBoq(form);
  if (!parsed.ok) return back(from, { error: parsed.error });
  const { data, error } = await coreApi(customer.token).POST('/v1/boqs', {
    headers: { 'idempotency-key': attempt.data },
    body: parsed.value,
  });
  if (!data) return back(from, { error: errorCode(error) });
  notice(boqPath(data.id), 'boq_made');
}

/**
 * B6: a large upload's first batch with the total it says it has; the BOQ's id answers, and the
 * uploader sends the rest with `addBoqBatch`. One attempt, one BOQ, as `postBoq`.
 */
export async function startBoq(form: FormData): Promise<BatchAnswer> {
  const customer = await requireCustomer(newPageOf(form));
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) return { ok: false, error: 'form' };
  const parsed = parseNewBoq(form);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { data, error } = await coreApi(customer.token).POST('/v1/boqs', {
    headers: { 'idempotency-key': attempt.data },
    body: parsed.value,
  });
  return data
    ? { ok: true, id: data.id, kept: data.rows.length }
    : { ok: false, error: errorCode(error) };
}

/**
 * B6: the next batch, from the row after those kept. A batch already taken answers as it is (a
 * retry); one that skips rows answers the row to send from.
 */
export async function addBoqBatch(input: unknown): Promise<BatchAnswer> {
  const parsed = parseBatch(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { boqId, fromRowNo, rows } = parsed.value;
  const customer = await requireCustomer(boqPath(boqId));
  const { data, error } = await coreApi(customer.token).POST('/v1/boqs/{id}/rows', {
    params: { path: { id: boqId } },
    body: { fromRowNo, rows },
  });
  if (data) return { ok: true, id: data.id, kept: data.rows.length };
  const details = (error as { error?: { details?: { nextRowNo?: unknown } } } | undefined)?.error
    ?.details;
  const next = typeof details?.nextRowNo === 'number' ? { nextRowNo: details.nextRowNo } : {};
  return { ok: false, error: errorCode(error), ...next };
}

/**
 * B9: the uploaded PDF read by the AI into a new BOQ of draft rows; its id answers the uploader,
 * which opens it. No BOQ: the AI's reason (switched off, its day's reads used, failed) or the
 * refusal's code, for the uploader to say with the way to type the rows instead.
 */
export async function readBoqPdf(input: unknown): Promise<PdfReadAnswer> {
  const parsed = parsePdfRead(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const customer = await requireCustomer(NEW);
  const { data, error } = await coreApi(customer.token).POST('/v1/boqs/from-pdf', {
    body: parsed.value,
  });
  if (!data) return { ok: false, error: errorCode(error) };
  return 'reason' in data ? { ok: false, reason: data.reason } : { ok: true, id: data.draft.id };
}

async function context(form: FormData) {
  const id = String(form.get('boqId') ?? '');
  if (!BOQ_ID.test(id)) redirect(LIST);
  const customer = await requireCustomer(boqPath(id));
  return { id, api: coreApi(customer.token) };
}

/** A candidate chosen, the AI's match confirmed, the quantity changed, or the row left out. */
export async function fixBoqRow(form: FormData) {
  const { id, api } = await context(form);
  const fix = parseRowFix(form);
  if (!fix.ok) return back(boqPath(id), { error: fix.error });
  const { data, error } = await api.PUT('/v1/boqs/{id}/rows/{rowNo}', {
    params: { path: { id, rowNo: fix.value.rowNo } },
    body: fix.value.body,
  });
  if (!data) return back(boqPath(id), { error: errorCode(error) });
  notice(boqPath(id), 'boq_row_saved');
}

/**
 * B7: the row's values corrected; core-api keeps the change with its before and after. A PDF
 * draft accepted as read (B9) sends its values unchanged, kept as a correction that changed none.
 */
export async function correctBoqRow(form: FormData) {
  const { id, api } = await context(form);
  const correction = parseCorrection(form);
  if (!correction.ok) return back(boqPath(id), { error: correction.error });
  const { data, error } = await api.POST('/v1/boqs/{id}/rows/{rowNo}/corrections', {
    params: { path: { id, rowNo: correction.value.rowNo } },
    body: correction.value.body,
  });
  if (!data) return back(boqPath(id), { error: errorCode(error) });
  notice(boqPath(id), form.get('accept') ? 'boq_draft_accepted' : 'boq_row_corrected');
}

/** §5.5: a draft is applied as unconfirmed matches; no draft leaves every row as it was. */
export async function assistBoq(form: FormData) {
  const { id, api } = await context(form);
  const { data, error } = await api.POST('/v1/boqs/{id}/assist', { params: { path: { id } } });
  if (!data) return back(boqPath(id), { error: errorCode(error) });
  if ('reason' in data) return back(boqPath(id), { error: assistError(data.reason) });
  notice(boqPath(id), 'boq_assisted');
}

/**
 * B5: to the cart when every row went in; else back here, naming the rows skipped and the rows
 * waiting for the next batch (the cart's limit reached).
 */
export async function cartBoq(form: FormData) {
  const { id, api } = await context(form);
  const { place } = await visitorPlace();
  const { data, error } = await api.POST('/v1/boqs/{id}/cart', {
    params: { path: { id } },
    body: { city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) },
  });
  if (!data) return back(boqPath(id), { error: errorCode(error) });
  if (data.skipped.length === 0 && data.remaining.length === 0) {
    redirect('/cart?cart=boq_carted');
  }
  const more = {
    ...(data.skipped.length > 0 ? { skipped: skippedParam(data.skipped) } : {}),
    ...(data.remaining.length > 0 ? { remaining: remainingParam(data.remaining) } : {}),
  };
  notice(boqPath(id), data.remaining.length > 0 ? 'boq_carted_batch' : 'boq_carted_some', more);
}

/**
 * TD-03 (rfqs.md §10.1): the BOQ's rows that may be asked for, as a request for bids owned as the
 * BOQ is; one attempt, one request. The request's page shows every row it does not ask for, and why.
 */
export async function askForBids(form: FormData) {
  const { id, api } = await context(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) return back(boqPath(id), { error: 'form' });
  const ask = parseBidsAsk(form);
  if (!ask.ok) return back(boqPath(id), { error: ask.error });
  const { data, error } = await api.POST('/v1/boqs/{id}/rfq', {
    params: { path: { id } },
    headers: { 'idempotency-key': attempt.data },
    body: ask.value,
  });
  if (!data) return back(boqPath(id), { error: errorCode(error) });
  notice(`/account/rfqs/${data.rfq.id}`, 'rfq_from_boq');
}

export async function discardBoq(form: FormData) {
  const { id, api } = await context(form);
  const { response, error } = await api.DELETE('/v1/boqs/{id}', { params: { path: { id } } });
  if (!response.ok) return back(boqPath(id), { error: errorCode(error) });
  notice(LIST, 'boq_deleted');
}

/** P2: a site added to the business's list (owners and purchasers; core-api checks again). */
export async function openSite(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  if (!ORG_ID.test(orgId)) redirect(LIST);
  const list = boqsHref(orgId);
  const customer = await requireCustomer(list);
  const name = String(form.get('name') ?? '').trim();
  if (!name || name.length > MAX_SITE_NAME) return back(list, { error: 'site_name' });
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/orgs/{orgId}/procurement-contexts',
    { params: { path: { orgId } }, body: { name } },
  );
  if (!data) return back(list, { error: errorCode(error) });
  notice(list, 'site_opened');
}

/** P2: a site closed; its BOQs stay the business's. */
export async function closeSite(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const contextId = String(form.get('contextId') ?? '');
  if (!ORG_ID.test(orgId) || !CONTEXT_ID.test(contextId)) redirect(LIST);
  const list = boqsHref(orgId);
  const customer = await requireCustomer(list);
  const { data, error } = await coreApi(customer.token).PATCH(
    '/v1/orgs/{orgId}/procurement-contexts/{contextId}',
    { params: { path: { orgId, contextId } }, body: { status: 'closed' } },
  );
  if (!data) return back(list, { error: errorCode(error) });
  notice(list, 'site_closed');
}
