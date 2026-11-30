'use server';
// The seller acknowledges the terms of a buyer's purchase order (docs/design/purchasing.md P17;
// plan TD-06): the revision the page showed, by an owner. Accepting the order for fulfilment
// is its own step (order-actions.ts) and acknowledges the revision in force with it. core-api
// decides again and answers a later revision with `PURCHASE_ORDER_CHANGED`.
import { redirect } from 'next/navigation';
import { errorCode } from '../../lib/messages';
import { withQuery } from '../../lib/paths';
import { acknowledgmentFrom } from '../../lib/purchase-order';
import { coreApi, requireOwner } from '../../lib/session';

export async function acknowledgePurchaseOrder(form: FormData) {
  const read = acknowledgmentFrom({
    orderId: form.get('orderId'),
    revision: form.get('revision'),
  });
  if (!read.ok) redirect('/orders');
  const { orderId, revision } = read.value;
  const page = `/seller-orders/${orderId}`;
  const seller = await requireOwner(page);
  const { data, error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/purchase-order/acknowledge',
    { params: { path: { orgId: seller.org.id, id: orderId } }, body: { revision } },
  );
  redirect(
    withQuery(page, data ? { notice: 'purchase_order_acknowledged' } : { error: errorCode(error) }),
  );
}
