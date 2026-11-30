// Seller Hub's fulfilment reads, as the signed-in seller (supplier-fulfilment.md §4). Server only;
// each is one API call, cached per request.
import 'server-only';
import { cache } from 'react';
import { CoreApiUnavailable } from './api';
import type { OrderFulfilment, WorkQueue } from './fulfilment';
import { coreApi, type Seller } from './session';

const queueFor = cache(async (token: string, orgId: string): Promise<WorkQueue> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/seller-orders/queue', {
    params: { path: { orgId } },
  });
  if (res.data) return res.data;
  throw new CoreApiUnavailable('work queue', res.response.status);
});
/** The seller's open orders with the work each needs now. */
export const workQueue = (seller: Seller) => queueFor(seller.token, seller.org.id);

const fulfilmentFor = cache(
  async (token: string, orgId: string, id: string): Promise<OrderFulfilment | null> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/seller-orders/{id}/fulfilment', {
      params: { path: { orgId, id } },
    });
    // The order page still shows without it: the panel is left out.
    return res.data ?? null;
  },
);
/** One order's fulfilment: the site, how the goods are handled, its progress and troubles. */
export const orderFulfilment = (seller: Seller, id: string) =>
  fulfilmentFor(seller.token, seller.org.id, id);
