'use server';
// The buyer's decision on an extra charge a seller asked for after the order was placed
// (docs/design/supplier-fulfilment.md F6): approve or decline. Nothing is owed until approved.
// core-api checks the order is of the customer's own checkout; the page comes back with a code.
import { redirect } from 'next/navigation';
import { EXTRA_ID, type FulfilmentNotice } from '../../../../lib/account/fulfilment';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID, SHOP_ORDER_ID } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

async function decide(form: FormData, decision: 'approve' | 'decline') {
  const id = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(id)) redirect('/account/orders');
  const page = `/account/orders/${id}`;
  const orderId = String(form.get('orderId') ?? '');
  const extraId = String(form.get('extraId') ?? '');
  const back = (fulfilment: FulfilmentNotice): never =>
    redirect(`${page}?${new URLSearchParams({ fulfilment }).toString()}#updates-${orderId}`);
  const customer = await requireCustomer(page);
  if (!SHOP_ORDER_ID.test(orderId) || !EXTRA_ID.test(extraId)) redirect(page);
  const path = { params: { path: { id, orderId, extraId } }, body: {} };
  const api = coreApi(customer.token);
  const { data, error } =
    decision === 'approve'
      ? await api.POST('/v1/checkouts/{id}/orders/{orderId}/extras/{extraId}/approve', path)
      : await api.POST('/v1/checkouts/{id}/orders/{orderId}/extras/{extraId}/decline', path);
  if (data) return back(decision === 'approve' ? 'approved' : 'declined');
  return back(errorCode(error) === 'EXTRA_DECIDED' ? 'decided' : 'failed');
}

export async function approveExtra(form: FormData) {
  await decide(form, 'approve');
}

export async function declineExtra(form: FormData) {
  await decide(form, 'decline');
}
