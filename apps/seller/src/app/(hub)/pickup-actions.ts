'use server';
// The carrier's pickup at the seller's door (docs/design/pickup-otp.md): any member enters the
// driver's code, or asks the carrier for a new one for the driver (Q2). Each calls core-api as the
// seller and comes back to the order with a code. A store pickup's buyer brings their own code to
// the counter (trade-extras.md E4), entered the same way.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { counterErrorCode, pickupCodeFrom } from '../../lib/pickup-code';
import { collectorFrom, pickupFailedFrom } from '../../lib/handover';
import { coreApi, requireSeller } from '../../lib/session';

const SHIPMENT_ID = /^shp_[0-9A-HJKMNP-TV-Z]{26}$/;

async function context(form: FormData) {
  const orderId = String(form.get('orderId') ?? '');
  const shipmentId = String(form.get('shipmentId') ?? '');
  if (!SELLER_ORDER_ID.test(orderId)) redirect('/orders');
  const page = `/seller-orders/${orderId}`;
  if (!SHIPMENT_ID.test(shipmentId)) redirect(withQuery(page, { error: 'form' }));
  const seller = await requireSeller(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page, params));
  const path = { params: { path: { orgId: seller.org.id, id: shipmentId } } };
  return { api: coreApi(seller.token), path, back };
}

/** P1: the driver's code; right, the goods are handed over. */
export async function confirmPickup(form: FormData) {
  const { api, path, back } = await context(form);
  const read = pickupCodeFrom(form.get('code'));
  if (!read.ok) return back({ error: read.error });
  const res = await api.POST('/v1/orgs/{orgId}/shipments/{id}/pickup', {
    ...path,
    body: { code: read.value },
  });
  return res.data ? back({ notice: 'pickup_confirmed' }) : back({ error: errorCode(res.error) });
}

/** trade-extras.md E4: the buyer's code at the counter; right, the order is delivered. */
export async function confirmCounterPickup(form: FormData) {
  const orderId = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(orderId)) redirect('/orders');
  const page = `/seller-orders/${orderId}`;
  const seller = await requireSeller(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page, params));
  const read = pickupCodeFrom(form.get('code'));
  if (!read.ok) return back({ error: counterErrorCode(read.error) });
  // handover.md P3, P4 (TD-19): who collects and the last four of the document they show.
  const collector = collectorFrom(
    form.get('collectorName'),
    form.get('idKind'),
    form.get('idLast4'),
  );
  if (!collector.ok) return back({ error: collector.error });
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/seller-orders/{id}/picked-up', {
    params: { path: { orgId: seller.org.id, id: orderId } },
    body: { code: read.value, ...(collector.value ? { collector: collector.value } : {}) },
  });
  return res.data
    ? back({ notice: 'counter_picked_up' })
    : back({ error: counterErrorCode(errorCode(res.error)) });
}

/** P4: the carrier sends the driver a new code. */
export async function renewPickupCode(form: FormData) {
  const { api, path, back } = await context(form);
  const res = await api.POST('/v1/orgs/{orgId}/shipments/{id}/pickup-code', path);
  return res.data ? back({ notice: 'pickup_code_sent' }) : back({ error: errorCode(res.error) });
}

/** handover.md P5 (TD-19): a store pickup that did not happen goes to our team. */
export async function reportPickupFailed(form: FormData) {
  const orderId = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(orderId)) redirect('/orders');
  const page = `/seller-orders/${orderId}`;
  const seller = await requireSeller(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page, params));
  const read = pickupFailedFrom(form.get('outcome'), form.get('note'));
  if (!read.ok) return back({ error: read.error });
  const res = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/pickup-failed',
    { params: { path: { orgId: seller.org.id, id: orderId } }, body: read.value },
  );
  return res.data
    ? back({ notice: 'pickup_failed_reported' })
    : back({ error: errorCode(res.error) });
}
