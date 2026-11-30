// Trade buying extras' routes (docs/design/trade-extras.md §4): a checkout's labels, a business's
// monthly statement and its PDF, scheduled reorders, and the buyer's new pickup code. The cart,
// checkout and the seller's pickup steps are in routes-marketplace.ts and routes-seller-orders.ts.
import { IsoDate, Paise, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { CheckoutLabelsService } from './checkout-labels';
import type { Checkouts } from './checkouts';
import type { CounterPickups } from './counter-pickups';
import { actorOf, Id, When } from './dto';
import { CheckoutDto, type MarketplaceViews } from './marketplace-dto';
import type { Orders } from './orders';
import { counterPickupView } from './pickup-rules';
import {
  MAX_DAY_OF_MONTH,
  EVERY_WEEKS_CEILING,
  REORDER_LINES_CEILING,
  REORDER_CADENCES,
  REORDER_STATUSES,
  scheduleOf,
} from './reorder-rules';
import type { PricedReorder, Reorders } from './reorders';
import { Label, memberOrgIds } from './routes-marketplace';
import { LINE_QUANTITY_CEILING } from './rules';
import type { Reorder } from './schema-reorders';
import { STATEMENT_MONTH, type StatementTotals } from './statement-rules';
import type { TradeStatement, TradeStatements } from './statements';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/** E2: the statement is the business's money: its owners read it. */
const OWNER = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['trade'];

/** Signed paise: a statement's credit notes subtract. */
const Month = z.string().regex(STATEMENT_MONTH, 'a month as YYYY-MM');
const City = z.string().trim().min(2).max(100);
const Pincode = z.string().regex(/^[1-9]\d{5}$/, 'six digits');
const OrgParams = z.object({ orgId: Id('org') });
const ReorderParams = z.object({ id: Id('rod') });
const CheckoutParams = z.object({ id: Id('chk') });

const TotalsDto = z.object({
  taxablePaise: Paise,
  cgstPaise: Paise,
  sgstPaise: Paise,
  igstPaise: Paise,
  totalPaise: Paise,
});
const totalsOut = (t: StatementTotals) => ({
  taxablePaise: String(t.taxablePaise),
  cgstPaise: String(t.cgstPaise),
  sgstPaise: String(t.sgstPaise),
  igstPaise: String(t.igstPaise),
  totalPaise: String(t.totalPaise),
});

export const TradeStatementDto = z.object({
  orgId: z.string(),
  month: z.string(),
  /** The business as its invoices name it; null before its first paid checkout. */
  legalName: z.string().nullable(),
  gstin: z.string().nullable(),
  /** Each goods invoice and credit note issued in the IST month, oldest first, as issued. */
  documents: z.array(
    z.object({
      invoiceId: z.string(),
      number: z.string(),
      kind: z.enum(['supply', 'credit_note', 'debit_note']),
      issuedAt: When,
      orderId: z.string(),
      checkoutId: z.string(),
      sellerOrgId: z.string(),
      sellerName: z.string(),
      clientLabel: z.string().nullable(),
      projectLabel: z.string().nullable(),
      ...TotalsDto.shape,
    }),
  ),
  /** Their sums: credit notes subtract (E2). */
  totals: TotalsDto,
  /** By client label; unlabelled (null) last. */
  byClient: z.array(
    z.object({ client: z.string().nullable(), documents: z.number().int(), totals: TotalsDto }),
  ),
  /**
   * FG-23 (off-platform-purchases.md O-V1): outside suppliers' confirmed invoices and credit notes
   * dated in the month, marked as outside and never added to the platform's totals.
   */
  outside: z.object({
    documents: z.array(
      z.object({
        documentId: z.string(),
        kind: z.enum(['invoice', 'credit_note']),
        number: z.string(),
        issuedOn: z.string(),
        purchaseOrderId: z.string(),
        purchaseOrderNumber: z.string().nullable(),
        supplierName: z.string(),
        taxablePaise: z.string(),
        gstPaise: z.string(),
        totalPaise: z.string(),
      }),
    ),
    totals: z.object({ taxablePaise: z.string(), gstPaise: z.string(), totalPaise: z.string() }),
  }),
});

const statementOut = (s: TradeStatement): z.infer<typeof TradeStatementDto> => ({
  orgId: s.orgId,
  month: s.month,
  legalName: s.legalName,
  gstin: s.gstin,
  documents: s.documents.map((d) => ({
    invoiceId: d.invoiceId,
    number: d.number,
    kind: d.kind,
    issuedAt: d.issuedAt.toISOString(),
    orderId: d.orderId,
    checkoutId: d.checkoutId,
    sellerOrgId: d.sellerOrgId,
    sellerName: d.sellerName,
    clientLabel: d.clientLabel,
    projectLabel: d.projectLabel,
    ...totalsOut(d),
  })),
  totals: totalsOut(s.totals),
  byClient: s.byClient.map((c) => ({
    client: c.client,
    documents: c.documents,
    totals: totalsOut(c.totals),
  })),
  outside: {
    documents: s.outside.documents.map((d) => ({
      ...d,
      taxablePaise: String(d.taxablePaise),
      gstPaise: String(d.gstPaise),
      totalPaise: String(d.totalPaise),
    })),
    totals: {
      taxablePaise: String(s.outside.totals.taxablePaise),
      gstPaise: String(s.outside.totals.gstPaise),
      totalPaise: String(s.outside.totals.totalPaise),
    },
  },
});

const ReorderLineBody = z.object({
  variantId: Id('var'),
  quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
});
const ScheduleBody = z.discriminatedUnion('cadence', [
  z.object({
    cadence: z.literal('weeks'),
    everyWeeks: z.number().int().min(1).max(EVERY_WEEKS_CEILING),
  }),
  z.object({
    cadence: z.literal('monthly'),
    dayOfMonth: z.number().int().min(1).max(MAX_DAY_OF_MONTH),
  }),
]);
const ReorderName = z.string().trim().min(1).max(60);

export const ReorderDto = z.object({
  id: z.string(),
  name: z.string(),
  /** The business it is bought for; null for the customer themselves. */
  buyerOrgId: z.string().nullable(),
  lines: z.array(z.object({ variantId: z.string(), quantity: z.number().int() })),
  schedule: z.object({
    cadence: z.enum(REORDER_CADENCES),
    everyWeeks: z.number().int().nullable(),
    dayOfMonth: z.number().int().nullable(),
  }),
  city: z.string(),
  pincode: z.string().nullable(),
  /** The IST day it is next priced again and offered (08:00 IST). */
  nextOn: IsoDate,
  lastOfferedOn: IsoDate.nullable(),
  status: z.enum(REORDER_STATUSES),
  version: z.number().int(),
  createdAt: When,
  updatedAt: When,
});

const reorderOut = (r: Reorder): z.infer<typeof ReorderDto> => {
  const schedule = scheduleOf(r);
  return {
    id: r.id,
    name: r.name,
    buyerOrgId: r.buyerOrgId,
    lines: r.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
    schedule: {
      cadence: schedule.cadence,
      everyWeeks: schedule.cadence === 'weeks' ? schedule.everyWeeks : null,
      dayOfMonth: schedule.cadence === 'monthly' ? schedule.dayOfMonth : null,
    },
    city: r.city,
    pincode: r.pincode,
    nextOn: r.nextOn,
    lastOfferedOn: r.lastOfferedOn,
    status: r.status,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
};

const money = (paise: bigint | null) => (paise === null ? null : String(paise));
export const PricedReorderDto = z.object({
  reorder: ReorderDto,
  /** Each line priced now at its place for its business (the buy box, the tier): E3. */
  lines: z.array(
    z.object({
      variantId: z.string(),
      quantity: z.number().int(),
      offerId: z.string().nullable(),
      sellerOrgId: z.string().nullable(),
      sku: z.string().nullable(),
      title: z.string().nullable(),
      /** The offer's unit price before GST and the tier. */
      unitPricePaise: Paise.nullable(),
      tierDiscountBps: z.number().int(),
      taxablePaise: Paise.nullable(),
      gstPaise: Paise.nullable(),
      totalPaise: Paise.nullable(),
      /** Why it cannot be bought now (`not_offered`, or the cart's line problem); null if it can. */
      problem: z.string().nullable(),
    }),
  ),
  /** The lines that can be bought, with GST; no freight (the cart quotes it for a site). */
  totals: z.object({ taxablePaise: Paise, gstPaise: Paise, goodsPaise: Paise }),
  available: z.number().int(),
  unavailable: z.number().int(),
});

const pricedOut = (r: Reorder, p: PricedReorder): z.infer<typeof PricedReorderDto> => ({
  reorder: reorderOut(r),
  lines: p.lines.map((l) => ({
    variantId: l.variantId,
    quantity: l.quantity,
    offerId: l.offerId,
    sellerOrgId: l.sellerOrgId,
    sku: l.sku,
    title: l.title,
    unitPricePaise: money(l.unitPricePaise),
    tierDiscountBps: l.tierDiscountBps,
    taxablePaise: money(l.taxablePaise),
    gstPaise: money(l.gstPaise),
    totalPaise: money(l.totalPaise),
    problem: l.problem,
  })),
  totals: {
    taxablePaise: String(p.taxablePaise),
    gstPaise: String(p.gstPaise),
    goodsPaise: String(p.goodsPaise),
  },
  available: p.available,
  unavailable: p.unavailable,
});

export interface TradeRouteDeps {
  checkouts: Checkouts;
  orders: Orders;
  labels: CheckoutLabelsService;
  statements: TradeStatements;
  reorders: Reorders;
  pickups: CounterPickups;
  views: MarketplaceViews;
}

export function registerTradeRoutes(app: ZodApp, deps: TradeRouteDeps): void {
  const { checkouts, labels, statements, reorders, pickups, views } = deps;

  app.put(
    '/v1/checkouts/:id/labels',
    {
      config: USER,
      schema: {
        operationId: 'setMyCheckoutLabels',
        tags,
        params: CheckoutParams,
        /** E1: the buyer's own words, each at most 60; null (or empty) clears one. */
        body: z.object({ clientLabel: Label, projectLabel: Label }),
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const row = await labels.set(actor.id, request.params.id, request.body, actor);
      return views.checkoutOut(row, await checkouts.ordersOf(row.id), true);
    },
  );

  app.get(
    '/v1/orgs/:orgId/trade-statement',
    {
      config: OWNER,
      schema: {
        operationId: 'tradeStatement',
        tags,
        params: OrgParams,
        querystring: z.object({ month: Month }),
        response: { 200: TradeStatementDto },
      },
    },
    async (request) =>
      statementOut(await statements.statement(request.params.orgId, request.query.month)),
  );

  app.post(
    '/v1/orgs/:orgId/trade-statement/document',
    {
      config: OWNER,
      schema: {
        operationId: 'requestTradeStatementDocument',
        tags,
        params: OrgParams,
        body: z.object({ month: Month }),
        /** The PDF's media id: `GET /v1/media/:mediaId` gives its link once rendered. */
        response: { 201: z.object({ mediaId: z.string() }) },
      },
    },
    async (request, reply) =>
      reply.code(201).send({
        mediaId: await statements.document(
          request.params.orgId,
          request.body.month,
          actorOf(request),
        ),
      }),
  );

  app.get(
    '/v1/reorders',
    {
      config: USER,
      schema: {
        operationId: 'myReorders',
        tags,
        response: { 200: z.object({ reorders: z.array(ReorderDto) }) },
      },
    },
    async (request) => ({
      reorders: (await reorders.list(actorOf(request).id)).map(reorderOut),
    }),
  );

  app.post(
    '/v1/reorders',
    {
      config: USER,
      schema: {
        operationId: 'createMyReorder',
        tags,
        /**
         * E3: from `lines`, or from the cart's goods with `fromCart`; for `buyerOrgId` (a business
         * the customer belongs to; the cart's buyer from the cart when left out). 409
         * `REORDER_LIMIT` past 20 live.
         */
        body: z
          .object({
            name: ReorderName,
            lines: z.array(ReorderLineBody).min(1).max(REORDER_LINES_CEILING).optional(),
            fromCart: z.boolean().optional(),
            schedule: ScheduleBody,
            city: City,
            pincode: Pincode.nullable().optional(),
            buyerOrgId: Id('org').nullable().optional(),
          })
          .refine((b) => (b.lines !== undefined) !== (b.fromCart === true), {
            message: 'Give the lines, or make it from the cart.',
          }),
        response: { 201: ReorderDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const row = await reorders.create(
        actor.id,
        { ...request.body, pincode: request.body.pincode ?? null },
        memberOrgIds(request),
        actor,
      );
      return reply.code(201).send(reorderOut(row));
    },
  );

  app.get(
    '/v1/reorders/:id',
    {
      config: USER,
      schema: {
        operationId: 'myReorder',
        tags,
        params: ReorderParams,
        response: { 200: ReorderDto },
      },
    },
    async (request) =>
      reorderOut(await reorders.ofCustomer(actorOf(request).id, request.params.id)),
  );

  app.put(
    '/v1/reorders/:id',
    {
      config: USER,
      schema: {
        operationId: 'changeMyReorder',
        tags,
        params: ReorderParams,
        /** Any of these; `status` pauses it or takes it up again (§3). */
        body: z.object({
          name: ReorderName.optional(),
          lines: z.array(ReorderLineBody).min(1).max(REORDER_LINES_CEILING).optional(),
          schedule: ScheduleBody.optional(),
          city: City.optional(),
          pincode: Pincode.nullable().optional(),
          status: z.enum(['active', 'paused']).optional(),
        }),
        response: { 200: ReorderDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return reorderOut(await reorders.change(actor.id, request.params.id, request.body, actor));
    },
  );

  app.delete(
    '/v1/reorders/:id',
    {
      config: USER,
      schema: {
        operationId: 'endMyReorder',
        tags,
        params: ReorderParams,
        /** §3: ended, never offered again; the row stays in the list. */
        response: { 200: ReorderDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return reorderOut(await reorders.end(actor.id, request.params.id, actor));
    },
  );

  app.get(
    '/v1/reorders/:id/priced',
    {
      config: USER,
      schema: {
        operationId: 'myReorderPriced',
        tags,
        params: ReorderParams,
        response: { 200: PricedReorderDto },
      },
    },
    async (request) => {
      const row = await reorders.ofCustomer(actorOf(request).id, request.params.id);
      reorders.assertMember(row, memberOrgIds(request));
      return pricedOut(row, await reorders.priced(row));
    },
  );

  app.post(
    '/v1/reorders/:id/cart',
    {
      config: USER,
      schema: {
        operationId: 'cartMyReorder',
        tags,
        params: ReorderParams,
        /** E3: its lines set in the cart (as a BOQ's); refusals keep the cart's codes. Nothing is paid. */
        response: {
          200: z.object({
            added: z.array(z.object({ variantId: z.string(), quantity: z.number().int() })),
            skipped: z.array(z.object({ variantId: z.string(), code: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return reorders.toCart(actor.id, request.params.id, memberOrgIds(request), actor);
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/pickup-code',
    {
      config: USER,
      schema: {
        operationId: 'newMyPickupCode',
        tags,
        params: CheckoutParams.extend({ orderId: Id('mto') }),
        /**
         * E4: a new code for a pickup waiting at the store, shown once (at most five per order);
         * the earlier one stops working. 409 `PICKUP_CODE_LIMIT` after five.
         */
        response: { 200: z.object({ code: z.string(), issuesLeft: z.number().int() }) },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await checkouts.ofCustomer(actor.id, request.params.id);
      const order = await deps.orders.ofCustomer(actor.id, request.params.orderId, 'marketplace');
      if (order.checkoutId !== request.params.id) {
        throw new AppError('NOT_FOUND', 404, 'No such order.');
      }
      const code = await pickups.newCode(order, actor);
      const after = await deps.orders.get(order.id);
      return { code, issuesLeft: counterPickupView(after).issuesLeft };
    },
  );
}
