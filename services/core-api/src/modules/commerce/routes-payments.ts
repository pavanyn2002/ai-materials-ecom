// A seller order's payment and payout over HTTP (docs/design/payment-visibility.md §4; plan
// TD-12). The buyer reads their own checkout's order; the supplier's owners read their own order
// (`org:money:read`, as Seller Hub's payouts); Ops read both with the latest check, check again
// (`commerce:manage`) and decide what a supplier owes back (`commerce:claims:resolve`). Another
// buyer's, seller's or city's order is absent (404). Nothing here moves money.
import { IsoDate, Paise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import { BALANCE_DUE_RULES, BALANCE_STATES } from './deposit-rules';
import { actorOf, Id, When } from './dto';
import type { Orders } from './orders';
import { FINDING_CODES } from './payment-check-rules';
import { RECHECKS_PER_HOUR } from './payment-settings';
import {
  BUYER_EVENTS,
  BUYER_PAYMENT_STATES,
  DISPUTE_REASONS,
  PAYOUT_VIEW_STATES,
  REFUND_VIEW_STATES,
  RETURNED_AS,
  SUPPLIER_PAYOUT_STATES,
} from './payment-status-rules';
import { TransferCreditDto, transferCreditOut } from './routes-checkout-transfer';
import type {
  BuyerPaymentView,
  PaymentDocument,
  PaymentVisibility,
  SupplierPayoutView,
} from './payment-visibility';
import { RECOVERY_DECISIONS, type PayoutRecoveries } from './payout-recoveries';
import { RECOVERY_STATUSES, type PaymentCheckRow, type PayoutRecovery } from './schema-payments';
import type { SellerOrders } from './seller-orders';
import type { OrderCredit } from './supplier-credit-accounts';
import { STANDINGS } from './supplier-credit-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const MONEY = { auth: { permission: 'org:money:read', orgScoped: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const CLAIMS = { auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const CheckoutOrderParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const SellerParams = z.object({ orgId: Id('org'), id: Id('mto') });
const OpsParams = z.object({ id: Id('mto') });
const RecoveryParams = OpsParams.extend({ recoveryId: Id('prc') });

const DocumentDto = z.object({
  id: z.string(),
  number: z.string(),
  /** supply (the goods invoice), credit_note, platform_fee (the buyer's freight) or commission. */
  kind: z.string(),
  totalPaise: Paise,
  issuedAt: When,
  documentMediaId: z.string().nullable(),
});

/** partial-payments.md D11 (TD-16): an order's balance as its buyer sees it. */
export const OrderBalanceDto = z.object({
  percentBps: z.number().int(),
  depositPaise: Paise,
  balancePaise: Paise,
  dueRule: z.enum(BALANCE_DUE_RULES),
  /** The day it is owed by; null while what it counts from (delivery) has not happened. */
  dueAt: When.nullable(),
  state: z.enum(BALANCE_STATES),
  /** It may be paid now (`POST …/balance/pay`). */
  payable: z.boolean(),
  paidAt: When.nullable(),
});

/**
 * supplier-credit.md §4 (TD-17): an order on the supplier's own credit. Nothing is collected by
 * the platform: the buyer pays the supplier directly, and the supplier records it.
 */
const OrderCreditDto = z.object({
  accountId: z.string(),
  amountPaise: Paise,
  paidPaise: Paise,
  reversedPaise: Paise,
  /** What is still owed to the supplier on this order. */
  owedPaise: Paise,
  standing: z.enum(STANDINGS),
  deliveredOn: IsoDate.nullable(),
  /** Its due day; null until the order is delivered in full (D8). */
  dueOn: IsoDate.nullable(),
});

const orderCreditOut = (c: OrderCredit | null): z.infer<typeof OrderCreditDto> | null =>
  c
    ? {
        accountId: c.accountId,
        amountPaise: String(c.entry.amountPaise),
        paidPaise: String(c.entry.paidPaise),
        reversedPaise: String(c.entry.reversedPaise),
        owedPaise: String(c.entry.owedPaise),
        standing: c.entry.standing,
        deliveredOn: c.entry.deliveredOn,
        dueOn: c.entry.dueOn,
      }
    : null;

export const BuyerPaymentDto = z.object({
  orderId: z.string(),
  checkoutId: z.string(),
  state: z.enum(BUYER_PAYMENT_STATES),
  /** The checkout's payment, as the aggregator's receipt names it. */
  paymentRef: z.string(),
  /** How it is paid: the aggregator's checkout, a lender, or a bank transfer (TD-13). */
  method: z.enum(['checkout', 'trade_credit', 'bank_transfer', 'supplier_credit']),
  /** While it waits for payment: when its time to pay (a transfer's account) ends. */
  payBy: When.nullable(),
  /** What this seller's part costs the buyer: goods, freight and their GST, less promotions. */
  orderPaise: Paise,
  paidPaise: Paise,
  refundPendingPaise: Paise,
  refundedPaise: Paise,
  /** Still to pay: the whole while the checkout waits, then the balance while it is owed. */
  outstandingPaise: Paise,
  /** TD-16 (D11): the buyer's money applied to this order and not returned or being returned. */
  allocatedPaise: Paise,
  /** TD-16: received, not applied to the order, and not yet back with the buyer. */
  unappliedPaise: Paise,
  /** TD-16: what could still go back to the buyer's sources; nothing once the supplier is paid. */
  refundablePaise: Paise,
  /** TD-16: the order's balance; null when it was placed without a deposit. */
  balance: OrderBalanceDto.nullable(),
  /** TD-17: on the supplier's own credit: what is owed to the supplier and when; else null. */
  supplierCredit: OrderCreditDto.nullable(),
  /** Approved extra charges not yet collected, before GST. */
  extrasPaise: Paise,
  /** A second payment of the buyer's returned to them: not the order's own refund (review 4). */
  duplicatePaise: Paise,
  refunds: z.array(
    z.object({
      ref: z.string(),
      source: z.enum(['hold', 'excess_payment', 'platform', 'waiting']),
      status: z.enum(REFUND_VIEW_STATES),
      amountPaise: Paise,
      requestedAt: When,
      settledAt: When.nullable(),
      /** A payment Payments returned: why (short, excess, late, duplicate, other; TD-13). */
      returnedAs: z.enum(RETURNED_AS).nullable(),
    }),
  ),
  timeline: z.array(
    z.object({
      event: z.enum(BUYER_EVENTS),
      at: When,
      amountPaise: Paise.nullable(),
      ref: z.string().nullable(),
    }),
  ),
  documents: z.array(DocumentDto),
});

const RecoveryDto = z.object({
  id: z.string(),
  returnId: z.string(),
  amountPaise: Paise,
  status: z.enum(RECOVERY_STATUSES),
  reference: z.string().nullable(),
  openedAt: When,
  decidedAt: When.nullable(),
  /**
   * FG-12 (money-edges.md M2): Payments' set-off: the buyer refunded from the platform's money,
   * recovered from the supplier's next payouts. Null while none is open.
   */
  setOffId: z.string().nullable(),
});

export const SupplierPayoutDto = z.object({
  orderId: z.string(),
  state: z.enum(SUPPLIER_PAYOUT_STATES),
  goodsPaise: Paise,
  refundedPaise: Paise,
  heldPaise: Paise,
  payoutPendingPaise: Paise,
  paidPaise: Paise,
  owedBackPaise: Paise,
  /** TD-17: on the supplier's own credit: paid to the supplier by the buyer, never paid out. */
  supplierCredit: OrderCreditDto.nullable(),
  /** TD-16 (D11): what the buyer still owes on it and by when; null without a deposit. */
  balance: OrderBalanceDto.pick({
    balancePaise: true,
    dueRule: true,
    dueAt: true,
    state: true,
    paidAt: true,
  }).nullable(),
  paidAt: When.nullable(),
  deliveredAt: When.nullable(),
  releaseAt: When.nullable(),
  releasedAt: When.nullable(),
  reasons: z.array(z.object({ reason: z.enum(DISPUTE_REASONS), since: When })),
  /** False when the buying business keeps the reason to itself (only `disputed` shows). */
  reasonsShown: z.boolean(),
  disputedLines: z.array(
    z.object({
      lineNo: z.number().int(),
      held: z.number().int(),
      short: z.number().int(),
      damaged: z.number().int(),
      rejected: z.number().int(),
    }),
  ),
  payouts: z.array(
    z.object({
      id: z.string(),
      status: z.enum(PAYOUT_VIEW_STATES),
      /** It waits for the supplier's bank account to be ready. */
      waiting: z.boolean(),
      amountPaise: Paise,
      createdAt: When.nullable(),
      sentAt: When.nullable(),
      paidAt: When.nullable(),
      bankRef: z.string().nullable(),
      /** FG-12 (M3): the bank's UTR of the credit, where reported. */
      utr: z.string().nullable(),
    }),
  ),
  recoveries: z.array(RecoveryDto),
  /** FG-12 (money-edges.md M1): accepted goods paid out while the rest waited, oldest first. */
  partReleases: z.array(
    z.object({
      seq: z.number().int(),
      status: z
        .enum(['asked', 'released', 'refused'])
        .describe('asked: being paid out at Payments; released: paid out'),
      releasedPaise: Paise,
      releasedAt: When.nullable(),
      lines: z.array(z.object({ lineNo: z.number().int(), quantity: z.number().int() })),
    }),
  ),
  documents: z.array(DocumentDto),
});

const FindingDto = z.object({
  code: z.enum(FINDING_CODES),
  since: When,
  ref: z.string().nullable(),
});

export const OpsPaymentsDto = z.object({
  buyer: BuyerPaymentDto,
  supplier: SupplierPayoutDto,
  check: z
    .object({
      checkedAt: When,
      cleanAt: When.nullable(),
      findings: z.array(FindingDto),
      recovered: z.number().int(),
    })
    .nullable(),
  /** The order's open `payment_mismatch` exception in Ops' workspace. */
  exceptionId: z.string().nullable(),
  recoveries: z.array(
    RecoveryDto.extend({
      note: z.string().nullable(),
      decidedBy: z.string().nullable(),
    }),
  ),
  /** TD-13 (material-bank-transfer.md T12): a bank-transfer checkout's credits; else null. */
  transfer: z.object({ credits: z.array(TransferCreditDto) }).nullable(),
  /** TD-16 (D11): the payments that funded the order's hold, oldest first. */
  holdPayments: z.array(
    z.object({
      intentId: z.string(),
      kind: z.enum(['first', 'top_up']),
      amountPaise: Paise,
      capturedAt: When.nullable(),
      refundedPaise: Paise,
    }),
  ),
});

const DecisionBody = z.object({
  decision: z.enum(RECOVERY_DECISIONS),
  /** Needed to call it recovered: a bank transfer's reference, a deduction agreed. */
  reference: z.string().trim().min(3).max(100).nullish(),
  note: z.string().trim().min(3).max(500),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

const documentOut = (d: PaymentDocument): z.infer<typeof DocumentDto> => ({
  id: d.id,
  number: d.number,
  kind: d.kind,
  totalPaise: String(d.totalPaise),
  issuedAt: d.issuedAt.toISOString(),
  documentMediaId: d.documentMediaId,
});

const recoveryOut = (r: PayoutRecovery): z.infer<typeof RecoveryDto> => ({
  id: r.id,
  returnId: r.returnId,
  amountPaise: String(r.amountPaise),
  status: r.status,
  reference: r.reference,
  openedAt: r.openedAt.toISOString(),
  decidedAt: iso(r.decidedAt),
  setOffId: r.setOffId,
});

export const buyerPaymentOut = (v: BuyerPaymentView): z.infer<typeof BuyerPaymentDto> => ({
  orderId: v.orderId,
  checkoutId: v.checkoutId,
  state: v.state,
  paymentRef: v.paymentRef,
  method: v.method,
  payBy: iso(v.payBy),
  orderPaise: String(v.orderPaise),
  paidPaise: String(v.paidPaise),
  refundPendingPaise: String(v.refundPendingPaise),
  refundedPaise: String(v.refundedPaise),
  outstandingPaise: String(v.outstandingPaise),
  allocatedPaise: String(v.allocatedPaise),
  unappliedPaise: String(v.unappliedPaise),
  refundablePaise: String(v.refundablePaise),
  supplierCredit: orderCreditOut(v.supplierCredit),
  balance: v.balance
    ? {
        percentBps: v.balance.percentBps,
        depositPaise: String(v.balance.depositPaise),
        balancePaise: String(v.balance.balancePaise),
        dueRule: v.balance.dueRule,
        dueAt: iso(v.balance.dueAt),
        state: v.balance.state,
        payable: v.balance.payable,
        paidAt: iso(v.balance.paidAt),
      }
    : null,
  extrasPaise: String(v.extrasPaise),
  duplicatePaise: String(v.duplicatePaise),
  refunds: v.refunds.map((r) => ({
    ref: r.ref,
    source: r.source,
    status: r.status,
    amountPaise: String(r.amountPaise),
    requestedAt: r.requestedAt.toISOString(),
    settledAt: iso(r.settledAt),
    returnedAs: r.returnedAs,
  })),
  timeline: v.timeline.map((e) => ({
    event: e.event,
    at: e.at.toISOString(),
    amountPaise: e.amountPaise === null ? null : String(e.amountPaise),
    ref: e.ref,
  })),
  documents: v.documents.map(documentOut),
});

export const supplierPayoutOut = (v: SupplierPayoutView): z.infer<typeof SupplierPayoutDto> => ({
  orderId: v.orderId,
  state: v.state,
  goodsPaise: String(v.goodsPaise),
  refundedPaise: String(v.refundedPaise),
  heldPaise: String(v.heldPaise),
  payoutPendingPaise: String(v.payoutPendingPaise),
  paidPaise: String(v.paidPaise),
  owedBackPaise: String(v.owedBackPaise),
  supplierCredit: orderCreditOut(v.supplierCredit),
  balance: v.balance
    ? {
        balancePaise: String(v.balance.balancePaise),
        dueRule: v.balance.dueRule,
        dueAt: iso(v.balance.dueAt),
        state: v.balance.state,
        paidAt: iso(v.balance.paidAt),
      }
    : null,
  paidAt: iso(v.paidAt),
  deliveredAt: iso(v.deliveredAt),
  releaseAt: iso(v.releaseAt),
  releasedAt: iso(v.releasedAt),
  reasons: v.reasons.map((r) => ({ reason: r.reason, since: r.since.toISOString() })),
  reasonsShown: v.reasonsShown,
  disputedLines: v.disputedLines,
  payouts: v.payouts.map((p) => ({
    id: p.id,
    status: p.status,
    waiting: p.waiting,
    amountPaise: String(p.amountPaise),
    createdAt: iso(p.createdAt),
    sentAt: iso(p.sentAt),
    paidAt: iso(p.paidAt),
    bankRef: p.bankRef,
    utr: p.utr,
  })),
  recoveries: v.recoveries.map(recoveryOut),
  partReleases: v.partReleases.map((p) => ({
    seq: p.seq,
    status: p.status,
    releasedPaise: String(p.releasedPaise),
    releasedAt: iso(p.releasedAt),
    lines: p.lines,
  })),
  documents: v.documents.map(documentOut),
});

const checkOut = (row: PaymentCheckRow | null) =>
  row
    ? {
        checkedAt: row.checkedAt.toISOString(),
        cleanAt: iso(row.cleanAt),
        findings: row.findings.map((f) => ({ code: f.code, since: f.since, ref: f.ref })),
        recovered: row.recovered,
      }
    : null;

export interface PaymentRouteDeps {
  orders: Orders;
  checkouts: Checkouts;
  sellerOrders: SellerOrders;
  payments: PaymentVisibility;
  recoveries: PayoutRecoveries;
  settings: SettingsReader;
}

export function registerPaymentRoutes(app: ZodApp, deps: PaymentRouteDeps): void {
  const { orders, checkouts, sellerOrders, payments, recoveries, settings } = deps;
  /** A staff member's checks and decisions an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(RECHECKS_PER_HOUR),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `payment-checks:${principal.userId}` : request.ip;
    },
  };

  /** The signed-in customer's own order of their own checkout; anyone else's is absent. */
  async function customerOrder(customerId: string, params: { id: string; orderId: string }) {
    await checkouts.ofCustomer(customerId, params.id);
    const order = await orders.ofCustomer(customerId, params.orderId, 'marketplace');
    if (order.checkoutId !== params.id) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }

  const opsOrder = (id: string) => orders.ofKind(id, 'marketplace');

  async function opsView(id: string): Promise<z.infer<typeof OpsPaymentsDto>> {
    const order = await opsOrder(id);
    const view = await payments.opsView(order);
    const owed = view.supplier.recoveries;
    return {
      buyer: buyerPaymentOut(view.buyer),
      supplier: supplierPayoutOut(view.supplier),
      check: checkOut(view.check),
      exceptionId: view.exceptionId,
      recoveries: owed.map((r) => ({ ...recoveryOut(r), note: r.note, decidedBy: r.decidedBy })),
      transfer: view.transfer ? { credits: view.transfer.credits.map(transferCreditOut) } : null,
      holdPayments: view.holdPayments.map((p) => ({
        intentId: p.intentId,
        kind: p.kind,
        amountPaise: String(p.amountPaise),
        capturedAt: iso(p.capturedAt),
        refundedPaise: String(p.refundedPaise),
      })),
    };
  }

  app.get(
    '/v1/checkouts/:id/orders/:orderId/payment',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderPayment',
        tags,
        params: CheckoutOrderParams,
        response: { 200: BuyerPaymentDto },
      },
    },
    async (request) =>
      buyerPaymentOut(
        await payments.buyerView(await customerOrder(actorOf(request).id, request.params)),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/payout',
    {
      config: MONEY,
      schema: {
        operationId: 'sellerOrderPayout',
        tags,
        params: SellerParams,
        response: { 200: SupplierPayoutDto },
      },
    },
    async (request) => {
      const order = await sellerOrders.ofSeller(request.params.orgId, request.params.id);
      return supplierPayoutOut(await payments.supplierView(order));
    },
  );

  app.get(
    '/admin/seller-orders/:id/payments',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrderPayments',
        tags,
        params: OpsParams,
        response: { 200: OpsPaymentsDto },
      },
    },
    async (request) => opsView(request.params.id),
  );

  app.post(
    '/admin/seller-orders/:id/payments/check',
    {
      config: { ...MANAGE, rateLimit },
      schema: {
        operationId: 'adminCheckSellerOrderPayments',
        tags,
        params: OpsParams,
        response: { 200: OpsPaymentsDto },
      },
    },
    async (request) => {
      const order = await opsOrder(request.params.id);
      await payments.check(order, actorOf(request));
      return opsView(order.id);
    },
  );

  app.post(
    '/admin/seller-orders/:id/recoveries/:recoveryId/decision',
    {
      config: { ...CLAIMS, rateLimit },
      schema: {
        operationId: 'adminDecideSellerOrderRecovery',
        tags,
        params: RecoveryParams,
        body: DecisionBody,
        response: { 200: OpsPaymentsDto },
      },
    },
    async (request) => {
      const order = await opsOrder(request.params.id);
      await recoveries.decide(order.id, request.params.recoveryId, request.body, actorOf(request));
      return opsView(order.id);
    },
  );
}
