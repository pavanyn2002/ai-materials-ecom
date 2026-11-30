'use server';
// A credit for goods that never arrived (docs/design/returns.md R2; plan TD-11), asked on the
// buyer's own order page. core-api checks whose order it is and what never arrived; the page comes
// back with what happened.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID, SHOP_ORDER_ID } from '../../../../lib/account/orders';
import {
  noticeOfReturnCode,
  ShortfallText,
  shortfallFrom,
  type ReturnsNotice,
} from '../../../../lib/account/returns';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

const back = (checkoutId: string, orderId: string, returns: ReturnsNotice): never =>
  redirect(`/account/orders/${checkoutId}?${new URLSearchParams({ returns })}#returns-${orderId}`);

export async function creditShortfall(form: FormData) {
  const checkoutId = String(form.get('checkoutId') ?? '');
  const orderId = String(form.get('orderId') ?? '');
  if (!CHECKOUT_ID.test(checkoutId) || !SHOP_ORDER_ID.test(orderId)) redirect('/account/orders');
  const customer = await requireCustomer(`/account/orders/${checkoutId}`);
  const api = coreApi(customer.token);
  const path = { params: { path: { id: checkoutId, orderId } } };
  const { data: view, error: readError } = await api.GET(
    '/v1/checkouts/{id}/orders/{orderId}/returns',
    path,
  );
  if (!view) return back(checkoutId, orderId, noticeOfReturnCode(errorCode(readError)));
  const lines = shortfallFrom(form, view);
  const description = ShortfallText.safeParse(form.get('description'));
  if (!lines || !description.success) return back(checkoutId, orderId, 'invalid');
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/shortfall', {
    ...path,
    body: { lines, description: description.data },
  });
  back(checkoutId, orderId, data ? 'credited' : noticeOfReturnCode(errorCode(error)));
}
