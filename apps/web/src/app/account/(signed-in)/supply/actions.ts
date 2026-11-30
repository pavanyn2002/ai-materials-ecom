'use server';
// Ordering upstream (supply-chain.md S9): the cart is bought for the dealer's business and the
// distributor's offer goes in at the quantity asked. The cart and the checkout price it again on
// the server and refuse it when the brand's authorisation no longer holds (S5).
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { SUPPLY_PATH, upstreamLineFrom } from '../../../../lib/account/supply';

export async function orderUpstream(form: FormData) {
  const customer = await requireCustomer(SUPPLY_PATH);
  const line = upstreamLineFrom(form);
  if (!line) redirect(`${SUPPLY_PATH}?error=form`);
  const api = coreApi(customer.token);
  const buyer = await api.PUT('/v1/cart/buyer', { body: { orgId: line!.orgId } });
  if (buyer.error) redirect(`/cart?cart=${encodeURIComponent(errorCode(buyer.error))}`);
  const set = await api.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: line!.variantId } },
    body: { quantity: line!.quantity, offerId: line!.offerId },
  });
  if (set.error) redirect(`/cart?cart=${encodeURIComponent(errorCode(set.error))}`);
  redirect('/cart?cart=upstream_added');
}
