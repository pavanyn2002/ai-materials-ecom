// A supplier's own delivery over HTTP (docs/design/own-delivery.md §4, FG-14). The buyer reads the
// codes of their own order's deliveries still on the road and asks a new one; the seller reads
// each code's state (never the code) and prints a part's delivery challan, organisation-scoped
// (another seller's order looks absent). The codes are entered on the existing deliver steps.
import { type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import { actorOf, Id } from './dto';
import {
  BuyerDeliveryCodesDto,
  ChallanDto,
  DeliveryCodeStateDto,
  SellerDeliveryCodesDto,
} from './own-delivery-dto';
import type { OwnDeliveries } from './own-deliveries';
import type { SellerOrders } from './seller-orders';
import { HANDOVER_WRITES } from './vehicle-settings';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['marketplace'];

const SellerParams = z.object({ orgId: Id('org'), id: Id('mto') });
const ChallanParams = SellerParams.extend({ dispatchId: Id('odp') });
const BuyerParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const RenewParams = BuyerParams.extend({
  /** The whole order's id, or the part's. */
  targetId: z.string().regex(/^(mto|odp)_[0-9A-HJKMNP-TV-Z]{26}$/),
});

const iso = (at: Date | null) => (at ? at.toISOString() : null);

export function registerOwnDeliveryRoutes(
  app: ZodApp,
  deps: {
    ownDeliveries: OwnDeliveries;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
    settings: SettingsReader;
  },
): void {
  const { ownDeliveries, sellerOrders, checkouts, settings } = deps;
  /** A person's code renewals and challan prints an hour, with the handover changes' limit. */
  const rateLimit = {
    max: () => settings.at(HANDOVER_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `own-delivery:${principal.userId}` : `own-delivery:${request.ip}`;
    },
  };

  async function buyerOrder(customerId: string, params: { id: string; orderId: string }) {
    const checkout = await checkouts.ofCustomer(customerId, params.id);
    const order = (await checkouts.ordersOf(checkout.id)).find((o) => o.id === params.orderId);
    if (!order) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }

  app.get(
    '/v1/checkouts/:id/orders/:orderId/delivery-codes',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderDeliveryCodes',
        tags,
        params: BuyerParams,
        /** D1, D5: the checkout's customer only; another's order is 404. 503 when unavailable. */
        response: { 200: BuyerDeliveryCodesDto },
      },
    },
    async (request) => {
      const view = await ownDeliveries.forBuyer(
        await buyerOrder(actorOf(request).id, request.params),
      );
      return {
        policy: view.policy,
        codes: view.codes.map((c) => ({ ...c, confirmedAt: iso(c.confirmedAt) })),
      };
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/delivery-codes/:targetId/renew',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'renewMyCheckoutOrderDeliveryCode',
        tags,
        params: RenewParams,
        /** D3: 404 another delivery; 409 `DELIVERY_CODE_LIMIT`, `PLATFORM_DELIVERY`. */
        response: { 200: DeliveryCodeStateDto },
      },
    },
    async (request) => {
      const order = await buyerOrder(actorOf(request).id, request.params);
      const view = await ownDeliveries.renew(order, request.params.targetId, actorOf(request));
      return { ...view, confirmedAt: iso(view.confirmedAt) };
    },
  );

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/delivery-codes',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderDeliveryCodes',
        tags,
        params: SellerParams,
        response: { 200: SellerDeliveryCodesDto },
      },
    },
    async (request) => {
      const view = await ownDeliveries.forSeller(
        await sellerOrders.ofSeller(request.params.orgId, request.params.id),
      );
      return {
        policy: view.policy,
        codes: view.codes.map((c) => ({ ...c, confirmedAt: iso(c.confirmedAt) })),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/parts/:dispatchId/challan',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'sellerOrderPartChallan',
        tags,
        params: ChallanParams,
        /**
         * C1–C4: issued on the first call with the seller's next number, the same after. 404
         * another order's part or a closure; 409 `PLATFORM_DELIVERY`, `CHALLAN_NUMBER_INVALID`.
         */
        response: { 200: ChallanDto },
      },
    },
    async (request) => {
      const order = await sellerOrders.ofSeller(request.params.orgId, request.params.id);
      const challan = await ownDeliveries.challan(
        order,
        request.params.dispatchId,
        actorOf(request),
      );
      return { ...challan, issuedAt: challan.issuedAt.toISOString() };
    },
  );
}
