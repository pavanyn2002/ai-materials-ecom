'use server';
// A business's site stock (docs/design/site-inventory.md §6; TD-26): a keeper's movement sent with
// its key (from a draft kept on the device, so a draft sent again is recorded once), a movement
// reversed, goods sent to another site, received there or the sending cancelled, and the site's
// custodians named. Each makes the business the session's, calls core-api as the customer (which
// decides again who may do what) and answers with a code.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  asDraft,
  MOVEMENT_ID,
  parseCustodians,
  parseSiteStep,
  parseTransfer,
  parseTransferReceipt,
  siteStockHref,
  TRANSFER_ID,
  type DraftAnswer,
} from '../../../../../lib/account/site-stock';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);

/** The customer acting for the business: it is made the session's, or the page is left. */
async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/**
 * S5 to S7, S9: a movement drafted on the device, sent with the key it was drafted with. Answers
 * whether core-api took it (a replay too) or its refusal's code; the device keeps what it did not
 * take. Called from the drafts' component, never from a plain form.
 */
export async function sendStockDraft(input: unknown): Promise<DraftAnswer> {
  const draft = asDraft(input);
  if (!draft) return { ok: false, error: 'form' };
  const { orgId, contextId, key, body } = draft;
  const api = await acting(orgId, siteStockHref(orgId, contextId));
  const { data, error } = await api.POST('/v1/orgs/{orgId}/site-stock/{contextId}/movements', {
    params: { path: { orgId, contextId } },
    headers: { 'idempotency-key': key },
    body,
  });
  return data ? { ok: true } : { ok: false, error: errorCode(error) };
}

/** S8: a movement reversed once, with a reason, under a key the page made. */
export async function reverseStockMovement(form: FormData) {
  const site = parseSiteStep(form);
  if (!site) redirect(BOQS);
  const { orgId, contextId } = site;
  const page = siteStockHref(orgId, contextId);
  const movementId = String(form.get('movementId') ?? '');
  const attempt = z.uuid().safeParse(form.get('attempt'));
  const reason = String(form.get('reason') ?? '').trim();
  if (!MOVEMENT_ID.test(movementId) || !attempt.success) return back(page, { error: 'form' });
  if (reason.length < 3 || reason.length > 500) return back(page, { error: 'stock_reason' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/site-stock/{contextId}/movements/{movementId}/reversal',
    {
      params: { path: { orgId, contextId, movementId } },
      headers: { 'idempotency-key': attempt.data },
      body: { reason },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'reversed' });
}

/** S10: goods sent from this site to another of the business's. */
export async function sendStockTransfer(form: FormData) {
  const site = parseSiteStep(form);
  if (!site) redirect(BOQS);
  const { orgId, contextId } = site;
  const page = siteStockHref(orgId, contextId);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) return back(page, { error: 'form' });
  const parsed = parseTransfer(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/site-stock/{contextId}/transfers', {
    params: { path: { orgId, contextId } },
    headers: { 'idempotency-key': attempt.data },
    body: parsed.value,
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'sent' });
}

/** S10: the destination records what arrived of each line; a shortfall with its reason. */
export async function receiveStockTransfer(form: FormData) {
  const site = parseSiteStep(form);
  if (!site) redirect(BOQS);
  const { orgId, contextId } = site;
  const page = siteStockHref(orgId, contextId);
  const transferId = String(form.get('transferId') ?? '');
  const lines = Number(form.get('lines') ?? 0);
  if (!TRANSFER_ID.test(transferId) || !Number.isInteger(lines) || lines < 1 || lines > 50) {
    return back(page, { error: 'form' });
  }
  const parsed = parseTransferReceipt(form, lines);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/site-stock-transfers/{transferId}/receipt',
    { params: { path: { orgId, transferId } }, body: parsed.value },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'received' });
}

/** S10: the sender takes back a transfer not yet received. */
export async function cancelStockTransfer(form: FormData) {
  const site = parseSiteStep(form);
  if (!site) redirect(BOQS);
  const { orgId, contextId } = site;
  const page = siteStockHref(orgId, contextId);
  const transferId = String(form.get('transferId') ?? '');
  if (!TRANSFER_ID.test(transferId)) return back(page, { error: 'form' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/site-stock-transfers/{transferId}/cancel',
    { params: { path: { orgId, transferId } } },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'cancelled' });
}

/** S11: the members who keep this site, as an owner ticked them. */
export async function saveCustodians(form: FormData) {
  const site = parseSiteStep(form);
  if (!site) redirect(BOQS);
  const { orgId, contextId } = site;
  const page = siteStockHref(orgId, contextId);
  const userIds = parseCustodians(form);
  if (!userIds) return back(page, { error: 'form' });
  const api = await acting(orgId, page);
  const { data, error } = await api.PUT('/v1/orgs/{orgId}/site-stock/{contextId}/custodians', {
    params: { path: { orgId, contextId } },
    body: { userIds },
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'custodians' });
}
