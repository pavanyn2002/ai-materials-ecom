'use server';
// The buyer asks a new delivery code (docs/design/own-delivery.md D3, FG-14): when the driver's
// entries locked the code, or it went astray. core-api checks the order is of the customer's own
// checkout; the page comes back with a notice.
import { redirect } from 'next/navigation';
import { DELIVERY_TARGET_ID, renewNotice } from '../../../../lib/account/delivery-codes';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID, SHOP_ORDER_ID } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

export async function renewDeliveryCode(form: FormData) {
  const id = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(id)) redirect('/account/orders');
  const page = `/account/orders/${id}`;
  const orderId = String(form.get('orderId') ?? '');
  const targetId = String(form.get('targetId') ?? '');
  const back = (deliveryCode: string): never =>
    redirect(`${page}?${new URLSearchParams({ deliveryCode }).toString()}#delivery-${orderId}`);
  const customer = await requireCustomer(page);
  if (!SHOP_ORDER_ID.test(orderId) || !DELIVERY_TARGET_ID.test(targetId)) redirect(page);
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/checkouts/{id}/orders/{orderId}/delivery-codes/{targetId}/renew',
    { params: { path: { id, orderId, targetId } } },
  );
  return data ? back('renewed') : back(renewNotice(errorCode(error)));
}
