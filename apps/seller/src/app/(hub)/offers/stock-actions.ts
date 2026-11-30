'use server';
// The manual stock correction path (offers.md §3.1, plan TD-08c): an owner records units
// received, damaged or lost, or counted, with a reason, or confirms the count the page showed in
// one tap, when its own system is down or stock moved outside it. Each goes to core-api's reasoned
// adjustment with the Idempotency-Key its form was rendered with, so a double submit moves stock
// once. Only the seller's own offers at its pickup addresses (city-wide rows are Ops' price lists).
import { redirect } from 'next/navigation';
import {
  adjustmentBody,
  adjustOutcome,
  confirmBody,
  isAdjustKey,
  listQuery,
  type AdjustmentBody,
  type Read,
} from '../../../lib/adjustments';
import { offers } from '../../../lib/api';
import { errorCode } from '../../../lib/messages';
import { OFFER_ID, withQuery } from '../../../lib/paths';
import { coreApi, requireOwner, type Seller } from '../../../lib/session';

type Back = (params: { notice?: string; error?: string }, anchor?: string) => never;

const textFields = (form: FormData, names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, String(form.get(name) ?? '')]));

/** The offer the form names, the page to go back to, and the owner acting. */
async function actingOn(form: FormData, fromList: boolean) {
  const offerId = String(form.get('offerId') ?? '');
  if (!OFFER_ID.test(offerId)) redirect('/offers');
  const page = `/offers/${offerId}`;
  const list = listQuery(textFields(form, ['location', 'q', 'low', 'count']));
  const back: Back = (params, anchor = '') =>
    redirect(
      fromList ? withQuery('/offers', { ...list, ...params }) : withQuery(page, params) + anchor,
    );
  const seller = await requireOwner(fromList ? '/offers' : page);
  // The seller's own offer at one of its locations; core-api refuses untracked stock itself.
  const offer = (await offers(seller)).find((o) => o.id === offerId);
  if (!offer?.locationId) return back({ error: 'NOT_FOUND' });
  return { offerId, seller, back };
}

/** core-api's adjustment, once per key; the answer as the page's notice or error. */
async function adjust(
  seller: Seller,
  offerId: string,
  key: string,
  body: AdjustmentBody,
  confirmed: boolean,
): Promise<{ notice: string } | { error: string }> {
  const { data, error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/offers/{offerId}/adjustments',
    {
      params: { path: { orgId: seller.org.id, offerId }, header: { 'idempotency-key': key } },
      body,
    },
  );
  if (!data) return { error: errorCode(error) };
  return adjustOutcome(body.kind, data.outcome, confirmed);
}

async function send(form: FormData, read: Read, fromList: boolean, confirmed: boolean) {
  const { offerId, seller, back } = await actingOn(form, fromList);
  const key = String(form.get('idempotencyKey') ?? '');
  if (!isAdjustKey(key)) return back({ error: 'form' }, '#adjust');
  if ('error' in read) return back({ error: read.error }, '#adjust');
  const done = await adjust(seller, offerId, key, read.body, confirmed);
  return back(done, 'error' in done ? '#adjust' : '');
}

/** "Adjust stock": units received, damaged or lost, or counted, with the owner's reason. */
export async function adjustStock(form: FormData) {
  const read = adjustmentBody(textFields(form, ['kind', 'quantity', 'reason', 'shownAt']));
  await send(form, read, false, false);
}

/**
 * "Confirm this count", on the offer page or a "Count again" row of the offers list: the units on
 * hand the page showed, observed when it read them, so a sale since keeps it out.
 */
export async function confirmCount(form: FormData) {
  const read = confirmBody(textFields(form, ['onHand', 'shownAt']));
  await send(form, read, form.get('from') === 'list', true);
}
