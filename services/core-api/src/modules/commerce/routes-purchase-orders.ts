// A business's purchase orders over HTTP (docs/design/purchasing.md §9.3; plan TD-06). Its
// members read them (`org:purchases:read`); those who place its purchases amend and cancel them
// (`org:purchases:place`). The supplier reads the purchase order of its own seller order and
// acknowledges a revision's terms through Seller Hub's order permissions. Organisation-scoped:
// the session's active organisation only, so another business's or another seller's purchase
// order is never reached, by id or otherwise. A personal order has none.
import { IsoDate, type FastifyRequest, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id, Reason } from './dto';
import type { Orders } from './orders';
import type { CommercePorts } from './ports';
import {
  PurchaseOrderDetailDto,
  purchaseOrderDetailOut,
  PurchaseOrderDto,
  purchaseOrderOut,
} from './purchase-order-dto';
import { MAX_PO_TERMS_NOTE, type PoRevisionBody } from './purchase-order-rules';
import type { PurchaseOrderDetail, PurchaseOrders } from './purchase-orders';
import type { PurchaseOrder } from './schema-purchase-orders';
import type { SellerOrders } from './seller-orders';
import { PURCHASE_ORDER_CHANGES } from './settings';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const PLACE = {
  auth: { permission: 'org:purchases:place', kinds: ['user'], orgScoped: true },
} as const;
/** Seller Hub's order permissions (routes-seller-orders.ts). */
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['purchase-orders'];

const OrgParams = z.object({ orgId: Id('org') });
const PoParams = OrgParams.extend({ purchaseOrderId: Id('cpo') });
const SellerOrderParams = OrgParams.extend({ id: Id('mto') });
const RevisionQuery = z.object({
  /** The revision whose terms to show; the one in force when left out. */
  revision: z.coerce.number().int().min(1).optional(),
});

export function registerPurchaseOrderRoutes(
  app: ZodApp,
  deps: {
    purchaseOrders: PurchaseOrders;
    orders: Pick<Orders, 'ofKind'>;
    sellerOrders: Pick<SellerOrders, 'ofSeller' | 'cancel'>;
    ports: Pick<CommercePorts, 'orgAddresses'>;
    settings: SettingsReader;
  },
): void {
  const { purchaseOrders, orders, sellerOrders, ports, settings } = deps;
  /** A person's amendments, cancellations and acknowledgments an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(PURCHASE_ORDER_CHANGES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `purchase-orders:${principal.userId}` : request.ip;
    },
  };

  /** The business's own site's address on one line; none for a member's own address. */
  async function siteAddress(row: PurchaseOrder, body: PoRevisionBody): Promise<string | null> {
    if (body.site.procurementContextId === null) return null;
    const [address] = (await ports.orgAddresses?.(row.buyerOrgId, [body.site.addressId])) ?? [];
    if (!address) return null;
    return [address.line1, address.line2, address.landmark, address.city, address.pincode]
      .filter(Boolean)
      .join(', ');
  }

  /** One purchase order as its reader sees it: the buyer with its own site's address. */
  async function detailOut(
    detail: PurchaseOrderDetail,
    as: 'buyer' | 'supplier',
    revision?: number,
  ): Promise<z.infer<typeof PurchaseOrderDetailDto>> {
    const { order: row, revisions } = detail;
    const fulfilment = await orders.ofKind(row.orderId, 'marketplace');
    const asked = revisions.find((x) => x.revision === (revision ?? row.revision));
    return purchaseOrderDetailOut(detail, fulfilment, as, {
      revision,
      siteAddress: as === 'buyer' && asked ? await siteAddress(row, asked.body) : null,
    });
  }

  const buyerDetail = async (orgId: string, id: string, revision?: number) =>
    detailOut(
      await purchaseOrders.detailOf(await purchaseOrders.get(orgId, id)),
      'buyer',
      revision,
    );

  app.get(
    '/v1/orgs/:orgId/purchase-orders',
    {
      config: READ,
      schema: {
        operationId: 'purchaseOrders',
        tags,
        params: OrgParams,
        querystring: z.object({
          /** Only the purchase orders of this checkout: one per supplier and origin. */
          checkoutId: Id('chk').optional(),
        }),
        response: { 200: z.object({ purchaseOrders: z.array(PurchaseOrderDto) }) },
      },
    },
    async (request) => ({
      purchaseOrders: (await purchaseOrders.list(request.params.orgId, request.query)).map((x) =>
        purchaseOrderOut(x.order, x.body, x.fulfilment),
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/purchase-orders/:purchaseOrderId',
    {
      config: READ,
      schema: {
        operationId: 'purchaseOrder',
        tags,
        params: PoParams,
        querystring: RevisionQuery,
        response: { 200: PurchaseOrderDetailDto },
      },
    },
    async (request) =>
      buyerDetail(request.params.orgId, request.params.purchaseOrderId, request.query.revision),
  );

  app.post(
    '/v1/orgs/:orgId/purchase-orders/:purchaseOrderId/amend',
    {
      config: { ...PLACE, rateLimit },
      schema: {
        operationId: 'amendPurchaseOrder',
        tags,
        params: PoParams,
        /**
         * P19: the next revision, on the revision seen: the date wanted and the buyer's terms and
         * instructions, while nothing is dispatched. Quantities and prices are not amended here.
         * 409 `PURCHASE_ORDER_CHANGED`, `PURCHASE_ORDER_NOT_OPEN`, `PURCHASE_ORDER_DISPATCHED`,
         * `PURCHASE_ORDER_REVISIONS_FULL`; 422 `DATE_INVALID`, `PURCHASE_ORDER_UNCHANGED`.
         */
        body: z.strictObject({
          revision: z.number().int().min(1),
          wantedBy: IsoDate.nullable().optional(),
          termsNote: z.string().trim().max(MAX_PO_TERMS_NOTE).nullable().optional(),
        }),
        response: { 200: PurchaseOrderDetailDto },
      },
    },
    async (request) => {
      const { orgId, purchaseOrderId } = request.params;
      await purchaseOrders.amend(orgId, purchaseOrderId, request.body, actorOf(request));
      return buyerDetail(orgId, purchaseOrderId);
    },
  );

  app.post(
    '/v1/orgs/:orgId/purchase-orders/:purchaseOrderId/cancel',
    {
      config: { ...PLACE, rateLimit },
      schema: {
        operationId: 'cancelPurchaseOrder',
        tags,
        params: PoParams,
        /**
         * P19: every quantity of it is cancelled while none is dispatched, by the order's own
         * cancellation: its stock back, what its hold holds refunded to source, the seller's
         * credit note if it was invoiced. One already cancelled is returned as it is. 409
         * `PURCHASE_ORDER_CHANGED`, `ORDER_NOT_CANCELLABLE`, `ORDER_DISPATCHED`.
         */
        body: z.strictObject({ revision: z.number().int().min(1), reason: Reason }),
        response: { 200: PurchaseOrderDetailDto },
      },
    },
    async (request) => {
      const { orgId, purchaseOrderId } = request.params;
      const { revision, reason } = request.body;
      const target = await purchaseOrders.forCancel(orgId, purchaseOrderId, revision);
      if (!target.done) {
        const order = await orders.ofKind(target.orderId, 'marketplace');
        await sellerOrders.cancel(order, 'customer', reason, actorOf(request));
      }
      return buyerDetail(orgId, purchaseOrderId);
    },
  );

  // The supplier (Seller Hub): the purchase order of its own seller order.
  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/purchase-order',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerPurchaseOrder',
        tags,
        params: SellerOrderParams,
        querystring: RevisionQuery,
        /** Null for an order bought by a person, or before purchase orders: it has none. */
        response: { 200: z.object({ purchaseOrder: PurchaseOrderDetailDto.nullable() }) },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      // Another seller's order is not found, before anything is said of a purchase order.
      await sellerOrders.ofSeller(orgId, id);
      const row = await purchaseOrders.ofSellerOrder(orgId, id);
      if (!row) return { purchaseOrder: null };
      return {
        purchaseOrder: await detailOut(
          await purchaseOrders.detailOf(row),
          'supplier',
          request.query.revision,
        ),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/purchase-order/acknowledge',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'acknowledgeSellerPurchaseOrder',
        tags,
        params: SellerOrderParams,
        /**
         * P17: the supplier acknowledges the terms of the revision it read; accepting the order
         * for fulfilment is a separate step. A repeat returns it. 404 for an order with no
         * purchase order; 409 `PURCHASE_ORDER_CHANGED` when a later revision is in force.
         */
        body: z.strictObject({ revision: z.number().int().min(1) }),
        response: { 200: z.object({ purchaseOrder: PurchaseOrderDetailDto }) },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      await sellerOrders.ofSeller(orgId, id);
      const row = await purchaseOrders.acknowledge(
        orgId,
        id,
        request.body.revision,
        actorOf(request),
      );
      return {
        purchaseOrder: await detailOut(await purchaseOrders.detailOf(row), 'supplier'),
      };
    },
  );
}
