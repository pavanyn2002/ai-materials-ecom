'use server';
// Restock (docs/design/restock-suggestions.md §6; plan TD-22): an owner starts a draft
// purchase from the suggestions, changes it, marks it placed once they have ordered from their
// own supplier, closes it or discards it. Each goes to core-api, which records it; nothing is
// ordered, paid for or moved in stock by any of them (RS2).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import {
  DRAFT_ID,
  editBody,
  placeBody,
  restockError,
  startBody,
  unitsField,
} from '../../../lib/restock';
import { coreApi, requireOwner } from '../../../lib/session';
import { isFormKey } from '../../../lib/transfers';

const PAGE = '/restock';
const WORDS = ['supplierName', 'reference', 'note'] as const;

const back = (params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(withQuery(PAGE, params) + anchor);

/** The named fields and each named product's units, as text. */
const fieldsOf = (form: FormData, names: readonly string[], offerIds: readonly string[]) =>
  Object.fromEntries(
    [...names, ...offerIds.map(unitsField)].map((name) => [name, String(form.get(name) ?? '')]),
  );

/** core-api's answer as the page's notice, or its refusal in the page's words. */
function answer(error: unknown, notice: NoticeCode, anchor: string): never {
  if (error) return back({ error: restockError(errorCode(error)) }, anchor);
  return back({ notice }, anchor);
}

/** "Start a draft": the ticked products with the units beside them. */
export async function startDraft(form: FormData) {
  const seller = await requireOwner(PAGE);
  const key = String(form.get('idempotencyKey') ?? '');
  if (!isFormKey(key)) return back({ error: 'form' }, '#to-order');
  const picked = form.getAll('pick').map(String);
  const read = startBody(picked, fieldsOf(form, WORDS, picked));
  if ('error' in read) return back({ error: read.error }, '#to-order');
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/restock/drafts', {
    params: { path: { orgId: seller.org.id }, header: { 'idempotency-key': key } },
    body: read.body,
  });
  return answer(error, 'restock_started', error ? '#to-order' : '#drafts');
}

/** The draft a form names, and the place on the page to come back to. */
function draftOn(form: FormData) {
  const draftId = String(form.get('draftId') ?? '');
  if (!DRAFT_ID.test(draftId)) return back({ error: 'form' });
  return { draftId, anchor: `#${draftId}` };
}

/** "Save": the draft's units (blank takes a product off) and words, under the version shown. */
export async function saveDraft(form: FormData) {
  const { draftId, anchor } = draftOn(form);
  const seller = await requireOwner(PAGE);
  const offerIds = form.getAll('offerId').map(String);
  const read = editBody(offerIds, fieldsOf(form, [...WORDS, 'version'], offerIds));
  if ('error' in read) return back({ error: read.error }, anchor);
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/restock/drafts/{draftId}', {
    params: { path: { orgId: seller.org.id, draftId } },
    body: read.body,
  });
  return answer(error, 'restock_saved', anchor);
}

/** "Mark as placed": the owner ordered it themselves; an optional reference of their own. */
export async function placeDraft(form: FormData) {
  const { draftId, anchor } = draftOn(form);
  const seller = await requireOwner(PAGE);
  const read = placeBody(fieldsOf(form, ['reference'], []));
  if ('error' in read) return back({ error: read.error }, anchor);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/restock/drafts/{draftId}/place',
    { params: { path: { orgId: seller.org.id, draftId } }, body: read.body },
  );
  return answer(error, 'restock_placed', anchor);
}

/** "Close": the goods came or the order is done; it stops counting as coming. */
export async function closeDraft(form: FormData) {
  const { draftId, anchor } = draftOn(form);
  const seller = await requireOwner(PAGE);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/restock/drafts/{draftId}/close',
    { params: { path: { orgId: seller.org.id, draftId } } },
  );
  return answer(error, 'restock_closed', anchor);
}

/** "Discard": a mistake, or an order cancelled. */
export async function discardDraft(form: FormData) {
  const { draftId, anchor } = draftOn(form);
  const seller = await requireOwner(PAGE);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/restock/drafts/{draftId}/discard',
    { params: { path: { orgId: seller.org.id, draftId } } },
  );
  return answer(error, 'restock_discarded', anchor);
}
