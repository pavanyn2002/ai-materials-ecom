// Buyer-chosen transport over HTTP (docs/design/buyer-transport.md §4; TD-30). A seller keeps its
// own transport card (`org:orders:read` to read, `org:orders:manage` to save) and reads and decides
// the asks on its own orders, organisation-scoped: another seller's order looks absent. The buyer
// reads the way of an order of their own checkout and asks for a change or withdraws one.
import { type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import { actorOf, Id } from './dto';
import { FULFILMENT_CHANGES } from './fulfilment-settings';
import type { SellerOrders } from './seller-orders';
import type { Transport } from './transport';
import {
  BuyerOrderTransportDto,
  buyerTransportOut,
  cardIn,
  cardOut,
  SellerOrderTransportDto,
  sellerTransportOut,
  TransportAskBody,
  TransportCardBody,
  TransportCardDto,
  TransportDecideBody,
} from './transport-dto';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['marketplace'];

const OrgParams = z.object({ orgId: Id('org') });
const SellerParams = OrgParams.extend({ id: Id('mto') });
const SellerChangeParams = SellerParams.extend({ changeId: Id('tcr') });
const BuyerParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const BuyerChangeParams = BuyerParams.extend({ changeId: Id('tcr') });

export function registerTransportRoutes(
  app: ZodApp,
  deps: {
    transport: Transport;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
    settings: SettingsReader;
  },
): void {
  const { transport, sellerOrders, checkouts, settings } = deps;
  /** A person's changes an hour, counted with their fulfilment changes. */
  const rateLimit = {
    max: () => settings.at(FULFILMENT_CHANGES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `fulfilment:${principal.userId}` : request.ip;
    },
  };

  /** The order of the customer's own checkout; another's, or another checkout's, looks absent. */
  async function buyerOrder(customerId: string, params: { id: string; orderId: string }) {
    const checkout = await checkouts.ofCustomer(customerId, params.id);
    const order = (await checkouts.ordersOf(checkout.id)).find((o) => o.id === params.orderId);
    if (!order) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }

  // ---- The seller's card (T2) ----
  app.get(
    '/v1/orgs/:orgId/transport-card',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerTransportCard',
        tags,
        params: OrgParams,
        response: { 200: TransportCardDto },
      },
    },
    async (request) => {
      const { card, version } = await transport.card(request.params.orgId);
      return cardOut(card, version);
    },
  );

  app.put(
    '/v1/orgs/:orgId/transport-card',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'setSellerTransportCard',
        tags,
        params: OrgParams,
        /** T2: the ways offered and their rates, naming the version read. 409 `CARD_CHANGED`; 422 `CARD_INVALID`. */
        body: TransportCardBody,
        response: { 200: TransportCardDto },
      },
    },
    async (request) => {
      const { card, version } = await transport.setCard(
        request.params.orgId,
        cardIn(request.body),
        actorOf(request),
      );
      return cardOut(card, version);
    },
  );

  // ---- The seller's own orders (T13–T15) ----
  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/transport',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderTransport',
        tags,
        params: SellerParams,
        response: { 200: SellerOrderTransportDto },
      },
    },
    async (request) => {
      const order = await sellerOrders.ofSeller(request.params.orgId, request.params.id);
      return sellerTransportOut(await transport.ofOrder(order.id));
    },
  );

  for (const decision of ['agree', 'decline'] as const) {
    app.post(
      `/v1/orgs/:orgId/seller-orders/:id/transport/changes/:changeId/${decision}`,
      {
        config: { ...SELLER_MANAGE, rateLimit },
        schema: {
          operationId:
            decision === 'agree' ? 'agreeOrderTransportChange' : 'declineOrderTransportChange',
          tags,
          params: SellerChangeParams,
          /** T14. 409 `TRANSPORT_CHANGE_DECIDED`, `ORDER_INVALID_STATE`. */
          body: TransportDecideBody,
          response: { 200: SellerOrderTransportDto },
        },
      },
      async (request) => {
        const order = await sellerOrders.ofSeller(request.params.orgId, request.params.id);
        const view = await transport.decide(
          order,
          request.params.changeId,
          { agree: decision === 'agree', note: request.body.note?.trim() || null },
          actorOf(request),
        );
        return sellerTransportOut(view);
      },
    );
  }

  // ---- The buyer (T14, T15) ----
  app.get(
    '/v1/checkouts/:id/orders/:orderId/transport',
    {
      config: USER,
      schema: {
        operationId: 'myOrderTransport',
        tags,
        params: BuyerParams,
        response: { 200: BuyerOrderTransportDto },
      },
    },
    async (request) => {
      const order = await buyerOrder(actorOf(request).id, request.params);
      return buyerTransportOut(await transport.ofOrder(order.id));
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/transport/changes',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'askOrderTransportChange',
        tags,
        params: BuyerParams,
        /**
         * T14: another of the seller's ways shown at placement. 409 `TRANSPORT_CHANGE_NOT_ALLOWED`,
         * `TRANSPORT_CHANGE_OPEN`, `TRANSPORT_CHANGE_LIMIT`, `TRANSPORT_VERSION_CHANGED`,
         * `ORDER_INVALID_STATE`; 422 `TRANSPORT_INVALID`.
         */
        body: TransportAskBody,
        response: { 200: BuyerOrderTransportDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      const view = await transport.ask(
        order,
        {
          mode: request.body.mode,
          vehicleClass: request.body.vehicleClass ?? null,
          version: request.body.version,
        },
        actor,
      );
      return buyerTransportOut(view);
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/transport/changes/:changeId/withdraw',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'withdrawOrderTransportChange',
        tags,
        params: BuyerChangeParams,
        /** T14. 409 `TRANSPORT_CHANGE_DECIDED`. */
        response: { 200: BuyerOrderTransportDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      return buyerTransportOut(await transport.withdraw(order, request.params.changeId, actor));
    },
  );
}
