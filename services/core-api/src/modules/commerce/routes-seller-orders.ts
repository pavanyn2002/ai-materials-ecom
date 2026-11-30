// Marketplace seller orders for sellers and Ops (docs/design/marketplace-orders.md §4): the
// seller accepts within its SLA, declines or cancels before dispatch, and when it delivers itself
// (Q12) invoices, dispatches, delivers and handles its returns; Ops take each step for it and
// decide claims (R1-11's, a rejection by two people). Seller Hub (R1-30) and Ops' exceptions
// (R1-48) build on these.
import { IsoDate, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { EXCEPTION_KINDS } from './exceptions';
import { SELLER_ISSUES } from './seller-orders';
import { actorOf, Id, Reason } from './dto';
import {
  MarketplaceStatus,
  CheckoutDto,
  OpsSellerOrderDto,
  SellerMarketplaceOrderDto,
} from './marketplace-dto';
import type { MaterialsOrder } from './schema';
import { RejectRequestBody } from './routes-admin';
import type { MarketplaceRouteDeps } from './routes-marketplace';
import { DecisionNote, DeliverBody, DispatchBody, ResolveBody } from './routes-orders';
import { CollectorBody, HandoverFields, VehicleFields } from './handover-dto';
import { DeliveryCodeFields } from './own-delivery-dto';
import { placeAllowedOf, placeFilterOf } from '../cities';

const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
/** The counter's staff enter the buyer's code, as a driver's (pickup-otp.md Q2). */
const ORG_PICKUP = { auth: { permission: 'org:pickups:confirm', orgScoped: true } } as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const CLAIMS = { auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const OrgParams = z.object({ orgId: Id('org') });
const OrgOrderParams = OrgParams.extend({ id: Id('mto') });
const OpsParams = z.object({ id: Id('mto') });
const AcceptBody = z.object({
  /** A seller's own delivery (Q12) promises its date; a platform order's comes from the booking. */
  promisedDate: IsoDate.optional(),
});

/** Q12: the seller's own steps are for the orders it delivers itself. */
const ownDelivery = (order: MaterialsOrder) => {
  if (order.deliveryMode !== 'seller') {
    throw new AppError(
      'PLATFORM_DELIVERY',
      409,
      'The platform’s carrier collects and delivers this order; its tracking moves it.',
    );
  }
  return order;
};

/** A return comes back to the seller itself: its own delivery's, or a pickup's (trade-extras.md E4). */
const ownReturn = (order: MaterialsOrder) =>
  order.deliveryMode === 'pickup' ? order : ownDelivery(order);

export function registerSellerOrderRoutes(app: ZodApp, deps: MarketplaceRouteDeps): void {
  const { orders, work, sellerOrders, returns, views, checkouts } = deps;

  const sellerOrder = (request: { params: { orgId: string; id: string } }) =>
    sellerOrders.ofSeller(request.params.orgId, request.params.id);
  const opsOrder = (request: { params: { id: string } }) =>
    orders.ofKind(request.params.id, 'marketplace');

  // Sellers (Seller Hub, R1-30).
  app.get(
    '/v1/orgs/:orgId/seller-orders',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerMarketplaceOrders',
        tags,
        params: OrgParams,
        querystring: z.object({
          status: MarketplaceStatus.optional(),
          /** Orders with a return, a claim, or either. */
          issue: z.enum(SELLER_ISSUES).optional(),
        }),
        response: { 200: z.object({ orders: z.array(SellerMarketplaceOrderDto) }) },
      },
    },
    async (request) => ({
      orders: await Promise.all(
        (
          await sellerOrders.listForSeller(
            request.params.orgId,
            request.query.status,
            request.query.issue,
          )
        ).map((o) => views.sellerOut(o)),
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerMarketplaceOrder',
        tags,
        params: OrgOrderParams,
        response: { 200: SellerMarketplaceOrderDto },
      },
    },
    async (request) => views.sellerOut(await sellerOrder(request), true),
  );

  const sellerStep = <B extends z.ZodType>(
    path: string,
    operationId: string,
    body: B | undefined,
    step: (
      order: MaterialsOrder,
      body: z.infer<B>,
      request: Parameters<typeof actorOf>[0],
      orgId: string,
    ) => Promise<unknown>,
    config: {
      readonly auth: {
        readonly permission: 'org:orders:manage' | 'org:pickups:confirm';
        readonly orgScoped: true;
      };
    } = ORG_MANAGE,
  ) =>
    app.post(
      `/v1/orgs/:orgId/seller-orders/:id/${path}`,
      {
        config,
        schema: {
          operationId,
          tags,
          params: OrgOrderParams,
          ...(body ? { body } : {}),
          response: { 200: SellerMarketplaceOrderDto },
        },
      },
      async (request) => {
        const params = request.params as { orgId: string; id: string };
        await step(
          await sellerOrder({ params }),
          request.body as z.infer<B>,
          request,
          params.orgId,
        );
        return views.sellerOut(await sellerOrder({ params }), true);
      },
    );

  sellerStep('accept', 'acceptSellerMarketplaceOrder', AcceptBody, (order, body, request) =>
    sellerOrders.accept(order, body, actorOf(request)),
  );
  sellerStep(
    'decline',
    'declineSellerMarketplaceOrder',
    z.object({ reason: Reason }),
    async (order, body, request) => {
      if (order.status !== 'paid' && order.status !== 'refunding' && order.status !== 'refunded') {
        throw new AppError('ORDER_NOT_CANCELLABLE', 409, 'An accepted order is cancelled instead.');
      }
      return sellerOrders.cancel(order, 'seller', body.reason, actorOf(request));
    },
  );
  sellerStep(
    'cancel',
    'cancelSellerMarketplaceOrder',
    z.object({ reason: Reason }),
    (order, body, request) => sellerOrders.cancel(order, 'seller', body.reason, actorOf(request)),
  );
  sellerStep('invoice', 'invoiceSellerMarketplaceOrder', undefined, (order, _body, request) =>
    work.invoice(ownDelivery(order), actorOf(request)),
  );
  // handover.md V8 (TD-19): the vehicle named is checked against the load and the site first,
  // and the check recorded as the order leaves; an order already dispatched is not checked again.
  sellerStep(
    'dispatch',
    'dispatchSellerMarketplaceOrder',
    DispatchBody.extend(VehicleFields),
    async (order, body, request) => {
      const actor = actorOf(request);
      const record =
        ownDelivery(order).status === 'confirmed'
          ? await deps.vehicles?.beforeDispatch(order, null, body, actor)
          : null;
      return work.dispatch(order, body, actor, record ?? undefined);
    },
  );
  // handover.md H3 (TD-19): the handover kept with who, when, where, photos and a signature.
  // own-delivery.md D2 (FG-14): the buyer's delivery code, checked (a wrong one counted) first.
  sellerStep(
    'deliver',
    'deliverSellerMarketplaceOrder',
    DeliverBody.extend(HandoverFields).extend(DeliveryCodeFields),
    async (order, body, request, orgId) => {
      const actor = actorOf(request);
      const proof = deps.handovers
        ? await deps.handovers.proofExtras(ownDelivery(order), body, orgId)
        : null;
      const codeVerified = deps.ownDeliveries
        ? await deps.ownDeliveries.verify(order, order.id, body.deliveryCode, actor)
        : false;
      return work.deliver(
        ownDelivery(order),
        { ...body, owners: [{ kind: 'org', id: orgId }] },
        actor,
        proof
          ? async (tx, row) => {
              await deps.handovers!.record(tx, {
                order: row,
                dispatchId: null,
                kind: 'delivery',
                handedByType: actor.type === 'staff' ? 'staff' : 'seller',
                handedBy: actor.id,
                receivedBy: body.receivedBy,
                receiverRole: proof.receiverRole,
                where: proof.where,
                photoIds: body.proofPhotoIds,
                signatureMediaId: proof.signatureMediaId,
                codeVerified,
                strict: true,
              });
            }
          : undefined,
      );
    },
  );
  // Store pickup (docs/design/trade-extras.md E4): ready at the counter, then the buyer's code.
  // Above ₹50,000 with the e-way bill's number, or the buyer's vehicle to make one (G2).
  sellerStep(
    'ready-for-pickup',
    'readySellerMarketplacePickup',
    DispatchBody.nullish(),
    (order, body, request) => deps.pickups.ready(order, body ?? {}, actorOf(request)),
  );
  sellerStep(
    'picked-up',
    'pickedUpSellerMarketplaceOrder',
    z.object({
      code: z.string().regex(/^\d{6}$/, 'six digits'),
      /** handover.md P3, P4 (TD-19): who collects, and the document they showed. */
      collector: CollectorBody.optional(),
    }),
    (order, body, request) =>
      deps.pickups.pickedUp(order, body.code, actorOf(request), body.collector),
    ORG_PICKUP,
  );
  sellerStep(
    'return/received',
    'receiveSellerMarketplaceReturn',
    undefined,
    (order, _body, request) => returns.markReceived(ownReturn(order), actorOf(request)),
  );
  sellerStep(
    'return/replaced',
    'replaceSellerMarketplaceReturn',
    DeliverBody,
    async (order, body, request, orgId) => {
      // A warranty return waiting for stock is replaced by the seller's own unit, whoever
      // carried the order (warranties.md Q4).
      const waiting = (await returns.warrantyReturnOf(order.id))?.status === 'received';
      return returns.markReplaced(
        waiting ? order : ownReturn(order),
        { ...body, owners: [{ kind: 'org', id: orgId }] },
        actorOf(request),
      );
    },
  );

  // Ops (staff): the queue, one order or checkout, and the seller's steps and exceptions.
  app.get(
    '/admin/seller-orders',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrders',
        tags,
        querystring: z.object({
          status: MarketplaceStatus.optional(),
          checkoutId: Id('chk').optional(),
          customerId: z.string().startsWith('usr_').max(40).optional(),
          /** Accepted or dispatched past the promised date. */
          late: z.enum(['true', 'false']).optional(),
          /** Sample orders only (`true`) or goods only (`false`), samples.md §4. */
          sample: z.enum(['true', 'false']).optional(),
        }),
        response: { 200: z.object({ orders: z.array(OpsSellerOrderDto) }) },
      },
    },
    async (request) => ({
      orders: await Promise.all(
        (
          await orders.listForOps({
            ...request.query,
            late: request.query.late === 'true',
            sample:
              request.query.sample === undefined ? undefined : request.query.sample === 'true',
            kind: 'marketplace',
            place: placeFilterOf(request),
          })
        ).map((o) => views.opsOut(o)),
      ),
    }),
  );

  const ExceptionDto = z.object({
    orderId: z.string(),
    checkoutId: z.string().nullable(),
    sellerOrgId: z.string(),
    sellerName: z.string(),
    customerId: z.string(),
    status: MarketplaceStatus,
    kinds: z.array(z.enum(EXCEPTION_KINDS)),
    /** When it entered its oldest kind. */
    since: z.iso.datetime(),
    acceptBy: z.iso.datetime().nullable(),
    promisedDate: IsoDate.nullable(),
    amountPaise: z.string(),
    shipmentId: z.string().nullable(),
    /** The carrier's note on a failed attempt. */
    note: z.string().nullable(),
  });

  app.get(
    '/admin/seller-orders/exceptions',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrderExceptions',
        tags,
        response: {
          200: z.object({
            exceptions: z.array(ExceptionDto),
            /** Logistics could not be read: failed and pending-proof shipments are missing. */
            partial: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const listed = await deps.exceptions.list();
      // Staff scoped to cities see only theirs (cities.md C7).
      const mine = placeAllowedOf(request);
      const { partial } = listed;
      const exceptions = mine ? listed.exceptions.filter((e) => mine(e.order)) : listed.exceptions;
      const names = await deps.names([...new Set(exceptions.map((e) => e.order.sellerOrgId))]);
      return {
        partial,
        exceptions: exceptions.map(({ order, kinds, since, shipmentId, note }) => ({
          orderId: order.id,
          checkoutId: order.checkoutId,
          sellerOrgId: order.sellerOrgId,
          sellerName: names.get(order.sellerOrgId) ?? 'The seller',
          customerId: order.customerId,
          status: order.status,
          kinds,
          since: since.toISOString(),
          acceptBy: order.acceptBy?.toISOString() ?? null,
          promisedDate: order.promisedDate,
          amountPaise: String(order.amountPaise + order.freightPaise + order.freightGstPaise),
          shipmentId,
          note,
        })),
      };
    },
  );

  const NoteDto = z.object({
    id: z.string(),
    note: z.string(),
    createdBy: z.string(),
    createdAt: z.iso.datetime(),
  });
  const noteOut = (n: { id: string; note: string; createdBy: string; createdAt: Date }) => ({
    id: n.id,
    note: n.note,
    createdBy: n.createdBy,
    createdAt: n.createdAt.toISOString(),
  });

  app.get(
    '/admin/seller-orders/:id/notes',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrderNotes',
        tags,
        params: OpsParams,
        response: { 200: z.object({ notes: z.array(NoteDto) }) },
      },
    },
    async (request) => ({
      notes: (await deps.exceptions.notes(request.params.id)).map(noteOut),
    }),
  );

  app.post(
    '/admin/seller-orders/:id/notes',
    {
      config: MANAGE,
      schema: {
        operationId: 'noteSellerOrder',
        tags,
        params: OpsParams,
        body: z.object({ note: z.string().trim().min(3).max(1000) }),
        response: { 201: NoteDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          noteOut(
            await deps.exceptions.addNote(request.params.id, request.body.note, actorOf(request)),
          ),
        ),
  );

  app.get(
    '/admin/seller-orders/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrder',
        tags,
        params: OpsParams,
        response: { 200: OpsSellerOrderDto },
      },
    },
    async (request) => views.opsOut(await opsOrder(request), true),
  );

  app.get(
    '/admin/checkouts/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminCheckout',
        tags,
        params: z.object({ id: Id('chk') }),
        response: {
          200: z.object({ checkout: CheckoutDto, orders: z.array(OpsSellerOrderDto) }),
        },
      },
    },
    async (request) => {
      const checkout = await checkouts.get(request.params.id);
      const rows = await checkouts.ordersOf(checkout.id);
      return {
        checkout: await views.checkoutOut(checkout, rows, true),
        orders: await Promise.all(rows.map((o) => views.opsOut(o))),
      };
    },
  );

  const opsStep = <B extends z.ZodType>(
    path: string,
    operationId: string,
    config: {
      readonly auth: {
        readonly permission: 'commerce:manage' | 'commerce:claims:resolve';
        readonly kinds: readonly ['staff'];
      };
    },
    body: B | undefined,
    step: (
      order: MaterialsOrder,
      body: z.infer<B>,
      request: Parameters<typeof actorOf>[0],
    ) => Promise<unknown>,
  ) =>
    app.post(
      `/admin/seller-orders/:id/${path}`,
      {
        config,
        schema: {
          operationId,
          tags,
          params: OpsParams,
          ...(body ? { body } : {}),
          response: { 200: OpsSellerOrderDto },
        },
      },
      async (request) => {
        const params = request.params as { id: string };
        await step(await opsOrder({ params }), request.body as z.infer<B>, request);
        return views.opsOut(await opsOrder({ params }), true);
      },
    );

  opsStep('accept', 'adminAcceptSellerOrder', MANAGE, AcceptBody, (order, body, request) =>
    sellerOrders.accept(order, body, actorOf(request)),
  );
  opsStep(
    'decline',
    'adminDeclineSellerOrder',
    MANAGE,
    z.object({ reason: Reason }),
    (order, body, request) => sellerOrders.cancel(order, 'seller', body.reason, actorOf(request)),
  );
  opsStep(
    'cancel',
    'adminCancelSellerOrder',
    MANAGE,
    z.object({ reason: Reason }),
    (order, body, request) => sellerOrders.cancel(order, 'staff', body.reason, actorOf(request)),
  );
  opsStep(
    'claim/resolve',
    'adminResolveSellerOrderClaim',
    CLAIMS,
    ResolveBody,
    (order, body, request) => work.resolveClaim(order.id, body, actorOf(request)),
  );
  // SVC-8: a second staff member approves the rejection another asked for (never their own).
  opsStep(
    'claim/reject/approve',
    'adminApproveSellerOrderClaimReject',
    CLAIMS,
    RejectRequestBody,
    (order, body, request) =>
      work.approveClaimReject(order.id, new Date(body.requestedAt), actorOf(request)),
  );
  opsStep(
    'claim/reject/decline',
    'adminDeclineSellerOrderClaimReject',
    CLAIMS,
    RejectRequestBody.extend({ note: DecisionNote }),
    (order, body, request) =>
      work.declineClaimReject(order.id, new Date(body.requestedAt), body.note, actorOf(request)),
  );
  opsStep(
    'return/withdraw',
    'adminWithdrawSellerOrderReturn',
    MANAGE,
    undefined,
    (order, _body, request) => returns.withdraw(order, actorOf(request)),
  );
  // R1-48's exception: the goods are back with the seller but the carrier's proof will not come.
  opsStep(
    'return/received',
    'adminReceiveSellerOrderReturn',
    MANAGE,
    undefined,
    (order, _body, request) => returns.markReceived(order, actorOf(request)),
  );
}
