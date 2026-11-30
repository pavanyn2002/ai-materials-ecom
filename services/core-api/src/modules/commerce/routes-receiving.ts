// Goods receiving over HTTP (docs/design/goods-receiving.md §4; plan TD-10). The supplier
// sends its own delivery in parts, proves each part's delivery and closes what it will not send,
// through Seller Hub's order permissions, organisation-scoped. A business receives its orders at
// its sites through `org:purchases:receive`; those who approve decide held goods and its
// specification requests; its members read. A person receives their own order. Another seller's,
// buyer's or business's order looks absent.
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { and, eq } from 'drizzle-orm';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import { actorOf, Id, Reason, When } from './dto';
import { MarketplaceStatus } from './marketplace-dto';
import type { Receiving, ReceivingState } from './receiving';
import { currentReceipts } from './receiving';
import {
  DECIMAL,
  DISPATCH_KINDS,
  INSPECTION_DECISIONS,
  MEASURE_METHODS,
  MEASURE_UNITS,
  SPEC_DECISIONS,
  SPEC_STATUSES,
  type SpecVerdict,
} from './receiving-rules';
import { RECEIVING_WRITES } from './receiving-settings';
import { DeliverBody, DispatchBody } from './routes-orders';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import type { SpecApproval } from './schema-receiving';
import type { SellerOrders } from './seller-orders';
import type { SpecApprovals } from './spec-approvals';
import { HandoverFields, VehicleFields } from './handover-dto';
import type { Handovers } from './handovers';
import { DeliveryCodeFields } from './own-delivery-dto';
import type { OwnDeliveries } from './own-deliveries';
import type { Vehicles } from './vehicles';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const ORG_READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const ORG_RECEIVE = {
  auth: { permission: 'org:purchases:receive', kinds: ['user'], orgScoped: true },
} as const;
const ORG_APPROVE = {
  auth: { permission: 'org:purchases:approve', kinds: ['user'], orgScoped: true },
} as const;
const ORG_PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['receiving'];

const OrgParams = z.object({ orgId: Id('org') });
const SellerOrderParams = OrgParams.extend({ id: Id('mto') });
const SellerPartParams = SellerOrderParams.extend({ dispatchId: Id('odp') });
const BuyerOrderParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const BuyerReceiptParams = BuyerOrderParams.extend({ receiptId: Id('grn') });
const OrgOrderParams = OrgParams.extend({ orderId: Id('mto') });
const OrgReceiptParams = OrgOrderParams.extend({ receiptId: Id('grn') });
const SpecParams = OrgParams.extend({ approvalId: Id('spe') });

const Qty = z.number().int().min(0).max(10_000_000);
const Ref = z.string().trim().max(60);
const Decimal = z.string().regex(DECIMAL, 'a number with at most three decimals');

const PartBody = DispatchBody.extend({
  // handover.md V8 (TD-19): the vehicle this part leaves in, checked against what it carries.
  ...VehicleFields,
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        quantity: z.number().int().min(1).max(10_000_000),
        /** The batch, lot or shade sent; named when the buyer approved one. */
        batch: Ref.nullish(),
      }),
    )
    .min(1)
    .max(200),
});

const MeasurementBody = z.object({
  method: z.enum(MEASURE_METHODS),
  unit: z.enum(MEASURE_UNITS),
  gross: Decimal.nullish(),
  tare: Decimal.nullish(),
  net: Decimal,
  ticketRef: Ref.nullish(),
  ticketAt: When.nullish(),
  source: Ref.nullish(),
  basis: Ref.nullish(),
  grade: Ref.nullish(),
  diameterMm: z.number().int().min(1).max(1000).nullish(),
  lengthM: Decimal.nullish(),
});
const MeasurementDto = MeasurementBody.extend({
  gross: Decimal.nullable(),
  tare: Decimal.nullable(),
  ticketRef: z.string().nullable(),
  ticketAt: When.nullable(),
  source: z.string().nullable(),
  basis: z.string().nullable(),
  grade: z.string().nullable(),
  diameterMm: z.number().int().nullable(),
  lengthM: Decimal.nullable(),
});
const Certificate = z.object({
  issuer: z.string().trim().min(1).max(60),
  reference: z.string().trim().min(1).max(60),
});

const ReceiptBody = z.object({
  /** The part received; omitted for an order that left whole. */
  dispatchId: Id('odp').nullish(),
  /** When the goods arrived at the site. */
  receivedAt: When,
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        counted: Qty,
        accepted: Qty,
        damaged: Qty,
        rejected: Qty,
        held: Qty,
        batch: Ref.nullish(),
        shade: Ref.nullish(),
        calibre: Ref.nullish(),
        /** Typed from the paper: kept unverified until an inspector checks it. */
        certificate: Certificate.nullish(),
        measurement: MeasurementBody.nullish(),
      }),
    )
    .min(1)
    .max(200),
  /** The receiver's own uploaded photos of what arrived. */
  photoIds: z.array(Id('med')).max(20).optional(),
});
const CorrectionBody = ReceiptBody.extend({ reason: Reason });
const InspectionBody = z.object({
  lineNo: z.number().int().min(1),
  decision: z.enum(INSPECTION_DECISIONS),
  quantity: z.number().int().min(1).max(10_000_000),
  note: Reason,
  certificateChecked: z.boolean().optional(),
  photoIds: z.array(Id('med')).max(20).optional(),
});

const PartLineDto = z.object({
  lineNo: z.number().int(),
  quantity: z.number().int(),
  batch: z.string().nullable(),
});
const PartDto = z.object({
  id: z.string(),
  seq: z.number().int(),
  kind: z.enum(DISPATCH_KINDS),
  lines: z.array(PartLineDto),
  vehicleNumber: z.string().nullable(),
  /** Why the rest is not sent: a closure's. */
  reason: z.string().nullable(),
  createdAt: When,
  deliveredAt: When.nullable(),
});
const ReceiptLineDto = z.object({
  lineNo: z.number().int(),
  shipped: z.number().int(),
  counted: z.number().int(),
  accepted: z.number().int(),
  damaged: z.number().int(),
  rejected: z.number().int(),
  held: z.number().int(),
  short: z.number().int(),
  excess: z.number().int(),
  batch: z.string().nullable(),
  shade: z.string().nullable(),
  calibre: z.string().nullable(),
  certificate: Certificate.nullable(),
  measurement: MeasurementDto.nullable(),
});
const InspectionDto = z.object({
  id: z.string(),
  lineNo: z.number().int(),
  decision: z.enum(INSPECTION_DECISIONS),
  quantity: z.number().int(),
  note: z.string(),
  certificateChecked: z.boolean(),
  decidedAt: When,
});
const ReceiptDto = z.object({
  id: z.string(),
  rootId: z.string(),
  version: z.number().int(),
  /** False once a correction replaced it: only current versions count. */
  current: z.boolean(),
  dispatchId: z.string().nullable(),
  receivedAt: When,
  recordedAt: When,
  correctionReason: z.string().nullable(),
  lines: z.array(ReceiptLineDto),
  inspections: z.array(InspectionDto),
});
const BuyerReceiptDto = ReceiptDto.extend({
  /** The receiver, by id. */
  recordedBy: z.string(),
  photoIds: z.array(z.string()),
});
const SpecDto = z.object({
  state: z.enum(['none', 'approved', 'waiting', 'substituted']),
  approvalId: z.string().nullable(),
  /** The approved batch; null for any batch. */
  batch: z.string().nullable(),
});
const LineDto = z.object({
  lineNo: z.number().int(),
  variantId: z.string(),
  description: z.string(),
  unit: z.string(),
  ordered: z.number().int(),
  dispatched: z.number().int(),
  notShipped: z.number().int(),
  counted: z.number().int(),
  accepted: z.number().int(),
  damaged: z.number().int(),
  rejected: z.number().int(),
  held: z.number().int(),
  short: z.number().int(),
  excess: z.number().int(),
  open: z.number().int(),
  spec: SpecDto,
});
const ReceivingFields = {
  orderId: z.string(),
  status: MarketplaceStatus,
  /** The order left in parts: each part is received on its own. */
  inParts: z.boolean(),
  lines: z.array(LineDto),
  parts: z.array(PartDto),
  /** Whether the supplier's money waits for held goods or an open shortage. */
  moneyHeld: z.boolean(),
};
const SellerReceivingDto = z.object({ ...ReceivingFields, receipts: z.array(ReceiptDto) });
const BuyerReceivingDto = z.object({ ...ReceivingFields, receipts: z.array(BuyerReceiptDto) });

const SpecApprovalDto = z.object({
  id: z.string(),
  variantId: z.string(),
  procurementContextId: z.string().nullable(),
  boqImportId: z.string().nullable(),
  boqRowNo: z.number().int().nullable(),
  specRevision: z.string(),
  specification: z.string(),
  batch: z.string().nullable(),
  sampleOrderId: z.string().nullable(),
  attachmentIds: z.array(z.string()),
  status: z.enum(SPEC_STATUSES),
  requestedBy: z.string(),
  requestedAt: When,
  decidedBy: z.string().nullable(),
  decidedAt: When.nullable(),
  decisionNote: z.string().nullable(),
});
const SpecRequestBody = z.object({
  variantId: Id('var'),
  procurementContextId: Id('pcx').nullish(),
  boqImportId: Id('boq').nullish(),
  boqRowNo: z.number().int().min(1).nullish(),
  specRevision: z.string().trim().min(1).max(40),
  specification: z.string().trim().min(3).max(1000),
  batch: Ref.nullish(),
  sampleOrderId: Id('mto').nullish(),
  attachmentIds: z.array(Id('med')).max(10).optional(),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

const specOut = (v: SpecVerdict | undefined): z.infer<typeof SpecDto> =>
  !v || v.state === 'none'
    ? { state: 'none', approvalId: null, batch: null }
    : {
        state: v.state,
        approvalId: v.approvalId,
        batch: v.state === 'approved' ? v.batch : null,
      };

const specApprovalOut = (a: SpecApproval): z.infer<typeof SpecApprovalDto> => ({
  id: a.id,
  variantId: a.variantId,
  procurementContextId: a.procurementContextId,
  boqImportId: a.boqImportId,
  boqRowNo: a.boqRowNo,
  specRevision: a.specRevision,
  specification: a.specification,
  batch: a.batch,
  sampleOrderId: a.sampleOrderId,
  attachmentIds: a.attachmentIds,
  status: a.status,
  requestedBy: a.requestedBy,
  requestedAt: a.requestedAt.toISOString(),
  decidedBy: a.decidedBy,
  decidedAt: iso(a.decidedAt),
  decisionNote: a.decisionNote,
});

const keyOf = (request: FastifyRequest) => {
  const key = idempotencyKeyOf(request);
  if (!key) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REQUIRED',
      422,
      'Send an Idempotency-Key header: a retry must not count the goods twice.',
    );
  }
  return key;
};

export function registerReceivingRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    receiving: Receiving;
    specs: SpecApprovals;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
    settings: SettingsReader;
    /** handover.md V8, H3 (TD-19): a part's vehicle checked, its handover's proof read. */
    vehicles?: Pick<Vehicles, 'beforeDispatch'> | undefined;
    handovers?: Pick<Handovers, 'proofExtras'> | undefined;
    /** own-delivery.md D2 (FG-14): the buyer's delivery code, checked before a part is recorded. */
    ownDeliveries?: Pick<OwnDeliveries, 'verify'> | undefined;
  },
): void {
  const { db, receiving, specs, sellerOrders, checkouts, settings } = deps;
  /** A person's receiving changes an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(RECEIVING_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `receiving:${principal.userId}` : request.ip;
    },
  };

  async function view(order: MaterialsOrder) {
    const [state, verdicts] = await Promise.all([receiving.stateOf(order), specs.verdicts(order)]);
    return { state, verdicts };
  }
  const fieldsOf = ({
    state,
    verdicts,
  }: {
    state: ReceivingState;
    verdicts: Map<number, SpecVerdict>;
  }) => ({
    orderId: state.order.id,
    status: state.order.status,
    inParts: state.parts.some((p) => p.kind === 'shipment'),
    lines: state.totals.map((t) => {
      const line = state.order.lines.find((l) => l.lineNo === t.lineNo)!;
      return { ...t, description: line.description, spec: specOut(verdicts.get(t.lineNo)) };
    }),
    parts: state.parts.map((p) => ({
      id: p.id,
      seq: p.seq,
      kind: p.kind,
      lines: p.lines.map((l) => ({
        lineNo: l.lineNo,
        quantity: l.quantity,
        batch: l.batch ?? null,
      })),
      vehicleNumber: p.vehicleNumber,
      reason: p.reason,
      createdAt: p.createdAt.toISOString(),
      deliveredAt: iso(p.deliveredAt),
    })),
    moneyHeld: state.disputeOpen,
  });
  const receiptsOf = (state: ReceivingState) => {
    const current = new Set(currentReceipts(state.receipts).map((x) => x.id));
    return state.receipts.map((x) => ({
      id: x.id,
      rootId: x.rootId,
      version: x.version,
      current: current.has(x.id),
      dispatchId: x.dispatchId,
      receivedAt: x.receivedAt.toISOString(),
      recordedAt: x.recordedAt.toISOString(),
      correctionReason: x.correctionReason,
      lines: x.lines.map((l) => ({
        ...l,
        measurement: l.measurement
          ? {
              ...l.measurement,
              gross: l.measurement.gross ?? null,
              tare: l.measurement.tare ?? null,
              ticketRef: l.measurement.ticketRef ?? null,
              ticketAt: l.measurement.ticketAt ?? null,
              source: l.measurement.source ?? null,
              basis: l.measurement.basis ?? null,
              grade: l.measurement.grade ?? null,
              diameterMm: l.measurement.diameterMm ?? null,
              lengthM: l.measurement.lengthM ?? null,
            }
          : null,
      })),
      inspections: state.inspections
        .filter((d) => d.receiptRootId === x.rootId)
        .map((d) => ({
          id: d.id,
          lineNo: d.lineNo,
          decision: d.decision,
          quantity: d.quantity,
          note: d.note,
          certificateChecked: d.certificateChecked,
          decidedAt: d.decidedAt.toISOString(),
        })),
    }));
  };
  async function buyerView(order: MaterialsOrder): Promise<z.infer<typeof BuyerReceivingDto>> {
    const v = await view(order);
    const people = new Map(v.state.receipts.map((x) => [x.id, x]));
    return {
      ...fieldsOf(v),
      receipts: receiptsOf(v.state).map((x) => ({
        ...x,
        recordedBy: people.get(x.id)!.recordedBy,
        photoIds: people.get(x.id)!.photoIds,
      })),
    };
  }
  /** The supplier sees quantities, measurements and decisions; never who received or their photos. */
  async function sellerView(order: MaterialsOrder): Promise<z.infer<typeof SellerReceivingDto>> {
    const v = await view(order);
    return { ...fieldsOf(v), receipts: receiptsOf(v.state) };
  }

  // ---- The supplier (Seller Hub) ----
  const sellerOrder = (params: { orgId: string; id: string }) =>
    sellerOrders.ofSeller(params.orgId, params.id);

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/receiving',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderReceiving',
        tags,
        params: SellerOrderParams,
        response: { 200: SellerReceivingDto },
      },
    },
    async (request) => sellerView(await sellerOrder(request.params)),
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/parts',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'dispatchSellerOrderPart',
        tags,
        params: SellerOrderParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `PLATFORM_DELIVERY`, `PARTS_OFF`, `PARTS_LIMIT`, `ORDER_CLOSED`, `DISPATCHED_WHOLE`,
         * `SPEC_NOT_APPROVED`, `ORDER_INVALID_STATE`; 422 `PART_INVALID`, `EWAY_BILL_REQUIRED`,
         * `IDEMPOTENCY_KEY_REQUIRED`.
         */
        body: PartBody,
        response: { 200: SellerReceivingDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      const actor = actorOf(request);
      // handover.md V8: the part's vehicle, checked after its own checks (never on a replay).
      const vehicles = deps.vehicles;
      await receiving.dispatchPart(
        order,
        request.body,
        keyOf(request),
        actor,
        vehicles
          ? () => vehicles.beforeDispatch(order, request.body.lines, request.body, actor)
          : undefined,
      );
      return sellerView(await sellerOrder(request.params));
    },
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/parts/close',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'closeSellerOrderRest',
        tags,
        params: SellerOrderParams,
        /** 409 `DISPATCHED_WHOLE`, `NOTHING_LEFT`, `ORDER_INVALID_STATE`. */
        body: z.object({ reason: Reason }),
        response: { 200: SellerReceivingDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      await receiving.closeRest(order, request.body.reason, actorOf(request));
      return sellerView(await sellerOrder(request.params));
    },
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/parts/:dispatchId/delivered',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'deliverSellerOrderPart',
        tags,
        params: SellerPartParams,
        /**
         * 404 another order's part; 422 `PROOF_PHOTOS_INVALID`, `RECEIVED_BY_INVALID`,
         * `SIGNATURE_INVALID`, `SIGNATURE_REQUIRED`, `WHERE_INVALID`, `DELIVERY_CODE_REQUIRED`,
         * `DELIVERY_CODE_INVALID` (with `attemptsLeft`); 409 `DELIVERY_CODE_LOCKED`.
         */
        body: DeliverBody.extend(HandoverFields).extend(DeliveryCodeFields),
        response: { 200: SellerReceivingDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      const proof = deps.handovers
        ? await deps.handovers.proofExtras(order, request.body, request.params.orgId)
        : undefined;
      // own-delivery.md D2: the buyer's code, checked (and a wrong one counted) before the part.
      const codeVerified = deps.ownDeliveries
        ? await deps.ownDeliveries.verify(
            order,
            request.params.dispatchId,
            request.body.deliveryCode,
            actorOf(request),
          )
        : false;
      await receiving.partDelivered(
        order,
        request.params.dispatchId,
        { ...request.body, proof: { ...proof, codeVerified } },
        request.params.orgId,
        actorOf(request),
      );
      return sellerView(await sellerOrder(request.params));
    },
  );

  // ---- A person's own order ----
  /** The customer's own personal order; a business's order is received by the business. */
  async function personalOrder(customerId: string, params: { id: string; orderId: string }) {
    const checkout = await checkouts.ofCustomer(customerId, params.id);
    const order = (await checkouts.ordersOf(checkout.id)).find((o) => o.id === params.orderId);
    if (!order) throw new AppError('NOT_FOUND', 404, 'No such order.');
    if (checkout.buyerOrgId) {
      throw new AppError(
        'BUSINESS_ORDER',
        409,
        'This order is the business’s: its receivers record it under the business.',
      );
    }
    return order;
  }

  app.get(
    '/v1/checkouts/:id/orders/:orderId/receiving',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderReceiving',
        tags,
        params: BuyerOrderParams,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => buyerView(await personalOrder(actorOf(request).id, request.params)),
  );
  app.post(
    '/v1/checkouts/:id/orders/:orderId/receipts',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'receiveMyCheckoutOrder',
        tags,
        params: BuyerOrderParams,
        headers: IdempotencyHeaders,
        body: ReceiptBody,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await personalOrder(actor.id, request.params);
      await receiving.record(order, null, request.body, keyOf(request), actor);
      return buyerView(await personalOrder(actor.id, request.params));
    },
  );
  app.post(
    '/v1/checkouts/:id/orders/:orderId/receipts/:receiptId/corrections',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'correctMyCheckoutOrderReceipt',
        tags,
        params: BuyerReceiptParams,
        headers: IdempotencyHeaders,
        body: CorrectionBody,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await personalOrder(actor.id, request.params);
      await receiving.correct(order, request.params.receiptId, request.body, keyOf(request), actor);
      return buyerView(await personalOrder(actor.id, request.params));
    },
  );
  app.post(
    '/v1/checkouts/:id/orders/:orderId/receipts/:receiptId/inspections',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'inspectMyCheckoutOrderReceipt',
        tags,
        params: BuyerReceiptParams,
        headers: IdempotencyHeaders,
        body: InspectionBody,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await personalOrder(actor.id, request.params);
      await receiving.inspect(order, request.params.receiptId, request.body, keyOf(request), actor);
      return buyerView(await personalOrder(actor.id, request.params));
    },
  );

  // ---- A business's orders at its sites ----
  /** A marketplace order the business bought; another's looks absent. */
  async function businessOrder(orgId: string, orderId: string): Promise<MaterialsOrder> {
    const [row] = await db
      .select({ order: materialsOrders })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(
        and(
          eq(materialsOrders.id, orderId),
          eq(materialsOrders.kind, 'marketplace'),
          eq(commerceCheckouts.buyerOrgId, orgId),
        ),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return row.order;
  }

  app.get(
    '/v1/orgs/:orgId/receiving/:orderId',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgOrderReceiving',
        tags,
        params: OrgOrderParams,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => buyerView(await businessOrder(request.params.orgId, request.params.orderId)),
  );
  app.post(
    '/v1/orgs/:orgId/receiving/:orderId/receipts',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'receiveOrgOrder',
        tags,
        params: OrgOrderParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `RECEIPT_EXISTS`, `ORDER_INVALID_STATE`, `IDEMPOTENCY_MISMATCH`; 422
         * `RECEIPT_INVALID`, `DISPATCH_REQUIRED`, `RECEIVED_AT_INVALID`, `MEASURE_*`,
         * `TICKET_*`, `OVER_ORDERED`, `SPEC_MISMATCH`; 503 `PAYMENTS_UNAVAILABLE`.
         */
        body: ReceiptBody,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => {
      const { orgId, orderId } = request.params;
      const order = await businessOrder(orgId, orderId);
      await receiving.record(order, orgId, request.body, keyOf(request), actorOf(request));
      return buyerView(await businessOrder(orgId, orderId));
    },
  );
  app.post(
    '/v1/orgs/:orgId/receiving/:orderId/receipts/:receiptId/corrections',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'correctOrgOrderReceipt',
        tags,
        params: OrgReceiptParams,
        headers: IdempotencyHeaders,
        /** 409 `RECEIPT_SUPERSEDED`, `RECEIPT_VERSIONS`; 422 as a receipt and `HELD_DECIDED`. */
        body: CorrectionBody,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => {
      const { orgId, orderId, receiptId } = request.params;
      const order = await businessOrder(orgId, orderId);
      await receiving.correct(order, receiptId, request.body, keyOf(request), actorOf(request));
      return buyerView(await businessOrder(orgId, orderId));
    },
  );
  app.post(
    '/v1/orgs/:orgId/receiving/:orderId/receipts/:receiptId/inspections',
    {
      config: { ...ORG_APPROVE, rateLimit },
      schema: {
        operationId: 'inspectOrgOrderReceipt',
        tags,
        params: OrgReceiptParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `NOT_HELD`, `IDEMPOTENCY_MISMATCH`; 422 `OVER_ORDERED`, `IDEMPOTENCY_KEY_REQUIRED`;
         * 503 `PAYMENTS_UNAVAILABLE`.
         */
        body: InspectionBody,
        response: { 200: BuyerReceivingDto },
      },
    },
    async (request) => {
      const { orgId, orderId, receiptId } = request.params;
      const order = await businessOrder(orgId, orderId);
      await receiving.inspect(order, receiptId, request.body, keyOf(request), actorOf(request));
      return buyerView(await businessOrder(orgId, orderId));
    },
  );
  app.get(
    '/v1/orgs/:orgId/receipts',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgReceiptsByBatch',
        tags,
        params: OrgParams,
        querystring: z.object({ batch: z.string().trim().min(1).max(60) }),
        response: {
          200: z.object({
            receipts: z.array(
              z.object({
                id: z.string(),
                orderId: z.string(),
                rootId: z.string(),
                version: z.number().int(),
                receivedAt: When,
                lineNos: z.array(z.number().int()),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const rows = await receiving.byBatch(request.params.orgId, request.query.batch);
      const batch = request.query.batch.trim().replace(/\s+/g, ' ').toUpperCase();
      return {
        receipts: currentReceipts(rows).map((x) => ({
          id: x.id,
          orderId: x.orderId,
          rootId: x.rootId,
          version: x.version,
          receivedAt: x.receivedAt.toISOString(),
          lineNos: x.lines.filter((l) => l.batch === batch).map((l) => l.lineNo),
        })),
      };
    },
  );

  // ---- A business's sample and specification approvals (R9) ----
  app.get(
    '/v1/orgs/:orgId/spec-approvals',
    {
      config: ORG_READ,
      schema: {
        operationId: 'specApprovals',
        tags,
        params: OrgParams,
        querystring: z.object({
          status: z.enum(SPEC_STATUSES).optional(),
          variantId: Id('var').optional(),
        }),
        response: { 200: z.object({ approvals: z.array(SpecApprovalDto) }) },
      },
    },
    async (request) => ({
      approvals: (await specs.list(request.params.orgId, request.query)).map(specApprovalOut),
    }),
  );
  app.get(
    '/v1/orgs/:orgId/spec-approvals/:approvalId',
    {
      config: ORG_READ,
      schema: {
        operationId: 'specApproval',
        tags,
        params: SpecParams,
        response: { 200: SpecApprovalDto },
      },
    },
    async (request) =>
      specApprovalOut(await specs.get(request.params.orgId, request.params.approvalId)),
  );
  app.post(
    '/v1/orgs/:orgId/spec-approvals',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'requestSpecApproval',
        tags,
        params: OrgParams,
        /** 409 `SPEC_LIMIT`; 422 `SPEC_INVALID`. */
        body: SpecRequestBody,
        response: { 201: SpecApprovalDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          specApprovalOut(
            await specs.request(request.params.orgId, request.body, actorOf(request)),
          ),
        ),
  );
  app.post(
    '/v1/orgs/:orgId/spec-approvals/:approvalId/decision',
    {
      config: { ...ORG_APPROVE, rateLimit },
      schema: {
        operationId: 'decideSpecApproval',
        tags,
        params: SpecParams,
        /** 403 `SELF_DECISION`; 409 `SPEC_DECIDED`; 422 `SPEC_INVALID`. */
        body: z.object({
          decision: z.enum(SPEC_DECISIONS),
          note: z.string().trim().max(500).optional(),
        }),
        response: { 200: SpecApprovalDto },
      },
    },
    async (request) =>
      specApprovalOut(
        await specs.decide(
          request.params.orgId,
          request.params.approvalId,
          request.body,
          actorOf(request),
        ),
      ),
  );
  app.post(
    '/v1/orgs/:orgId/spec-approvals/:approvalId/withdraw',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'withdrawSpecApproval',
        tags,
        params: SpecParams,
        response: { 200: SpecApprovalDto },
      },
    },
    async (request) =>
      specApprovalOut(
        await specs.withdraw(request.params.orgId, request.params.approvalId, actorOf(request)),
      ),
  );
}
