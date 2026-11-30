// Materials order routes for customers and sellers (docs/design/materials-orders.md §5). The
// seller routes are what Seller Hub (R1-30) builds on; Ops can take each seller step (routes-admin).
import { IdempotencyHeaders, idempotencyKeyOf, IsoDate, type ZodApp } from '@platform/http';
import { idempotent, storedResult } from '@platform/db-kit';
import type { Db } from '@platform/outbox';
import type { Clock } from '@platform/kernel';
import { z } from 'zod';
import {
  actorOf,
  CheckoutDto,
  CustomerOrderDto,
  Id,
  OrderLineDto,
  orderViews,
  Reason,
  SellerOrderDto,
  Status,
} from './dto';
import type { Orders } from './orders';
import type { Work } from './work';
import type { CommercePorts, OrderInvoices } from './ports';
import type { PriceList } from './price-list';
import { LINE_QUANTITY_CEILING, PRICE_UNITS } from './rules';
import { ORDER_LINES, PROOF_PHOTOS } from './settings';
import type { MaterialsOrder } from './schema';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['materials-orders'];

const ProjectParams = z.object({ projectId: Id('prj') });
export const OrderParams = z.object({ id: Id('mto') });
const OrgParams = z.object({ orgId: Id('org') });
const OrgOrderParams = OrderParams.extend({ orgId: Id('org') });

const OrderBody = z.object({
  sellerOrgId: Id('org'),
  lines: z
    .array(
      z.object({ itemId: Id('mli'), quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING) }),
    )
    .min(1)
    .max(ORDER_LINES.type.max),
});
const PlaceBody = OrderBody.extend({
  wantedBy: IsoDate.optional(),
  /** Floor, lift, gate or contact for the delivery: shown to the seller once paid. */
  siteNote: z.string().trim().max(500).optional(),
});

const PreviewDto = z.object({
  sellerOrgId: z.string(),
  lines: z.array(OrderLineDto),
  money: z.object({
    taxablePaise: z.string(),
    gstPaise: z.string(),
    amountPaise: z.string(),
    interstate: z.boolean(),
  }),
  ewayBillRequired: z.boolean(),
});

export const PriceItemDto = z.object({
  id: z.string(),
  sellerOrgId: z.string(),
  variantId: z.string(),
  city: z.string(),
  pricePaise: z.string(),
  unit: z.enum(PRICE_UNITS),
  minQuantity: z.number().int(),
  status: z.enum(['active', 'withdrawn']),
  updatedAt: z.iso.datetime(),
});

export const priceItemOut = (p: Awaited<ReturnType<PriceList['list']>>[number]) => ({
  id: p.id,
  sellerOrgId: p.sellerOrgId,
  variantId: p.variantId,
  city: p.city,
  pricePaise: String(p.pricePaise),
  unit: p.unit,
  minQuantity: p.minQuantity,
  status: p.status,
  updatedAt: p.updatedAt.toISOString(),
});

export const DispatchBody = z.object({
  /**
   * Twelve digits, from the GST portal. Above ₹50,000 without it, one is generated with the
   * vehicle number (gst-services.md G2).
   */
  ewayBillNumber: z
    .string()
    .regex(/^\d{12}$/, 'twelve digits')
    .optional(),
  vehicleNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 -]{4,15}$/, 'a vehicle number')
    .optional(),
});

export const DeliverBody = z.object({
  proofPhotoIds: z.array(Id('med')).min(1).max(PROOF_PHOTOS.type.max),
  /** Who took delivery at the site. */
  receivedBy: z.string().trim().min(2).max(100),
});

export const ClaimLines = z
  .array(
    z.object({
      lineNo: z.number().int().min(1),
      quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
    }),
  )
  .min(1)
  .max(ORDER_LINES.type.max);

export const ClaimBody = z.object({
  description: z.string().trim().min(10).max(2000),
  /** The customer's own `site_photo` uploads of the damage. */
  photoIds: z.array(Id('med')).min(1).max(PROOF_PHOTOS.type.max),
  lines: ClaimLines,
});

export const DecisionNote = z.string().trim().min(3).max(1000);

export const ResolveBody = z.object({
  /**
   * `refund` accepts at once. `reject` asks for a rejection that a second Ops member approves
   * (R1-52 SVC-8); until then the claim stays open and the money held.
   */
  outcome: z.enum(['reject', 'refund']),
  /** For `refund`: the lines and quantities accepted; all that was claimed when left out. */
  lines: ClaimLines.optional(),
  /** For `reject`, the reason the customer is given once the rejection is approved. */
  note: DecisionNote,
});

export interface OrderRouteDeps {
  db: Db;
  clock: Clock;
  orders: Orders;
  work: Work;
  priceList: PriceList;
  ports: CommercePorts;
  invoices: OrderInvoices;
  /** Whether an order travels with an e-way bill now (Pricing's setting). */
  ewayRequired: (
    order: Pick<MaterialsOrder, 'amountPaise' | 'sellerStateCode' | 'siteStateCode'>,
  ) => boolean;
}

export function registerOrderRoutes(app: ZodApp, deps: OrderRouteDeps): void {
  const { db, clock, orders, priceList } = deps;
  const views = orderViews({
    ...deps,
    claimOf: (id) => orders.store.claimOf(id),
    // The seller's expected release; a price that cannot be worked out now shows none.
    releaseOf: (order) => deps.work.breakdownFor(order).catch(() => undefined),
    releasedOf: (order) => deps.work.releasedWith(order),
  });

  // Customers.
  app.post(
    '/v1/projects/:projectId/materials-orders/preview',
    {
      config: USER,
      schema: {
        operationId: 'previewMaterialsOrder',
        tags,
        params: ProjectParams,
        body: OrderBody,
        response: { 200: PreviewDto },
      },
    },
    async (request) => {
      const { priced, interstate, seller, siteStateCode } = await orders.price(
        actorOf(request).id,
        request.params.projectId,
        request.body,
      );
      return {
        sellerOrgId: request.body.sellerOrgId,
        lines: priced.lines,
        money: {
          taxablePaise: String(priced.taxablePaise),
          gstPaise: String(priced.gstPaise),
          amountPaise: String(priced.amountPaise),
          interstate,
        },
        ewayBillRequired: deps.ewayRequired({
          amountPaise: priced.amountPaise,
          sellerStateCode: seller.gstStateCode,
          siteStateCode,
        }),
      };
    },
  );

  app.post(
    '/v1/projects/:projectId/materials-orders',
    {
      config: USER,
      schema: {
        operationId: 'placeMaterialsOrder',
        tags,
        params: ProjectParams,
        headers: IdempotencyHeaders,
        body: PlaceBody,
        response: { 201: CheckoutDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const scope = `placeMaterialsOrder:${actor.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof CheckoutDto>>(db, {
        scope,
        key,
        request: { ...request.body, projectId: request.params.projectId },
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const prepared = await orders.prepare(actor.id, request.params.projectId, request.body);
      const result = await idempotent(
        db,
        { scope, key, request: { ...request.body, projectId: request.params.projectId }, clock },
        async (tx) => {
          const order = await orders.commit(tx, prepared, actor);
          return {
            status: 201,
            body: {
              order: await views.customerOut(order, false),
              intentId: prepared.intent.intentId,
              checkout: prepared.intent.checkout,
            },
          };
        },
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/v1/materials-orders',
    {
      config: USER,
      schema: {
        operationId: 'myMaterialsOrders',
        tags,
        querystring: z.object({ projectId: Id('prj').optional() }),
        response: { 200: z.object({ orders: z.array(CustomerOrderDto) }) },
      },
    },
    async (request) => ({
      orders: await Promise.all(
        (await orders.listForCustomer(actorOf(request).id, request.query.projectId)).map((o) =>
          views.customerOut(o, false),
        ),
      ),
    }),
  );

  app.get(
    '/v1/materials-orders/:id',
    {
      config: USER,
      schema: {
        operationId: 'myMaterialsOrder',
        tags,
        params: OrderParams,
        response: { 200: CustomerOrderDto },
      },
    },
    async (request) =>
      views.customerOut(await orders.ofCustomer(actorOf(request).id, request.params.id)),
  );

  app.post(
    '/v1/materials-orders/:id/pay',
    {
      config: USER,
      schema: {
        operationId: 'payMyMaterialsOrder',
        tags,
        params: OrderParams,
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const order = await orders.ofCustomer(actorOf(request).id, request.params.id);
      const intent = await orders.checkout(order);
      return {
        order: await views.customerOut(order, false),
        intentId: intent.intentId,
        checkout: intent.checkout,
      };
    },
  );

  app.post(
    '/v1/materials-orders/:id/cancel',
    {
      config: USER,
      schema: {
        operationId: 'cancelMyMaterialsOrder',
        tags,
        params: OrderParams,
        body: z.object({ reason: Reason }),
        response: { 200: CustomerOrderDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return views.customerOut(
        await orders.cancel(request.params.id, request.body.reason, actor, 'customer', {
          customerId: actor.id,
        }),
      );
    },
  );

  app.post(
    '/v1/materials-orders/:id/claim',
    {
      config: USER,
      schema: {
        operationId: 'claimMyMaterialsOrder',
        tags,
        params: OrderParams,
        body: ClaimBody,
        response: { 200: CustomerOrderDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await orders.ofCustomer(actor.id, request.params.id);
      return views.customerOut(await deps.work.claim(order, request.body, actor));
    },
  );

  // R1-52 SVC-5: the customer confirms the goods arrived; damage is then claimed within 48 hours,
  // never past the release. Once only; a repeat returns the order.
  app.post(
    '/v1/materials-orders/:id/received',
    {
      config: USER,
      schema: {
        operationId: 'acknowledgeMyMaterialsOrder',
        tags,
        params: OrderParams,
        response: { 200: CustomerOrderDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await orders.ofCustomer(actor.id, request.params.id);
      return views.customerOut(await deps.work.acknowledge(order, actor));
    },
  );

  // Sellers (Seller Hub, R1-30).
  app.get(
    '/v1/orgs/:orgId/materials-orders',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerMaterialsOrders',
        tags,
        params: OrgParams,
        querystring: z.object({ status: Status.optional() }),
        response: { 200: z.object({ orders: z.array(SellerOrderDto) }) },
      },
    },
    async (request) => ({
      orders: await Promise.all(
        (await orders.listForSeller(request.params.orgId, request.query.status)).map((o) =>
          views.sellerOut(o),
        ),
      ),
    }),
  );

  const sellerOrder = (request: { params: { orgId: string; id: string } }) =>
    orders.ofSeller(request.params.orgId, request.params.id);

  app.get(
    '/v1/orgs/:orgId/materials-orders/:id',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerMaterialsOrder',
        tags,
        params: OrgOrderParams,
        response: { 200: SellerOrderDto },
      },
    },
    async (request) => views.sellerOut(await sellerOrder(request), true),
  );

  app.post(
    '/v1/orgs/:orgId/materials-orders/:id/invoice',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'invoiceSellerMaterialsOrder',
        tags,
        params: OrgOrderParams,
        response: { 200: SellerOrderDto },
      },
    },
    async (request) =>
      views.sellerOut(await deps.work.invoice(await sellerOrder(request), actorOf(request))),
  );

  app.post(
    '/v1/orgs/:orgId/materials-orders/:id/dispatch',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'dispatchSellerMaterialsOrder',
        tags,
        params: OrgOrderParams,
        body: DispatchBody,
        response: { 200: SellerOrderDto },
      },
    },
    async (request) =>
      views.sellerOut(
        await deps.work.dispatch(await sellerOrder(request), request.body, actorOf(request)),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/materials-orders/:id/deliver',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'deliverSellerMaterialsOrder',
        tags,
        params: OrgOrderParams,
        body: DeliverBody,
        response: { 200: SellerOrderDto },
      },
    },
    async (request) =>
      views.sellerOut(
        await deps.work.deliver(
          await sellerOrder(request),
          { ...request.body, owners: [{ kind: 'org', id: request.params.orgId }] },
          actorOf(request),
        ),
        true,
      ),
  );

  app.post(
    '/v1/orgs/:orgId/materials-orders/:id/confirm',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'confirmSellerMaterialsOrder',
        tags,
        params: OrgOrderParams,
        body: z.object({ promisedDate: IsoDate }),
        response: { 200: SellerOrderDto },
      },
    },
    async (request) =>
      views.sellerOut(
        await orders.confirm(
          await sellerOrder(request),
          request.body.promisedDate,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/materials-orders/:id/decline',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'declineSellerMaterialsOrder',
        tags,
        params: OrgOrderParams,
        body: z.object({ reason: Reason }),
        response: { 200: SellerOrderDto },
      },
    },
    async (request) => {
      await sellerOrder(request);
      return views.sellerOut(
        await orders.cancel(request.params.id, request.body.reason, actorOf(request), 'seller', {
          sellerOrgId: request.params.orgId,
        }),
      );
    },
  );

  app.get(
    '/v1/orgs/:orgId/price-list',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerPriceList',
        tags,
        params: OrgParams,
        querystring: z.object({ city: z.string().trim().min(2).max(100).optional() }),
        response: { 200: z.object({ items: z.array(PriceItemDto) }) },
      },
    },
    async (request) => ({
      items: (await priceList.list(request.params.orgId, request.query.city)).map(priceItemOut),
    }),
  );
}
