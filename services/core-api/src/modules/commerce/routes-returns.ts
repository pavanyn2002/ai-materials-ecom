// Returns in parts, shortfall credits, the supplier's answer and inspection, and Ops' decisions
// (docs/design/returns.md §4; plan TD-11). The buyer reads and asks on their own checkout's
// order; the seller answers and inspects on its own order (`org:orders:*`); Ops decide with the
// claims permission. Another buyer's, seller's or business's order is absent (404).
import { Paise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { RETURN_KINDS, RETURN_OUTCOMES, RETURN_REASONS, RETURN_STATUSES } from './checkout-rules';
import type { Checkouts } from './checkouts';
import { actorOf, Id, When } from './dto';
import type { Orders } from './orders';
import {
  OPS_RETURN_DECISIONS,
  RETURN_AUTHORISED_AS,
  SUPPLIER_RETURN_RESPONSES,
  type ReturnableLine,
} from './return-rules';
import type { ReturnSteps } from './return-steps';
import type { Returns } from './returns';
import { RETURN_WRITES } from './returns-settings';
import { ClaimLines } from './routes-orders';
import { contributionOf } from './rules';
import type { MaterialsOrder } from './schema';
import type { Return } from './schema-marketplace';
import type { SellerOrders } from './seller-orders';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const CLAIMS = { auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const Note = z.string().trim().min(3).max(500);
const CheckoutOrderParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const SellerParams = z.object({ orgId: Id('org'), id: Id('mto') });
const SellerReturnParams = SellerParams.extend({ returnId: Id('ret') });
const OpsParams = z.object({ id: Id('mto') });
const OpsReturnParams = OpsParams.extend({ returnId: Id('ret') });

const ShortfallBody = z.object({
  lines: ClaimLines,
  description: z.string().trim().min(10).max(2000),
});
const ResponseBody = z.object({
  decision: z.enum(SUPPLIER_RETURN_RESPONSES),
  /** Required to refuse. */
  note: Note.nullish(),
});
const InspectionBody = z.object({
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        resaleable: z.number().int().min(0).max(10_000_000),
        damaged: z.number().int().min(0).max(10_000_000),
      }),
    )
    .min(1)
    .max(500),
  /** Put the resaleable units back on sale (never the damaged ones). */
  restock: z.boolean(),
  /** What came back is not what was returned: the refund waits for Ops. */
  objection: z.boolean(),
  note: Note.nullish(),
});
const DecisionBody = z.object({ decision: z.enum(OPS_RETURN_DECISIONS), note: Note });
const OpsShortfallBody = z.object({ lines: ClaimLines, note: Note });

const Line = z.object({ lineNo: z.number().int(), quantity: z.number().int() });

export const ReturnableLineDto = z.object({
  lineNo: z.number().int(),
  ordered: z.number().int(),
  atSite: z.number().int(),
  missing: z.number().int(),
  returned: z.number().int(),
  credited: z.number().int(),
  claimed: z.number().int(),
  refunded: z.number().int(),
  returnable: z.number().int(),
  creditable: z.number().int(),
});

export const ReturnDetailDto = z.object({
  id: z.string(),
  kind: z.enum(RETURN_KINDS),
  status: z.enum(RETURN_STATUSES),
  reason: z.enum(RETURN_REASONS),
  outcome: z.enum(RETURN_OUTCOMES),
  description: z.string(),
  lines: z.array(Line),
  /** Each line's refund, priced after earlier refunds (R4): the credit note's lines. */
  refundLines: z.array(Line.extend({ taxablePaise: Paise, gstPaise: Paise, totalPaise: Paise })),
  refundPaise: Paise,
  contributionPaise: Paise,
  authorisedAs: z.enum(RETURN_AUTHORISED_AS).nullable(),
  authorisedAt: When.nullable(),
  respondBy: When.nullable(),
  supplierResponse: z.enum(SUPPLIER_RETURN_RESPONSES).nullable(),
  supplierRespondedAt: When.nullable(),
  supplierNote: z.string().nullable(),
  opsDecision: z.enum(OPS_RETURN_DECISIONS).nullable(),
  decidedAt: When.nullable(),
  decisionNote: z.string().nullable(),
  inspectBy: When.nullable(),
  inspection: z
    .array(
      z.object({
        lineNo: z.number().int(),
        resaleable: z.number().int(),
        damaged: z.number().int(),
      }),
    )
    .nullable(),
  inspectedAt: When.nullable(),
  inspectionNote: z.string().nullable(),
  objection: z.boolean(),
  /** When Ops decided the supplier's objection (R6); null while it waits or there is none. */
  objectionDecidedAt: When.nullable(),
  restocked: z.boolean(),
  refundAttempt: z.number().int(),
  refundFailedAt: When.nullable(),
  refundFailureCode: z.string().nullable(),
  hasPickup: z.boolean(),
  hasReplacement: z.boolean(),
  hasCreditNote: z.boolean(),
  receivedAt: When.nullable(),
  refundRequestedAt: When.nullable(),
  refundedAt: When.nullable(),
  replacedAt: When.nullable(),
  settledAt: When.nullable(),
  withdrawnAt: When.nullable(),
  createdAt: When,
});

export const OrderReturnsDto = z.object({
  orderId: z.string(),
  /** Per line: what may still be returned with a pickup, or credited without one. */
  returnable: z.array(ReturnableLineDto),
  /** Every return and credit of the order, oldest first (warranty returns are the seller's). */
  returns: z.array(ReturnDetailDto),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

export const returnDetailOut = (row: Return): z.infer<typeof ReturnDetailDto> => ({
  id: row.id,
  kind: row.kind,
  status: row.status,
  reason: row.reason,
  outcome: row.outcome,
  description: row.description,
  lines: row.lines,
  refundLines: row.refundLines.map((l) => ({
    lineNo: l.lineNo,
    quantity: l.quantity,
    taxablePaise: l.taxablePaise,
    gstPaise: l.gstPaise,
    totalPaise: l.totalPaise,
  })),
  refundPaise: String(row.refundPaise),
  contributionPaise: String(contributionOf(row.refundLines)),
  authorisedAs: row.authorisedAs,
  authorisedAt: iso(row.authorisedAt),
  respondBy: iso(row.respondBy),
  supplierResponse: row.supplierResponse,
  supplierRespondedAt: iso(row.supplierRespondedAt),
  supplierNote: row.supplierNote,
  opsDecision: row.opsDecision,
  decidedAt: iso(row.decidedAt),
  decisionNote: row.decisionNote,
  inspectBy: iso(row.inspectBy),
  inspection: row.inspection,
  inspectedAt: iso(row.inspectedAt),
  inspectionNote: row.inspectionNote,
  objection: row.objection,
  objectionDecidedAt: iso(row.objectionDecidedAt),
  restocked: row.restocked,
  refundAttempt: row.refundAttempt,
  refundFailedAt: iso(row.refundFailedAt),
  refundFailureCode: row.refundFailureCode,
  hasPickup: row.shipmentId !== null,
  hasReplacement: row.replacementShipmentId !== null,
  hasCreditNote: row.creditNoteId !== null,
  receivedAt: iso(row.receivedAt),
  refundRequestedAt: iso(row.refundRequestedAt),
  refundedAt: iso(row.refundedAt),
  replacedAt: iso(row.replacedAt),
  settledAt: iso(row.settledAt),
  withdrawnAt: iso(row.withdrawnAt),
  createdAt: row.createdAt.toISOString(),
});

export interface ReturnRouteDeps {
  orders: Orders;
  checkouts: Checkouts;
  sellerOrders: SellerOrders;
  returns: Returns;
  steps: ReturnSteps;
  settings: SettingsReader;
}

export function registerReturnRoutes(app: ZodApp, deps: ReturnRouteDeps): void {
  const { orders, checkouts, sellerOrders, returns, steps, settings } = deps;
  /** A person's return steps an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(RETURN_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `returns:${principal.userId}` : request.ip;
    },
  };

  async function view(order: MaterialsOrder): Promise<z.infer<typeof OrderReturnsDto>> {
    const known = await returns.standing(order);
    return {
      orderId: order.id,
      returnable: known.lines.map((l: ReturnableLine) => ({ ...l })),
      returns: known.history.filter((r) => r.kind !== 'warranty').map(returnDetailOut),
    };
  }

  /** The signed-in customer's own order of their own checkout; anyone else's is absent. */
  async function customerOrder(customerId: string, params: { id: string; orderId: string }) {
    await checkouts.ofCustomer(customerId, params.id);
    const order = await orders.ofCustomer(customerId, params.orderId, 'marketplace');
    if (order.checkoutId !== params.id) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }

  // The buyer.
  app.get(
    '/v1/checkouts/:id/orders/:orderId/returns',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderReturns',
        tags,
        params: CheckoutOrderParams,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => view(await customerOrder(actorOf(request).id, request.params)),
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/shortfall',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'creditMyCheckoutShortfall',
        tags,
        params: CheckoutOrderParams,
        body: ShortfallBody,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await customerOrder(actor.id, request.params);
      await returns.requestShortfall(order, request.body, { actor, as: 'customer' });
      return view(await orders.get(order.id));
    },
  );

  // The seller.
  const sellerOrder = (params: { orgId: string; id: string }) =>
    sellerOrders.ofSeller(params.orgId, params.id);

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/returns',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerOrderReturns',
        tags,
        params: SellerParams,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => view(await sellerOrder(request.params)),
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/returns/:returnId/response',
    {
      config: { ...ORG_MANAGE, rateLimit },
      schema: {
        operationId: 'respondSellerOrderReturn',
        tags,
        params: SellerReturnParams,
        body: ResponseBody,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      await steps.respond(order, request.params.returnId, request.body, actorOf(request));
      return view(await orders.get(order.id));
    },
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/returns/:returnId/inspection',
    {
      config: { ...ORG_MANAGE, rateLimit },
      schema: {
        operationId: 'inspectSellerOrderReturn',
        tags,
        params: SellerReturnParams,
        body: InspectionBody,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      await steps.inspect(order, request.params.returnId, request.body, actorOf(request));
      return view(await orders.get(order.id));
    },
  );

  // Ops.
  const opsOrder = (id: string) => orders.ofKind(id, 'marketplace');

  app.get(
    '/admin/seller-orders/:id/returns',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrderReturns',
        tags,
        params: OpsParams,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => view(await opsOrder(request.params.id)),
  );

  app.post(
    '/admin/seller-orders/:id/returns/:returnId/decision',
    {
      config: CLAIMS,
      schema: {
        operationId: 'adminDecideSellerOrderReturn',
        tags,
        params: OpsReturnParams,
        body: DecisionBody,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => {
      const order = await opsOrder(request.params.id);
      await steps.decide(order, request.params.returnId, request.body, actorOf(request));
      return view(await orders.get(order.id));
    },
  );

  app.post(
    '/admin/seller-orders/:id/returns/:returnId/refund/retry',
    {
      config: CLAIMS,
      schema: {
        operationId: 'adminRetrySellerOrderReturnRefund',
        tags,
        params: OpsReturnParams,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => {
      const order = await opsOrder(request.params.id);
      await steps.retryRefund(order, request.params.returnId, actorOf(request));
      return view(await orders.get(order.id));
    },
  );

  app.post(
    '/admin/seller-orders/:id/shortfall',
    {
      config: CLAIMS,
      schema: {
        operationId: 'adminCreditSellerOrderShortfall',
        tags,
        params: OpsParams,
        body: OpsShortfallBody,
        response: { 200: OrderReturnsDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await opsOrder(request.params.id);
      await returns.requestShortfall(
        order,
        { lines: request.body.lines, description: request.body.note },
        { actor, as: 'ops' },
      );
      return view(await orders.get(order.id));
    },
  );
}
