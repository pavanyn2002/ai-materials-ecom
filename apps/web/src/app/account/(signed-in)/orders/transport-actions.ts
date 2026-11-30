'use server';
// The buyer's ask to change how a placed order comes (docs/design/buyer-transport.md T14; TD-30):
// another of the seller's ways shown at checkout, which the supplier agrees to or declines, or the
// ask withdrawn. core-api checks the order is of the customer's own checkout; the page comes back
// with a notice or a code.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID, SHOP_ORDER_ID } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { askFrom } from '../../../../lib/account/transport';

const CHANGE_ID = /^tcr_[0-9A-HJKMNP-TV-Z]{26}$/;

async function context(form: FormData) {
  const id = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(id)) redirect('/account/orders');
  const page = `/account/orders/${id}`;
  const orderId = String(form.get('orderId') ?? '');
  const back = (params: Record<string, string>): never =>
    redirect(`${page}?${new URLSearchParams(params).toString()}#transport-${orderId}`);
  const customer = await requireCustomer(page);
  if (!SHOP_ORDER_ID.test(orderId)) redirect(page);
  return { api: coreApi(customer.token), path: { id, orderId }, back };
}

/** T14: ask the supplier for another of its ways. */
export async function askTransportChange(form: FormData) {
  const { api, path, back } = await context(form);
  const body = askFrom(form);
  if (!body) return back({ transport: 'invalid' });
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/transport/changes', {
    params: { path },
    body,
  });
  return data ? back({ transport: 'asked' }) : back({ error: errorCode(error) });
}

/** T14: withdraw an ask the supplier has not decided. */
export async function withdrawTransportChange(form: FormData) {
  const { api, path, back } = await context(form);
  const changeId = String(form.get('changeId') ?? '');
  if (!CHANGE_ID.test(changeId)) return back({ transport: 'invalid' });
  const { data, error } = await api.POST(
    '/v1/checkouts/{id}/orders/{orderId}/transport/changes/{changeId}/withdraw',
    { params: { path: { ...path, changeId } } },
  );
  return data ? back({ transport: 'withdrawn' }) : back({ error: errorCode(error) });
}
