'use server';
// The buyer's store pickup and handovers (docs/design/handover.md P1, P2, P6, H6; plan TD-19):
// book or move the slot and name who collects, cancel the booking, or say a recorded handover is
// wrong. core-api checks the order is of the customer's own checkout; the page comes back with a
// code.
import { redirect } from 'next/navigation';
import {
  bookingFrom,
  disputeFrom,
  HANDOVER_ID,
  handoverErrorNotice,
  type HandoverNotice,
} from '../../../../lib/account/handover';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID, SHOP_ORDER_ID } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

async function context(form: FormData) {
  const id = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(id)) redirect('/account/orders');
  const page = `/account/orders/${id}`;
  const orderId = String(form.get('orderId') ?? '');
  const back = (handover: HandoverNotice): never =>
    redirect(`${page}?${new URLSearchParams({ handover }).toString()}#handover-${orderId}`);
  const customer = await requireCustomer(page);
  if (!SHOP_ORDER_ID.test(orderId)) redirect(page);
  return { api: coreApi(customer.token), path: { id, orderId }, back };
}

/** P1, P2, P6: book or move the pickup and name who collects. */
export async function bookPickup(form: FormData) {
  const { api, path, back } = await context(form);
  const body = bookingFrom(form);
  if (!body) return back('invalid');
  const { data, error } = await api.PUT('/v1/checkouts/{id}/orders/{orderId}/pickup-booking', {
    params: { path },
    body,
  });
  return data ? back('booked') : back(handoverErrorNotice(errorCode(error)));
}

/** P6: the goods wait at the store. */
export async function cancelPickup(form: FormData) {
  const { api, path, back } = await context(form);
  const { data, error } = await api.DELETE('/v1/checkouts/{id}/orders/{orderId}/pickup-booking', {
    params: { path },
  });
  return data ? back('unbooked') : back(handoverErrorNotice(errorCode(error)));
}

/** H6: something is wrong with a recorded handover; our team owns it. */
export async function disputeHandover(form: FormData) {
  const { api, path, back } = await context(form);
  const handoverId = String(form.get('handoverId') ?? '');
  const reason = disputeFrom(form.get('reason'));
  if (!HANDOVER_ID.test(handoverId) || !reason) return back('invalid');
  const { data, error } = await api.POST(
    '/v1/checkouts/{id}/orders/{orderId}/handovers/{handoverId}/dispute',
    { params: { path: { ...path, handoverId } }, body: { reason } },
  );
  return data ? back('disputed') : back(handoverErrorNotice(errorCode(error)));
}
