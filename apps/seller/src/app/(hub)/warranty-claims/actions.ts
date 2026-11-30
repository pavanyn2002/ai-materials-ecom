'use server';
// The seller's answers to a warranty claim (warranties.md §3, §4, W6): accept (a warranty return
// opens: a pickup and a replacement from the same listing, never a refund) or decline with a
// reason; then, once accepted, the order's own return steps for that return (the goods back with
// the seller, the replacement delivered, or its own unit when stock ran out, Q4). Owners act (Q4);
// each step calls core-api as the seller and comes back to the claim's page with a code.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { deliveryFrom, reasonFrom, SELLER_ORDER_ID } from '../../../lib/orders';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';
import { CLAIM_ID, quantityFrom } from '../../../lib/warranty-claims';

type Back = (params: { notice?: NoticeCode; error?: string }) => never;

/** The claim's page and the owner acting on it, from the form's hidden id. */
async function context(form: FormData) {
  const id = String(form.get('claimId') ?? '');
  if (!CLAIM_ID.test(id)) redirect('/warranty-claims');
  const page = `/warranty-claims/${id}`;
  const seller = await requireOwner(page);
  const back: Back = (params) => redirect(withQuery(page, params));
  const path = { params: { path: { orgId: seller.org.id, id } } };
  return { seller, api: coreApi(seller.token), path, back };
}

const answer = (res: { data?: unknown; error?: unknown }, back: Back, notice: NoticeCode): never =>
  res.data ? back({ notice }) : back({ error: errorCode(res.error) });

export async function acceptClaim(form: FormData) {
  const { api, path, back } = await context(form);
  const delivered = Number(form.get('delivered'));
  const read = quantityFrom(
    form.get('quantity'),
    Number.isInteger(delivered) && delivered > 0 ? delivered : null,
  );
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/warranty-claims/{id}/accept', {
      ...path,
      body: read.value === undefined ? {} : { quantity: read.value },
    }),
    back,
    'claim_accepted',
  );
}

export async function declineClaim(form: FormData) {
  const { api, path, back } = await context(form);
  const reason = reasonFrom(form.get('reason'));
  if (!reason.ok) return back({ error: reason.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/warranty-claims/{id}/decline', {
      ...path,
      body: { reason: reason.value },
    }),
    back,
    'claim_declined',
  );
}

/** The claim's order, for the order's own return steps; core-api checks it is the seller's. */
async function orderContext(form: FormData) {
  const ctx = await context(form);
  const orderId = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(orderId)) return ctx.back({ error: 'form' });
  return { ...ctx, order: { params: { path: { orgId: ctx.seller.org.id, id: orderId } } } };
}

/** The seller collected the goods itself (its own delivery or its counter). */
export async function claimReturnReceived(form: FormData) {
  const { api, order, back } = await orderContext(form);
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', order),
    back,
    'warranty_received',
  );
}

/** The replacement delivered with proof: from stock, or the seller's own unit (Q4). */
export async function claimReturnReplaced(form: FormData) {
  const { api, order, back } = await orderContext(form);
  const read = deliveryFrom(form.getAll('photoIds'), form.get('receivedBy'));
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/return/replaced', {
      ...order,
      body: read.value,
    }),
    back,
    'warranty_replaced',
  );
}
