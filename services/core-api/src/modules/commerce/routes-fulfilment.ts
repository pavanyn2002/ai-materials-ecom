// Supplier fulfilment over HTTP (docs/design/supplier-fulfilment.md §4; plan TD-09). A site's
// facts are set by whose address it is: a person's own, or a business's by its members who
// prepare purchases. The supplier reads its work queue and one order's fulfilment and reports
// packing, a delay, a failed attempt of its own delivery and an extra charge, through Seller
// Hub's order permissions, organisation-scoped: another seller's order looks absent. The buyer
// reads the fulfilment of an order of their own checkout and approves or declines its extras.
import { IsoDate, Paise, PositivePaise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { VEHICLE_CLASSES } from '../logistics';
import type { SettingsReader } from '../settings';
import type { Transport } from './transport';
import { QueueTransportDto, queueTransportOut } from './transport-dto';
import { DELIVERY_MODES } from './checkout-rules';
import type { Checkouts } from './checkouts';
import { actorOf, Id, Reason, When } from './dto';
import { FreightExplainedDto, freightOut } from './fulfilment-dto';
import { legacyFreight, type Fulfilment, type QueueItem } from './fulfilment';
import {
  ATTEMPT_OUTCOMES,
  EXTRA_KINDS,
  EXTRA_STATUSES,
  NEXT_STEPS,
  ORDER_EXCEPTION_KINDS,
  QUEUE_STEPS,
  SITE_FLOOR_CEILING,
  SITE_FLOOR_FLOOR,
  SITE_INSTRUCTIONS_CEILING,
  SITE_LIFTS,
  tellsBuyer,
  UNLOADING_BY,
  type FrozenFreight,
  type SiteFacts,
} from './fulfilment-rules';
import { FULFILMENT_CHANGES } from './fulfilment-settings';
import { MarketplaceStatus } from './marketplace-dto';
import type { OrderExceptions } from './order-exceptions';
import type { MaterialsOrder } from './schema';
import type { OrderExceptionRow, OrderExtra, SiteFactsRow } from './schema-fulfilment';
import type { SellerOrders } from './seller-orders';
import type { SiteFactsService, SiteOwner } from './site-facts';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const ORG_SITE_READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const ORG_SITE_SET = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
/** Seller Hub's order permissions (routes-seller-orders.ts). */
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['fulfilment'];

const AddressParams = z.object({ addressId: Id('adr') });
const OrgAddressParams = AddressParams.extend({ orgId: Id('org') });
const OrgParams = z.object({ orgId: Id('org') });
const SellerOrderParams = OrgParams.extend({ id: Id('mto') });
const SellerExtraParams = SellerOrderParams.extend({ extraId: Id('oxc') });
const BuyerOrderParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const BuyerExtraParams = BuyerOrderParams.extend({ extraId: Id('oxc') });

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
const SiteFields = {
  /** Who takes the goods off the vehicle: the buyer's people, or whoever delivers. */
  unloadingBy: z.enum(UNLOADING_BY),
  /** The storey the goods go to: 0 is the ground. */
  floor: z.number().int().min(SITE_FLOOR_FLOOR).max(SITE_FLOOR_CEILING),
  lift: z.enum(SITE_LIFTS),
  /** The largest vehicle that reaches the unloading point. */
  largestVehicle: z.enum(VEHICLE_CLASSES),
  /** When the site takes deliveries (IST): both or neither. */
  hoursFrom: Time.nullable(),
  hoursTo: Time.nullable(),
  /** How to reach and where to unload; no person's name or number. */
  instructions: z.string().nullable(),
};
const SiteDto = z.object(SiteFields);
const SiteFactsDto = SiteDto.extend({
  addressId: z.string(),
  /** Sent back when setting them: a change made meanwhile is refused. */
  version: z.number().int(),
  updatedAt: When,
});
const SiteFactsBody = z.object({
  ...SiteFields,
  hoursFrom: Time.nullable().optional(),
  hoursTo: Time.nullable().optional(),
  instructions: z.string().trim().max(SITE_INSTRUCTIONS_CEILING).nullable().optional(),
  /** The version read; 0 when the site had none. */
  version: z.number().int().min(0),
});

/** What the supplier sees of the freight: how the goods are handled, never the buyer's money. */
const HandlingDto = FreightExplainedDto.pick({
  deliveryMode: true,
  unloading: true,
  weightGrams: true,
  floorsCarried: true,
  vehicleClass: true,
  vehicleFits: true,
  vehicle: true,
});

const ExtraDto = z.object({
  id: z.string(),
  kind: z.enum(EXTRA_KINDS),
  /** Before GST. */
  amountPaise: Paise,
  reason: z.string(),
  status: z.enum(EXTRA_STATUSES),
  proposedAt: When,
  decidedAt: When.nullable(),
  decisionNote: z.string().nullable(),
});

/** An open exception as the supplier sees it: what, and what happens next; never Ops' people. */
const SellerExceptionDto = z.object({
  id: z.string(),
  kind: z.enum(ORDER_EXCEPTION_KINDS),
  since: When,
  nextStep: z.enum(NEXT_STEPS),
  /** Whether someone at Ops has taken it. */
  owned: z.boolean(),
  respondBy: When,
});

const Progress = {
  orderId: z.string(),
  site: SiteDto.nullable(),
  packedAt: When.nullable(),
  /** The date the supplier now expects after a delay; the promise is unchanged. */
  expectedDate: IsoDate.nullable(),
  delayReason: z.string().nullable(),
  extras: z.array(ExtraDto),
};
const SellerFulfilmentDto = z.object({
  ...Progress,
  handling: HandlingDto,
  exceptions: z.array(SellerExceptionDto),
});
const BuyerFulfilmentDto = z.object({
  ...Progress,
  freight: FreightExplainedDto,
  /** The troubles the buyer was told of that are still open. */
  troubles: z.array(z.object({ kind: z.enum(ORDER_EXCEPTION_KINDS), since: When })),
});

const QueueItemDto = z.object({
  orderId: z.string(),
  status: MarketplaceStatus,
  deliveryMode: z.enum(DELIVERY_MODES),
  /** What the supplier does on it now, in order. */
  steps: z.array(z.enum(QUEUE_STEPS)),
  dueAt: When.nullable(),
  late: z.boolean(),
  /** The supplier reported a later date. */
  delayed: z.boolean(),
  acceptBy: When.nullable(),
  promisedDate: IsoDate.nullable(),
  expectedDate: IsoDate.nullable(),
  wantedBy: IsoDate.nullable(),
  packedAt: When.nullable(),
  lines: z.number().int(),
  amountPaise: Paise,
  /** Its purchase order and whether its terms wait for acknowledgment (purchase-orders.md O4). */
  purchaseOrder: z
    .object({ number: z.string().nullable(), revision: z.number().int(), awaits: z.boolean() })
    .nullable(),
  site: SiteDto.nullable(),
  handling: HandlingDto.nullable(),
  exceptions: z.array(SellerExceptionDto),
  /**
   * buyer-transport.md T13 (TD-30): the way the buyer chose, its vehicle and slot, and a change
   * waiting for the supplier; null when the order was placed without a choice. Optional for older
   * readers.
   */
  transport: QueueTransportDto.nullable().optional(),
});
const QueueDto = z.object({
  /** Orders by the step they wait at, and those late or with an open exception. */
  counts: z.object({
    accept: z.number().int(),
    acknowledge: z.number().int(),
    pack: z.number().int(),
    dispatch: z.number().int(),
    onTheWay: z.number().int(),
    late: z.number().int(),
    exceptions: z.number().int(),
  }),
  items: z.array(QueueItemDto),
});

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

const siteOut = (s: SiteFacts): z.infer<typeof SiteDto> => ({
  unloadingBy: s.unloadingBy,
  floor: s.floor,
  lift: s.lift,
  largestVehicle: s.largestVehicle,
  hoursFrom: s.hoursFrom,
  hoursTo: s.hoursTo,
  instructions: s.instructions,
});
const factsOut = (row: SiteFactsRow): z.infer<typeof SiteFactsDto> => ({
  ...siteOut(row),
  addressId: row.addressId,
  version: row.version,
  updatedAt: row.updatedAt.toISOString(),
});
const handlingOut = (freight: FrozenFreight): z.infer<typeof HandlingDto> => ({
  deliveryMode: freight.deliveryMode,
  unloading: freight.unloading,
  weightGrams: freight.weightGrams,
  floorsCarried: freight.floorsCarried,
  vehicleClass: freight.vehicleClass,
  vehicleFits: freight.vehicleFits,
  vehicle: freight.vehicle ?? null,
});
const extraOut = (e: OrderExtra): z.infer<typeof ExtraDto> => ({
  id: e.id,
  kind: e.kind,
  amountPaise: String(e.amountPaise),
  reason: e.reason,
  status: e.status,
  proposedAt: e.proposedAt.toISOString(),
  decidedAt: iso(e.decidedAt),
  decisionNote: e.decisionNote,
});
const sellerExceptionOut = (e: OrderExceptionRow): z.infer<typeof SellerExceptionDto> => ({
  id: e.id,
  kind: e.kind,
  since: e.since.toISOString(),
  nextStep: e.nextStep,
  owned: e.ownerId !== null,
  respondBy: e.respondBy.toISOString(),
});

const ON_THE_WAY = ['in_transit', 'deliver', 'await_collection'] as const;
const DISPATCH = ['dispatch', 'hand_over', 'ready_for_pickup'] as const;

function queueOut(
  items: readonly QueueItem[],
  transports: ReadonlyMap<string, Parameters<typeof queueTransportOut>[0]> = new Map(),
): z.infer<typeof QueueDto> {
  const has = (item: QueueItem, steps: readonly string[]) =>
    item.work.steps.some((s) => steps.includes(s));
  const countOf = (pick: (item: QueueItem) => boolean) => items.filter(pick).length;
  return {
    counts: {
      accept: countOf((i) => has(i, ['accept'])),
      acknowledge: countOf((i) => has(i, ['acknowledge'])),
      pack: countOf((i) => has(i, ['pack'])),
      // Packed and waiting to leave: an order still to pack is counted there.
      dispatch: countOf((i) => has(i, DISPATCH) && !has(i, ['pack'])),
      onTheWay: countOf((i) => has(i, ON_THE_WAY)),
      late: countOf((i) => i.work.late),
      exceptions: countOf((i) => i.exceptions.length > 0),
    },
    items: items.map(({ order, fulfilment, work, purchaseOrder, exceptions }) => ({
      orderId: order.id,
      status: order.status as z.infer<typeof MarketplaceStatus>,
      deliveryMode: order.deliveryMode ?? 'seller',
      steps: work.steps,
      dueAt: iso(work.dueAt),
      late: work.late,
      delayed: work.delayed,
      acceptBy: iso(order.acceptBy),
      promisedDate: order.promisedDate,
      expectedDate: fulfilment?.expectedDate ?? null,
      wantedBy: order.wantedBy,
      packedAt: iso(fulfilment?.packedAt),
      lines: order.lines.length,
      amountPaise: String(order.amountPaise),
      purchaseOrder,
      site: fulfilment?.site ? siteOut(fulfilment.site) : null,
      handling: fulfilment ? handlingOut(fulfilment.freight) : null,
      exceptions: exceptions.map(sellerExceptionOut),
      transport: transports.has(order.id) ? queueTransportOut(transports.get(order.id)!) : null,
    })),
  };
}

export function registerFulfilmentRoutes(
  app: ZodApp,
  deps: {
    siteFacts: SiteFactsService;
    fulfilment: Fulfilment;
    orderExceptions: Pick<OrderExceptions, 'openOf'>;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
    settings: SettingsReader;
    /** buyer-transport.md T13 (TD-30): each queued order's way; none unset. */
    transport?: Pick<Transport, 'ofOrders'> | undefined;
  },
): void {
  const { siteFacts, fulfilment, orderExceptions, sellerOrders, checkouts, settings } = deps;
  /** A person's fulfilment changes an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(FULFILMENT_CHANGES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `fulfilment:${principal.userId}` : request.ip;
    },
  };

  // ---- A site's facts (F1) ----
  const FactsRead = z.object({ facts: SiteFactsDto.nullable() });
  const FactsSet = z.object({ facts: SiteFactsDto });
  const readFacts = async (owner: SiteOwner, addressId: string) => {
    const row = await siteFacts.get(owner, addressId);
    return { facts: row ? factsOut(row) : null };
  };

  app.get(
    '/v1/addresses/:addressId/site-facts',
    {
      config: USER,
      schema: {
        operationId: 'mySiteFacts',
        tags,
        params: AddressParams,
        response: { 200: FactsRead },
      },
    },
    async (request) =>
      readFacts({ kind: 'user', id: actorOf(request).id }, request.params.addressId),
  );
  app.put(
    '/v1/addresses/:addressId/site-facts',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'setMySiteFacts',
        tags,
        params: AddressParams,
        /** 404 for another's address; 409 `SITE_FACTS_CHANGED`; 422 `SITE_FACTS_INVALID`. */
        body: SiteFactsBody,
        response: { 200: FactsSet },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const row = await siteFacts.set(
        { kind: 'user', id: actor.id },
        request.params.addressId,
        request.body,
        actor,
      );
      return { facts: factsOut(row) };
    },
  );
  // A business's site: its members read, those who prepare its purchases set (purchasing.md P6).
  app.get(
    '/v1/orgs/:orgId/addresses/:addressId/site-facts',
    {
      config: ORG_SITE_READ,
      schema: {
        operationId: 'orgSiteFacts',
        tags,
        params: OrgAddressParams,
        response: { 200: FactsRead },
      },
    },
    async (request) =>
      readFacts({ kind: 'org', id: request.params.orgId }, request.params.addressId),
  );
  app.put(
    '/v1/orgs/:orgId/addresses/:addressId/site-facts',
    {
      config: { ...ORG_SITE_SET, rateLimit },
      schema: {
        operationId: 'setOrgSiteFacts',
        tags,
        params: OrgAddressParams,
        body: SiteFactsBody,
        response: { 200: FactsSet },
      },
    },
    async (request) => {
      const row = await siteFacts.set(
        { kind: 'org', id: request.params.orgId },
        request.params.addressId,
        request.body,
        actorOf(request),
      );
      return { facts: factsOut(row) };
    },
  );

  // ---- The supplier (Seller Hub) ----
  app.get(
    '/v1/orgs/:orgId/seller-orders/queue',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerWorkQueue',
        tags,
        params: OrgParams,
        response: { 200: QueueDto },
      },
    },
    async (request) => {
      const items = await fulfilment.queue(request.params.orgId);
      const transports = deps.transport
        ? await deps.transport.ofOrders(items.map((i) => i.order.id))
        : new Map();
      return queueOut(items, transports);
    },
  );

  async function sellerView(order: MaterialsOrder): Promise<z.infer<typeof SellerFulfilmentDto>> {
    const [row, extras, open] = await Promise.all([
      fulfilment.of(order.id),
      fulfilment.extrasOf(order.id),
      orderExceptions.openOf([order.id]),
    ]);
    return {
      orderId: order.id,
      site: row?.site ? siteOut(row.site) : null,
      packedAt: iso(row?.packedAt),
      expectedDate: row?.expectedDate ?? null,
      delayReason: row?.delayReason ?? null,
      extras: extras.map(extraOut),
      handling: handlingOut(row?.freight ?? legacyFreight(order)),
      exceptions: open.map(sellerExceptionOut),
    };
  }
  const sellerOrder = (params: { orgId: string; id: string }) =>
    sellerOrders.ofSeller(params.orgId, params.id);

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/fulfilment',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderFulfilment',
        tags,
        params: SellerOrderParams,
        response: { 200: SellerFulfilmentDto },
      },
    },
    async (request) => sellerView(await sellerOrder(request.params)),
  );

  const sellerStep = <B extends z.ZodType>(
    path: string,
    operationId: string,
    body: B | undefined,
    step: (order: MaterialsOrder, body: z.infer<B>, request: FastifyRequest) => Promise<unknown>,
  ) =>
    app.post(
      `/v1/orgs/:orgId/seller-orders/:id/${path}`,
      {
        config: { ...SELLER_MANAGE, rateLimit },
        schema: {
          operationId,
          tags,
          params: SellerOrderParams,
          ...(body ? { body } : {}),
          response: { 200: SellerFulfilmentDto },
        },
      },
      async (request) => {
        const params = request.params as { orgId: string; id: string };
        await step(await sellerOrder(params), request.body as z.infer<B>, request);
        return sellerView(await sellerOrder(params));
      },
    );

  sellerStep('packed', 'packSellerOrder', undefined, (order, _body, request) =>
    fulfilment.packed(order, actorOf(request)),
  );
  sellerStep(
    'delay',
    'delaySellerOrder',
    /** 409 `ORDER_INVALID_STATE`; 422 `DATE_INVALID`, `REASON_INVALID`. */
    z.object({ expectedDate: IsoDate, reason: Reason }),
    (order, body, request) => fulfilment.delay(order, body, actorOf(request)),
  );
  sellerStep(
    'delivery-attempt',
    'reportSellerDeliveryAttempt',
    /** The supplier's own delivery only: 409 `PLATFORM_DELIVERY`, `ORDER_INVALID_STATE`. */
    z.object({ outcome: z.enum(ATTEMPT_OUTCOMES), note: Reason }),
    (order, body, request) => fulfilment.attempt(order, body, actorOf(request)),
  );
  sellerStep(
    'extras',
    'proposeSellerOrderExtra',
    /** 409 `ORDER_INVALID_STATE`, `EXTRA_LIMIT`; 422 `EXTRA_INVALID`. */
    z.object({ kind: z.enum(EXTRA_KINDS), amountPaise: PositivePaise, reason: Reason }),
    (order, body, request) =>
      fulfilment.proposeExtra(
        order,
        { kind: body.kind, amountPaise: BigInt(body.amountPaise), reason: body.reason },
        actorOf(request),
      ),
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/extras/:extraId/withdraw',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'withdrawSellerOrderExtra',
        tags,
        params: SellerExtraParams,
        response: { 200: SellerFulfilmentDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      await fulfilment.decideExtra(
        order,
        request.params.extraId,
        'withdrawn',
        undefined,
        actorOf(request),
      );
      return sellerView(order);
    },
  );

  // ---- The buyer ----
  /** The order of the customer's own checkout; another's, or another checkout's, looks absent. */
  async function buyerOrder(customerId: string, params: { id: string; orderId: string }) {
    const checkout = await checkouts.ofCustomer(customerId, params.id);
    const order = (await checkouts.ordersOf(checkout.id)).find((o) => o.id === params.orderId);
    if (!order) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }
  async function buyerView(order: MaterialsOrder): Promise<z.infer<typeof BuyerFulfilmentDto>> {
    const [row, extras, open] = await Promise.all([
      fulfilment.of(order.id),
      fulfilment.extrasOf(order.id),
      orderExceptions.openOf([order.id]),
    ]);
    return {
      orderId: order.id,
      site: row?.site ? siteOut(row.site) : null,
      packedAt: iso(row?.packedAt),
      expectedDate: row?.expectedDate ?? null,
      delayReason: row?.delayReason ?? null,
      // A withdrawn extra was never the buyer's to decide.
      extras: extras.filter((e) => e.status !== 'withdrawn').map(extraOut),
      freight: freightOut(row?.freight ?? legacyFreight(order)),
      troubles: open
        .filter((e) => tellsBuyer(e.kind))
        .map((e) => ({ kind: e.kind, since: e.since.toISOString() })),
    };
  }

  app.get(
    '/v1/checkouts/:id/orders/:orderId/fulfilment',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderFulfilment',
        tags,
        params: BuyerOrderParams,
        response: { 200: BuyerFulfilmentDto },
      },
    },
    async (request) => buyerView(await buyerOrder(actorOf(request).id, request.params)),
  );

  for (const [path, operationId, decision] of [
    ['approve', 'approveMyCheckoutOrderExtra', 'approved'],
    ['decline', 'declineMyCheckoutOrderExtra', 'declined'],
  ] as const) {
    app.post(
      `/v1/checkouts/:id/orders/:orderId/extras/:extraId/${path}`,
      {
        config: { ...USER, rateLimit },
        schema: {
          operationId,
          tags,
          params: BuyerExtraParams,
          /** 404 for another's order or extra; 409 `EXTRA_DECIDED`. */
          body: z.object({ note: z.string().trim().max(500).optional() }),
          response: { 200: BuyerFulfilmentDto },
        },
      },
      async (request) => {
        const actor = actorOf(request);
        const order = await buyerOrder(actor.id, request.params);
        await fulfilment.decideExtra(
          order,
          request.params.extraId,
          decision,
          request.body.note,
          actor,
        );
        return buyerView(order);
      },
    );
  }
}
