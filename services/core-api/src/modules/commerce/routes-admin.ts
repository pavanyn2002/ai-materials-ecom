// Ops' materials routes (docs/design/materials-orders.md §5): the anchor sellers' price lists
// (D16), the order queue, the seller's steps on its behalf (Q3) and cancellations.
import { IsoDate, type ZodApp } from '@platform/http';
import { z } from 'zod';
import { actorOf, Id, OpsOrderDto, orderViews, Reason, Status, When } from './dto';
import { PRICE_LIST_ITEMS } from './settings';
import { PRICE_UNITS } from './rules';
import {
  DecisionNote,
  DeliverBody,
  DispatchBody,
  OrderParams,
  PriceItemDto,
  priceItemOut,
  ResolveBody,
  type OrderRouteDeps,
} from './routes-orders';
import { placeFilterOf } from '../cities';

const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
/** Deciding a claim (R1-52 SVC-8); a rejection takes two staff members holding it. */
const CLAIMS = { auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] } } as const;
const tags = ['materials-orders'];

/** The rejection being decided, named by when it was asked: a newer or withdrawn one is stale. */
export const RejectRequestBody = z.object({ requestedAt: When });

const PriceListBody = z.object({
  sellerOrgId: Id('org'),
  city: z.string().trim().min(2).max(100),
  items: z
    .array(
      z.object({
        variantId: Id('var'),
        /** Per unit, excluding GST; delivery to site in the city included (Q2). */
        pricePaise: z.string().regex(/^[1-9]\d{0,12}$/, 'a positive whole number of paise'),
        unit: z.enum(PRICE_UNITS),
        minQuantity: z.number().int().min(1).optional(),
        status: z.enum(['active', 'withdrawn']).optional(),
      }),
    )
    .min(1)
    .max(PRICE_LIST_ITEMS.type.max),
});

export function registerAdminRoutes(app: ZodApp, deps: OrderRouteDeps): void {
  const { orders, priceList, work } = deps;
  const views = orderViews({
    ...deps,
    claimOf: (id) => orders.store.claimOf(id),
    // The seller's expected release; a price that cannot be worked out now shows none.
    releaseOf: (order) => work.breakdownFor(order).catch(() => undefined),
    releasedOf: (order) => work.releasedWith(order),
  });

  app.get(
    '/admin/commerce/price-list',
    {
      config: READ,
      schema: {
        operationId: 'adminPriceList',
        tags,
        querystring: z.object({
          sellerOrgId: Id('org'),
          city: z.string().trim().min(2).max(100).optional(),
        }),
        response: { 200: z.object({ items: z.array(PriceItemDto) }) },
      },
    },
    async (request) => ({
      items: (await priceList.list(request.query.sellerOrgId, request.query.city)).map(
        priceItemOut,
      ),
    }),
  );

  app.put(
    '/admin/commerce/price-list',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminSavePriceList',
        tags,
        body: PriceListBody,
        response: { 200: z.object({ items: z.array(PriceItemDto) }) },
      },
    },
    async (request) => {
      const { sellerOrgId, city, items } = request.body;
      const saved = await priceList.upsert(
        sellerOrgId,
        city,
        items.map((i) => ({ ...i, pricePaise: BigInt(i.pricePaise) })),
        actorOf(request),
      );
      return { items: saved.map(priceItemOut) };
    },
  );

  app.get(
    '/admin/materials-orders',
    {
      config: READ,
      schema: {
        operationId: 'adminMaterialsOrders',
        tags,
        querystring: z.object({
          status: Status.optional(),
          /** For Ops' search and a project's page (ops-operations.md §4). */
          customerId: z.string().startsWith('usr_').max(40).optional(),
          projectId: Id('prj').optional(),
          /** Confirmed or dispatched past the promised date (§3). */
          late: z.enum(['true', 'false']).optional(),
        }),
        response: { 200: z.object({ orders: z.array(OpsOrderDto) }) },
      },
    },
    async (request) => ({
      orders: await Promise.all(
        (
          await orders.listForOps({
            ...request.query,
            late: request.query.late === 'true',
            place: placeFilterOf(request),
          })
        ).map((o) => views.opsOut(o)),
      ),
    }),
  );

  app.get(
    '/admin/materials-orders/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminMaterialsOrder',
        tags,
        params: OrderParams,
        response: { 200: OpsOrderDto },
      },
    },
    async (request) => views.opsOut(await orders.ofKind(request.params.id), true),
  );

  app.post(
    '/admin/materials-orders/:id/confirm',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminConfirmMaterialsOrder',
        tags,
        params: OrderParams,
        body: z.object({ promisedDate: IsoDate }),
        response: { 200: OpsOrderDto },
      },
    },
    async (request) =>
      views.opsOut(
        await orders.confirm(
          await orders.ofKind(request.params.id),
          request.body.promisedDate,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/admin/materials-orders/:id/decline',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminDeclineMaterialsOrder',
        tags,
        params: OrderParams,
        body: z.object({ reason: Reason }),
        response: { 200: OpsOrderDto },
      },
    },
    async (request) =>
      views.opsOut(
        await orders.cancel(request.params.id, request.body.reason, actorOf(request), 'seller'),
      ),
  );

  app.post(
    '/admin/materials-orders/:id/invoice',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminInvoiceMaterialsOrder',
        tags,
        params: OrderParams,
        response: { 200: OpsOrderDto },
      },
    },
    async (request) =>
      views.opsOut(await work.invoice(await orders.ofKind(request.params.id), actorOf(request))),
  );

  app.post(
    '/admin/materials-orders/:id/dispatch',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminDispatchMaterialsOrder',
        tags,
        params: OrderParams,
        body: DispatchBody,
        response: { 200: OpsOrderDto },
      },
    },
    async (request) =>
      views.opsOut(
        await work.dispatch(await orders.ofKind(request.params.id), request.body, actorOf(request)),
      ),
  );

  app.post(
    '/admin/materials-orders/:id/deliver',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminDeliverMaterialsOrder',
        tags,
        params: OrderParams,
        body: DeliverBody,
        response: { 200: OpsOrderDto },
      },
    },
    async (request) => {
      const order = await orders.ofKind(request.params.id);
      // Q3: Ops record the delivery for the seller with their own uploads or the seller's.
      return views.opsOut(
        await work.deliver(
          order,
          {
            ...request.body,
            owners: [{ kind: 'platform' }, { kind: 'org', id: order.sellerOrgId }],
          },
          actorOf(request),
        ),
        true,
      );
    },
  );

  app.post(
    '/admin/materials-orders/:id/claim/resolve',
    {
      config: CLAIMS,
      schema: {
        operationId: 'adminResolveMaterialsClaim',
        tags,
        params: OrderParams,
        body: ResolveBody,
        response: { 200: OpsOrderDto },
      },
    },
    async (request) => {
      await orders.ofKind(request.params.id);
      return views.opsOut(
        await work.resolveClaim(request.params.id, request.body, actorOf(request)),
        true,
      );
    },
  );

  // SVC-8: a second staff member approves the rejection another asked for (never their own).
  app.post(
    '/admin/materials-orders/:id/claim/reject/approve',
    {
      config: CLAIMS,
      schema: {
        operationId: 'adminApproveMaterialsClaimReject',
        tags,
        params: OrderParams,
        body: RejectRequestBody,
        response: { 200: OpsOrderDto },
      },
    },
    async (request) => {
      await orders.ofKind(request.params.id);
      return views.opsOut(
        await work.approveClaimReject(
          request.params.id,
          new Date(request.body.requestedAt),
          actorOf(request),
        ),
        true,
      );
    },
  );

  // SVC-8: the rejection is declined (or withdrawn by whoever asked); the claim stays open.
  app.post(
    '/admin/materials-orders/:id/claim/reject/decline',
    {
      config: CLAIMS,
      schema: {
        operationId: 'adminDeclineMaterialsClaimReject',
        tags,
        params: OrderParams,
        body: RejectRequestBody.extend({ note: DecisionNote }),
        response: { 200: OpsOrderDto },
      },
    },
    async (request) => {
      await orders.ofKind(request.params.id);
      return views.opsOut(
        await work.declineClaimReject(
          request.params.id,
          new Date(request.body.requestedAt),
          request.body.note,
          actorOf(request),
        ),
        true,
      );
    },
  );

  app.post(
    '/admin/materials-orders/:id/cancel',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminCancelMaterialsOrder',
        tags,
        params: OrderParams,
        body: z.object({ reason: Reason }),
        response: { 200: OpsOrderDto },
      },
    },
    async (request) =>
      views.opsOut(
        await orders.cancel(request.params.id, request.body.reason, actorOf(request), 'staff'),
      ),
  );
}
