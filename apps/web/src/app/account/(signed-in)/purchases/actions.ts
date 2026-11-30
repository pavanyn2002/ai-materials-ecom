'use server';
// A business's saved purchases (docs/design/purchasing.md §7; TD-04): save the cart, or an earlier
// order for another site, for the business (one attempt, one purchase); save it again; hand it on;
// take it into the cart; send it back; withdraw it; and give a site its address (P6). Each makes
// the business the session's (core-api acts for the active organisation and checks the role
// again), calls core-api as the customer and comes back with a code (W5).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { boqsHref, ORG_ID } from '../../../../lib/account/boq-owners';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import {
  parseNote,
  parseSave,
  parseSiteAddress,
  parseStep,
  purchaseHref,
  purchasesHref,
  takenParams,
} from '../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { boqOrgsOf } from '../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);
const notice = (path: string, code: NoticeCode, more: Record<string, string> = {}) =>
  back(path, { notice: code, ...more });

/** The customer acting for the business: it is made the session's, or the page is left. */
async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/** A step's form: the business, the purchase and the revision the page showed. */
async function step(form: FormData) {
  const parsed = parseStep(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, purchaseId, revision } = parsed.value;
  const page = purchaseHref(orgId, purchaseId);
  const api = await acting(orgId, page);
  return { api, page, revision, path: { orgId, purchaseId } };
}

/** P7, P8: the cart, or an earlier order for another site, saved for the business. */
export async function savePurchase(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const parsed = parseSave(form);
  if (!parsed.ok) {
    if (parsed.error === 'form' || !ORG_ID.test(orgId)) redirect(BOQS);
    return back(purchasesHref(orgId), { error: parsed.error });
  }
  const list = purchasesHref(parsed.value.orgId);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) return back(list, { error: 'form' });
  const api = await acting(parsed.value.orgId, list);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/saved-purchases', {
    params: { path: { orgId: parsed.value.orgId } },
    headers: { 'idempotency-key': attempt.data },
    body: parsed.value.body,
  });
  if (!data) return back(list, { error: errorCode(error) });
  notice(purchaseHref(parsed.value.orgId, data.id), 'purchase_saved');
}

/** P7: the preparer's cart saved again as the next revision. */
export async function revisePurchase(form: FormData) {
  const { api, page, revision, path } = await step(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  const note = parseNote(form, false);
  if (!attempt.success) return back(page, { error: 'form' });
  if (!note.ok) return back(page, { error: 'purchase_note' });
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/saved-purchases/{purchaseId}/revisions',
    {
      params: { path },
      headers: { 'idempotency-key': attempt.data },
      body: { revision, ...(note.value ? { note: note.value } : {}) },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'purchase_revised');
}

/** P7: handed to those who place the business's purchases. */
export async function handOnPurchase(form: FormData) {
  const { api, page, revision, path } = await step(form);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/handoff', {
    params: { path },
    body: { revision },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'purchase_handed');
}

/** P8, P9: its lines into the member's own cart, bought for the business; what was left is said. */
export async function takePurchase(form: FormData) {
  const { api, page, revision, path } = await step(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) return back(page, { error: 'form' });
  const { data, error } = await api.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/take', {
    params: { path },
    headers: { 'idempotency-key': attempt.data },
    body: { revision },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'purchase_taken', takenParams(data));
}

/** P7: sent back to its preparer with why. */
export async function giveBackPurchase(form: FormData) {
  const { api, page, revision, path } = await step(form);
  const note = parseNote(form, true);
  if (!note.ok || !note.value) return back(page, { error: 'purchase_note' });
  const { data, error } = await api.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/return', {
    params: { path },
    body: { revision, note: note.value },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'purchase_returned');
}

/** P7: ended by its preparer or by one who places. */
export async function withdrawPurchase(form: FormData) {
  const { api, page, path } = await step(form);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/withdraw', {
    params: { path },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(purchasesHref(path.orgId), 'purchase_withdrawn');
}

/** P6: a site given one of the business's own addresses, or left without one. */
export async function setSiteAddress(form: FormData) {
  const parsed = parseSiteAddress(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, contextId, siteAddressId } = parsed.value;
  const list = boqsHref(orgId);
  const api = await acting(orgId, list);
  const { data, error } = await api.PATCH('/v1/orgs/{orgId}/procurement-contexts/{contextId}', {
    params: { path: { orgId, contextId } },
    body: { siteAddressId },
  });
  if (!data) return back(list, { error: errorCode(error) });
  notice(list, 'site_address_saved');
}
