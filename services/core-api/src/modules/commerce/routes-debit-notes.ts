// A price increase on an invoiced seller order over HTTP (docs/design/gst-documents.md §3, §4;
// FG-05). The seller proposes and withdraws through Seller Hub's order permissions, organisation-
// scoped (another seller's order looks absent); the checkout's own customer reads, pays or
// declines (another's is 404); Ops read an order's increases.
import { IdempotencyHeaders, Paise, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { placeAllowedOf } from '../cities';
import type { Checkouts } from './checkouts';
import { DEBIT_NOTE_STATUSES, MAX_DEBIT_LINES } from './debit-note-rules';
import { actorOf, Id, When } from './dto';
import type { OrderDebitNotes } from './order-debit-notes';
import type { Orders } from './orders';
import type { MaterialsOrder } from './schema';
import type { OrderDebitNote } from './schema-debit-notes';
import type { SellerOrders } from './seller-orders';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const STAFF_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
/** FG-12 (M5): clearing a stuck note moves the buyer's money: Ops who decide order claims. */
const STAFF_CLEAR = { auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const SellerParams = z.object({ orgId: Id('org'), id: Id('mto') });
const SellerNoteParams = SellerParams.extend({ noteId: Id('odn') });
const BuyerParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const BuyerNoteParams = BuyerParams.extend({ noteId: Id('odn') });

export const DebitNoteDto = z.object({
  id: z.string(),
  orderId: z.string(),
  status: z
    .enum(DEBIT_NOTE_STATUSES)
    .describe(
      'proposed: the buyer has not paid; accepted: a payment is open; paid: in the hold, its debit note not yet issued; issued; declined; withdrawn; lapsed: the order ended first; voided: stuck paid, its money returned to the buyer by Ops (FG-12)',
    ),
  reason: z.string(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      description: z.string(),
      /** Further quantity; "0" when only the price rose. */
      quantity: z.string(),
      unit: z.string(),
      taxablePaise: Paise,
      gstPaise: Paise,
    }),
  ),
  /** What the buyer pays into the order's hold: the lines' taxable value and GST. */
  amountPaise: Paise,
  proposedAt: When,
  /** The open payment's end, while the buyer pays. */
  payBy: When.nullable(),
  paidAt: When.nullable(),
  decidedAt: When.nullable(),
  /** The debit note Payments issued, once issued. */
  debitNote: z.object({ invoiceId: z.string(), number: z.string() }).nullable(),
  issuedAt: When.nullable(),
  /**
   * FG-12 (money-edges.md M5): Ops cleared a note stuck paid, issuing or voiding it, and why; a
   * voided note's refund at Payments. Null otherwise.
   */
  cleared: z.object({ at: When, reason: z.string(), refundId: z.string().nullable() }).nullable(),
});
const DebitNotesDto = z.object({ debitNotes: z.array(DebitNoteDto) });
const OneDto = z.object({ debitNote: DebitNoteDto });

const ProposeBody = z.object({
  reason: z.string().trim().min(3).max(200),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        quantity: z
          .string()
          .regex(/^\d{1,7}(\.\d{1,3})?$/)
          .default('0'),
        /** The further taxable value; its GST is worked out at the line's rate. */
        taxablePaise: Paise,
      }),
    )
    .min(1)
    .max(MAX_DEBIT_LINES),
});

export function debitNoteOut(
  order: MaterialsOrder,
  n: OrderDebitNote,
): z.infer<typeof DebitNoteDto> {
  return {
    id: n.id,
    orderId: n.orderId,
    status: n.status,
    reason: n.reason,
    lines: n.lines.map((l) => {
      const line = order.lines.find((o) => o.lineNo === l.lineNo);
      return {
        lineNo: l.lineNo,
        description: line?.description ?? '',
        quantity: l.quantity,
        unit: line?.unit ?? '',
        taxablePaise: l.taxablePaise,
        gstPaise: l.gstPaise,
      };
    }),
    amountPaise: String(n.amountPaise),
    proposedAt: n.proposedAt.toISOString(),
    payBy: n.status === 'accepted' ? (n.intentExpiresAt?.toISOString() ?? null) : null,
    paidAt: n.paidAt?.toISOString() ?? null,
    decidedAt: n.decidedAt?.toISOString() ?? null,
    debitNote: n.invoiceId && n.number ? { invoiceId: n.invoiceId, number: n.number } : null,
    issuedAt: n.issuedAt?.toISOString() ?? null,
    cleared:
      n.clearedAt && n.clearReason
        ? { at: n.clearedAt.toISOString(), reason: n.clearReason, refundId: n.voidRefundId }
        : null,
  };
}

export function registerDebitNoteRoutes(
  app: ZodApp,
  deps: {
    debitNotes: OrderDebitNotes;
    orders: Pick<Orders, 'ofKind'>;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
  },
): void {
  const { debitNotes, orders, sellerOrders, checkouts } = deps;
  const listOf = async (order: MaterialsOrder) => ({
    debitNotes: (await debitNotes.forOrder(order.id)).map((n) => debitNoteOut(order, n)),
  });

  // ---- The seller ----
  const sellerOrder = (params: { orgId: string; id: string }) =>
    sellerOrders.ofSeller(params.orgId, params.id);

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/debit-notes',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderDebitNotes',
        tags,
        params: SellerParams,
        response: { 200: DebitNotesDto },
      },
    },
    async (request) => listOf(await sellerOrder(request.params)),
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/debit-notes',
    {
      config: SELLER_MANAGE,
      schema: {
        operationId: 'proposeSellerOrderDebitNote',
        tags,
        params: SellerParams,
        /** 409 `ORDER_INVALID_STATE`, `DEBIT_NOTE_OPEN`, `BALANCE_DUE`; 422 `DEBIT_NOTE_INVALID`. */
        body: ProposeBody,
        response: { 201: OneDto },
      },
    },
    async (request, reply) => {
      const order = await sellerOrder(request.params);
      const note = await debitNotes.propose(
        order,
        {
          reason: request.body.reason,
          lines: request.body.lines.map((l) => ({ ...l, taxablePaise: BigInt(l.taxablePaise) })),
        },
        actorOf(request),
      );
      return reply.code(201).send({ debitNote: debitNoteOut(order, note) });
    },
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/debit-notes/:noteId/withdraw',
    {
      config: SELLER_MANAGE,
      schema: {
        operationId: 'withdrawSellerOrderDebitNote',
        tags,
        params: SellerNoteParams,
        /** 409 `DEBIT_NOTE_INVALID_STATE` once the buyer is paying. */
        response: { 200: OneDto },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      const note = await debitNotes.withdraw(order, request.params.noteId, actorOf(request));
      return { debitNote: debitNoteOut(order, note) };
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

  app.get(
    '/v1/checkouts/:id/orders/:orderId/debit-notes',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderDebitNotes',
        tags,
        params: BuyerParams,
        response: { 200: DebitNotesDto },
      },
    },
    async (request) => listOf(await buyerOrder(actorOf(request).id, request.params)),
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/debit-notes/:noteId/pay',
    {
      config: USER,
      schema: {
        operationId: 'payMyCheckoutOrderDebitNote',
        tags,
        headers: IdempotencyHeaders,
        params: BuyerNoteParams,
        /** 409 `DEBIT_NOTE_INVALID_STATE`, `DEBIT_NOTE_PROCESSING`, `DEBIT_NOTE_NOT_PAYABLE`. */
        response: {
          200: z.object({
            intentId: z.string(),
            amountPaise: Paise,
            expiresAt: When,
            /** What the payment page needs, from the aggregator through Payments. */
            payment: z.record(z.string(), z.unknown()),
          }),
        },
      },
    },
    // Opened or replayed; the attempt's own key is the note's, so the header only marks it.
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      const opened = await debitNotes.pay(order, request.params.noteId, actor);
      return {
        intentId: opened.intentId,
        amountPaise: String(opened.amountPaise),
        expiresAt: opened.expiresAt.toISOString(),
        payment: opened.payment,
      };
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/debit-notes/:noteId/decline',
    {
      config: USER,
      schema: {
        operationId: 'declineMyCheckoutOrderDebitNote',
        tags,
        params: BuyerNoteParams,
        /** 409 `DEBIT_NOTE_INVALID_STATE` once a payment is open. */
        response: { 200: OneDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      const note = await debitNotes.decline(order, request.params.noteId, actor);
      return { debitNote: debitNoteOut(order, note) };
    },
  );

  // ---- Ops ----
  app.get(
    '/admin/seller-orders/:id/debit-notes',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminSellerOrderDebitNotes',
        tags,
        params: z.object({ id: Id('mto') }),
        response: { 200: DebitNotesDto },
      },
    },
    async (request) => {
      const order = await orders.ofKind(request.params.id, 'marketplace');
      // Staff scoped to cities see only theirs (cities.md C7).
      const mine = placeAllowedOf(request);
      if (mine && !mine({ city: order.city, pincode: order.pincode })) {
        throw new AppError('NOT_FOUND', 404, 'No such order.');
      }
      return listOf(order);
    },
  );

  app.post(
    '/admin/seller-orders/:id/debit-notes/:noteId/clear',
    {
      config: STAFF_CLEAR,
      schema: {
        operationId: 'adminClearDebitNote',
        summary: 'Clear a price increase stuck paid: issue its debit note now, or void it',
        tags,
        params: z.object({ id: Id('mto'), noteId: Id('odn') }),
        body: z.object({
          action: z.enum(['issue', 'void']),
          reason: z.string().trim().min(3).max(500),
        }),
        response: { 200: z.object({ debitNote: DebitNoteDto }) },
      },
    },
    async (request) => {
      const order = await orders.ofKind(request.params.id, 'marketplace');
      const mine = placeAllowedOf(request);
      if (mine && !mine({ city: order.city, pincode: order.pincode })) {
        throw new AppError('NOT_FOUND', 404, 'No such order.');
      }
      const note = await debitNotes.clear(
        order,
        request.params.noteId,
        request.body,
        actorOf(request),
      );
      return { debitNote: debitNoteOut(order, note) };
    },
  );
}
