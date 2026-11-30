// Payment intents, holds, refunds and disputes (payments-ledger.md §6). Creating endpoints take
// an Idempotency-Key; dispute set/clear are naturally idempotent.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, idSchema, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import type { EarnService } from '../holds/earn';
import { CLEAR_ANY_DISPUTE, type HoldDispute, type HoldService } from '../holds/holds';
import { MAX_SHARES, type IntentService } from '../holds/intents';
import { CREDIT_OUTCOMES } from '../holds/transfer-credits';
import type { RefundService } from '../holds/refunds';
import type { TopUpService } from '../holds/top-ups';
import {
  actor,
  assertCanRead,
  HoldDto,
  holdOut,
  Id,
  IdempotencyHeaders,
  IntentDto,
  intentOut,
  PaiseInput,
  PaiseOrZero,
  RefundDto,
  refundOut,
  wire,
} from './dto';
import { InvoiceDto, invoiceOut } from './invoices';

export interface HoldRouteDeps {
  intents: IntentService;
  holds: HoldService;
  refunds: RefundService;
  earnings: EarnService;
  topUps: TopUpService;
}

/**
 * `enquiry_booking`: an enquiry line's booking hold (adaptability.md §5.2, R3-22). `inspection`: a
 * project's inspection fee, earned by {Brand} once the inspection is done (inspection-fees.md §4).
 * `design_fee`: a designer's fee milestone (design-fees-escrow.md, TP-03).
 */
const Purpose = z.enum([
  'order',
  'milestone',
  'quick_job',
  'enquiry_booking',
  'inspection',
  'design_fee',
]);
const HoldStatus = z.enum([
  'requested',
  'held',
  'releasing',
  'released',
  'refunding',
  'refunded',
  'void',
]);
const HoldParams = z.object({ holdId: Id });
const RefundParams = z.object({ refundId: Id });
const STAFF_OR_SERVICE = ['staff', 'service'] as const;
const DisputeRef = z.string().min(1).max(64);

/** A credit to a bank transfer's account and its return, if any (material-bank-transfer.md T12). */
const TransferCreditDto = z.object({
  id: z.string(),
  amount: MoneyWire,
  /** What funded the intent's holds; the rest was returned. */
  applied: MoneyWire,
  outcome: z.enum(CREDIT_OUTCOMES),
  receivedAt: z.iso.datetime(),
  /** The sending bank's reference (UTR), where the aggregator gave one (money-edges.md M3). */
  utr: z.string().nullable(),
  refund: RefundDto.nullable(),
});

/**
 * A payment the hold rests on (partial-payments.md D9, D11): the one that funded it, or a later
 * top-up, with what it brought into this hold and what has gone back to it or is on its way.
 */
const HoldPaymentDto = z.object({
  intentId: z.string(),
  kind: z.enum(['first', 'top_up']),
  amount: MoneyWire,
  capturedAt: z.iso.datetime().nullable(),
  refunded: MoneyWire,
});

/** An open dispute: who opened it decides who may clear it (§4.1). */
const DisputeDto = z.object({
  disputeRef: z.string(),
  openedBy: z.string(),
  openedAt: z.iso.datetime(),
});

const disputeOut = (d: HoldDispute): z.infer<typeof DisputeDto> => ({
  disputeRef: d.disputeRef,
  openedBy: d.openedBy,
  openedAt: d.openedAt.toISOString(),
});

/** Services clear their own disputes (`payments:hold:dispute`); staff need Finance's permission. */
function assertCanClearDispute(request: FastifyRequest): void {
  const principal = requirePrincipal(request);
  const needed = principal.kind === 'staff' ? CLEAR_ANY_DISPUTE : 'payments:hold:dispute';
  if (!principal.permissions.includes(needed)) {
    throw new AppError('FORBIDDEN', 403, 'You do not have access to this.', {
      permission: needed,
    });
  }
}

export function registerHoldRoutes(app: ZodApp, deps: HoldRouteDeps): void {
  const { intents, holds, refunds, earnings, topUps } = deps;

  app.post(
    '/v1/payment-intents/:intentId/cancel',
    {
      config: { auth: { permission: 'payments:intent:create', kinds: ['service'] } },
      schema: {
        operationId: 'cancelPaymentIntent',
        tags: ['holds'],
        params: z.object({ intentId: idSchema('pi') }),
        response: { 200: IntentDto },
      },
    },
    // bank-transfers.md §3: a customer switching away from an open bank transfer.
    async (request) => intentOut(await intents.cancel(request.params.intentId)),
  );

  app.post(
    '/v1/payment-intents',
    {
      config: { auth: { permission: 'payments:intent:create', kinds: ['service'] } },
      schema: {
        operationId: 'createPaymentIntent',
        tags: ['holds'],
        headers: IdempotencyHeaders,
        body: z.object({
          customerRef: idSchema('usr'),
          purpose: Purpose,
          purposeRef: z.string().min(1).max(64),
          amountPaise: PaiseInput,
          /**
           * A marketplace checkout (marketplace-orders.md §6): a hold per seller order instead
           * of one, funded by the one capture. A share may carry {Brand}'s contribution for a
           * promotion (promotions.md §5); the shares less their contributions add up to
           * `amountPaise`, what the customer pays.
           */
          shares: z
            .array(
              z.object({
                purposeRef: z.string().min(1).max(64),
                amountPaise: PaiseInput,
                contributionPaise: PaiseOrZero.optional(),
                /** The share's hold's own purpose (an installation, installation.md §6). */
                purpose: Purpose.optional(),
              }),
            )
            .min(1)
            .max(MAX_SHARES)
            .optional(),
          /**
           * `bank_transfer`: a virtual account for this payment alone (bank-transfers.md); one
           * hold, or a marketplace checkout's shares (purpose `order`, whoever pays: the buyer,
           * material-bank-transfer.md T1, or a lender, `payer`). `bank_escrow`: a deposit into the
           * project's escrow account at the bank (bank-escrow.md EB2), for a milestone; it names
           * `escrow`. `supplier_credit` (supplier-credit.md D1): a checkout's shares on the
           * supplier's own credit, opened as holds in its custody and held by
           * `POST /v1/payment-intents/{intentId}/supplier-credit/settle`; 422
           * `SUPPLIER_CREDIT_INVALID` with a promotion, EMI plan, lender or another purpose.
           */
          method: z
            .enum(['checkout', 'bank_transfer', 'bank_escrow', 'supplier_credit'])
            .optional(),
          /**
           * `lender` (trade-credit.md TC4): the customer's lender pays this bank transfer's
           * account; it may then carry `shares` (a checkout on trade credit), and keeps the
           * checkout's window. 422 `PAYER_INVALID` with another method.
           */
          payer: z.literal('lender').optional(),
          /**
           * A no-cost EMI checkout (financing.md F3): the aggregator's order is paid by this EMI
           * plan only.
           */
          emi: z
            .object({
              tenureMonths: z.number().int().min(1).max(60),
              issuer: z
                .string()
                .regex(/^[A-Z0-9_]{2,20}$/)
                .optional(),
            })
            .optional(),
          /** The project and its vendor, whose tripartite agreement the escrow account is under. */
          escrow: z
            .object({
              projectRef: idSchema('prj'),
              vendorRef: idSchema('org'),
            })
            .optional(),
          /** When the time to pay ends, from core-api's settings (configuration.md S3). */
          expiresAt: z.iso.datetime({ offset: true }).optional(),
        }),
        response: {
          201: z.object({ intent: IntentDto, hold: HoldDto, holds: z.array(HoldDto) }),
        },
      },
    },
    async (request, reply) => {
      const { shares, expiresAt, emi, ...body } = request.body;
      const opened = await intents.create(
        {
          ...body,
          amountPaise: BigInt(body.amountPaise),
          ...(expiresAt ? { expiresAt: new Date(expiresAt) } : {}),
          ...(emi
            ? {
                emi: {
                  tenureMonths: emi.tenureMonths,
                  ...(emi.issuer ? { issuer: emi.issuer } : {}),
                },
              }
            : {}),
          ...(shares
            ? {
                shares: shares.map((s) => ({
                  purposeRef: s.purposeRef,
                  ...(s.purpose ? { purpose: s.purpose } : {}),
                  amountPaise: BigInt(s.amountPaise),
                  ...(s.contributionPaise
                    ? { contributionPaise: BigInt(s.contributionPaise) }
                    : {}),
                })),
              }
            : {}),
        },
        actor(request),
        request.headers['idempotency-key'],
      );
      return reply.code(201).send({
        intent: intentOut(opened.intent),
        hold: holdOut(opened.hold),
        holds: opened.holds.map(holdOut),
      });
    },
  );

  app.post(
    '/v1/payment-intents/:intentId/supplier-credit/settle',
    {
      config: { auth: { permission: 'payments:intent:create', kinds: ['service'] } },
      schema: {
        operationId: 'settleSupplierCreditIntent',
        tags: ['holds'],
        params: z.object({ intentId: idSchema('pi') }),
        response: { 200: z.object({ intent: IntentDto, hold: HoldDto, holds: z.array(HoldDto) }) },
      },
    },
    // supplier-credit.md D1: the checkout's credit is committed; its holds are held, nothing posted.
    async (request) => {
      const settled = await intents.settleSupplierCredit(request.params.intentId, actor(request));
      return {
        intent: intentOut(settled.intent),
        hold: holdOut(settled.hold),
        holds: settled.holds.map(holdOut),
      };
    },
  );

  app.get(
    '/v1/payment-intents/:intentId',
    {
      config: { auth: { authenticated: true } },
      schema: {
        operationId: 'getPaymentIntent',
        tags: ['holds'],
        params: z.object({ intentId: Id }),
        response: { 200: IntentDto },
      },
    },
    async (request) => {
      const intent = await intents.get(request.params.intentId);
      assertCanRead(request, intent.customerRef, 'payments:intent:read');
      return intentOut(intent);
    },
  );

  app.get(
    '/v1/payment-intents/:intentId/credits',
    {
      config: { auth: { authenticated: true } },
      schema: {
        operationId: 'listPaymentIntentCredits',
        tags: ['holds'],
        params: z.object({ intentId: Id }),
        response: { 200: z.object({ credits: z.array(TransferCreditDto) }) },
      },
    },
    // material-bank-transfer.md T12: what reached a bank transfer's account and what became of it.
    // Its customer, or a service or staff with `payments:intent:read`; another customer gets 404.
    async (request) => {
      const intent = await intents.get(request.params.intentId);
      assertCanRead(request, intent.customerRef, 'payments:intent:read');
      const credits = await intents.credits(intent.id);
      return {
        credits: credits.map((c) => ({
          id: c.id,
          amount: wire(c.amountPaise),
          applied: wire(c.appliedPaise),
          outcome: c.outcome,
          receivedAt: c.receivedAt.toISOString(),
          utr: c.utr,
          refund: c.refund ? refundOut(c.refund) : null,
        })),
      };
    },
  );

  app.get(
    '/v1/holds/:holdId',
    {
      config: { auth: { authenticated: true } },
      schema: {
        operationId: 'getHold',
        tags: ['holds'],
        params: HoldParams,
        response: {
          200: HoldDto.extend({
            refunds: z.array(RefundDto),
            disputes: z.array(DisputeDto),
            /** Oldest first; none before the hold's first capture. */
            payments: z.array(HoldPaymentDto),
          }),
        },
      },
    },
    async (request) => {
      const hold = await holds.get(request.params.holdId);
      assertCanRead(request, hold.customerRef, 'payments:hold:read');
      const [list, disputes, payments] = await Promise.all([
        refunds.listForHold(hold.id),
        holds.disputes(hold.id),
        topUps.payments(hold),
      ]);
      return {
        ...holdOut(hold),
        refunds: list.map(refundOut),
        disputes: disputes.map(disputeOut),
        payments: payments.map((p) => ({
          intentId: p.intentId,
          kind: p.kind,
          amount: wire(p.amountPaise),
          capturedAt: p.capturedAt?.toISOString() ?? null,
          refunded: wire(p.refundedPaise),
        })),
      };
    },
  );

  app.post(
    '/v1/holds/:holdId/top-ups',
    {
      config: { auth: { permission: 'payments:intent:create', kinds: ['service'] } },
      schema: {
        operationId: 'topUpHold',
        tags: ['holds'],
        params: HoldParams,
        headers: IdempotencyHeaders,
        // partial-payments.md D4: a later payment into a held hold (an order's balance).
        body: z.object({
          amountPaise: PaiseInput,
          /** When the time to pay ends, from core-api's settings; a checkout's window if left out. */
          expiresAt: z.iso.datetime({ offset: true }).optional(),
        }),
        response: { 201: z.object({ intent: IntentDto, hold: HoldDto }) },
      },
    },
    async (request, reply) => {
      const opened = await topUps.create(
        request.params.holdId,
        {
          amountPaise: BigInt(request.body.amountPaise),
          ...(request.body.expiresAt ? { expiresAt: new Date(request.body.expiresAt) } : {}),
        },
        actor(request),
        request.headers['idempotency-key'],
      );
      return reply.code(201).send({ intent: intentOut(opened.intent), hold: holdOut(opened.hold) });
    },
  );

  app.get(
    '/v1/holds',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'listHolds',
        tags: ['holds'],
        querystring: z.object({
          customerRef: Id.optional(),
          purposeRef: Id.optional(),
          status: HoldStatus.optional(),
          disputed: z.enum(['true', 'false']).optional(),
        }),
        response: { 200: z.object({ holds: z.array(HoldDto) }) },
      },
    },
    async (request) => {
      const { disputed, ...filter } = request.query;
      return {
        holds: (
          await holds.list({ ...filter, disputed: disputed ? disputed === 'true' : undefined })
        ).map(holdOut),
      };
    },
  );

  app.get(
    '/v1/refunds',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listRefunds',
        tags: ['holds'],
        querystring: z.object({
          status: z
            .enum([
              'awaiting_approval',
              'requested',
              'instructed',
              'completed',
              'failed',
              'rejected',
            ])
            .optional(),
        }),
        response: { 200: z.object({ refunds: z.array(RefundDto) }) },
      },
    },
    async (request) => ({ refunds: (await refunds.list(request.query)).map(refundOut) }),
  );

  app.get(
    '/v1/customers/:customerRef/summary',
    {
      config: { auth: { authenticated: true } },
      schema: {
        operationId: 'getCustomerPaymentSummary',
        tags: ['holds'],
        params: z.object({ customerRef: Id }),
        response: {
          200: z.object({
            customerRef: z.string(),
            heldPaise: z.string(),
            refundingPaise: z.string(),
            holds: z.array(HoldDto),
            refunds: z.array(RefundDto),
          }),
        },
      },
    },
    async (request) => {
      const { customerRef } = request.params;
      assertCanRead(request, customerRef, 'payments:customer:read');
      const summary = await holds.customerSummary(customerRef);
      return {
        customerRef,
        heldPaise: summary.heldPaise.toString(),
        refundingPaise: summary.refundingPaise.toString(),
        holds: summary.holds.map(holdOut),
        refunds: summary.refunds.map(refundOut),
      };
    },
  );

  app.get(
    '/v1/customers/:customerRef/statement',
    {
      // core-api's read for the customer's statement page (TF-UI-11), never the customer's own:
      // the rows carry staff ids, failure codes and reasons the page does not show.
      config: { auth: { permission: 'payments:customer:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getCustomerPaymentStatement',
        tags: ['holds'],
        params: z.object({ customerRef: Id }),
        response: {
          200: z.object({
            customerRef: z.string(),
            heldPaise: z.string(),
            refundingPaise: z.string(),
            /**
             * Every hold money reached, newest first: held, released or refunded since; then the
             * holds the listed refunds return that are not among them (older, or void).
             */
            holds: z.array(HoldDto),
            /** Every refund made or on its way, newest first. */
            refunds: z.array(RefundDto),
            /** More holds or refunds than the 200 newest of each: the rest are not listed. */
            truncated: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const { customerRef } = request.params;
      const statement = await holds.customerStatement(customerRef);
      return {
        customerRef,
        heldPaise: statement.heldPaise.toString(),
        refundingPaise: statement.refundingPaise.toString(),
        holds: statement.holds.map(holdOut),
        refunds: statement.refunds.map(refundOut),
        truncated: statement.truncated,
      };
    },
  );

  app.post(
    '/v1/holds/:holdId/refund',
    {
      // The permission depends on whether the hold is disputed, so the handler decides (§4.1).
      config: { auth: { authenticated: true, kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'refundHold',
        tags: ['holds'],
        params: HoldParams,
        headers: IdempotencyHeaders,
        body: z.object({
          amountPaise: PaiseInput,
          reason: z.string().trim().min(3).max(200),
          /** The caller's own dispute to clear as the refund is recorded (§4.1). */
          disputeRef: DisputeRef.optional(),
          /** {Brand}'s contribution on the refunded part, back to {Brand} (promotions.md P5). */
          contributionPaise: PaiseOrZero.optional(),
        }),
        response: { 201: RefundDto },
      },
    },
    async (request, reply) => {
      const refund = await refunds.request(
        request.params.holdId,
        {
          amountPaise: BigInt(request.body.amountPaise),
          reason: request.body.reason,
          disputeRef: request.body.disputeRef,
          ...(request.body.contributionPaise
            ? { contributionPaise: BigInt(request.body.contributionPaise) }
            : {}),
        },
        actor(request),
        request.headers['idempotency-key'],
      );
      return reply.code(201).send(refundOut(refund));
    },
  );

  app.post(
    '/v1/holds/:holdId/platform-refund',
    {
      config: { auth: { permission: 'payments:hold:refund', kinds: ['service'] } },
      schema: {
        operationId: 'platformRefundHold',
        tags: ['holds'],
        params: HoldParams,
        headers: IdempotencyHeaders,
        // samples.md S6: {Brand} refunds part of the payment to source; the hold is untouched.
        body: z.object({
          amountPaise: PaiseInput,
          reason: z.string().trim().min(3).max(200),
          /**
           * At most `amountPaise`: what is left of what the customer paid when less (the answer's
           * `amount` says what was taken); 422 `REFUND_NOTHING_LEFT` when nothing is.
           */
          upToPaid: z.boolean().optional(),
        }),
        // The refund as it stands: a replayed key answers what the first refund became.
        response: { 201: RefundDto },
      },
    },
    async (request, reply) => {
      const refund = await refunds.requestPlatform(
        request.params.holdId,
        {
          amountPaise: BigInt(request.body.amountPaise),
          reason: request.body.reason,
          upToPaid: request.body.upToPaid,
        },
        actor(request),
        request.headers['idempotency-key'],
      );
      return reply.code(201).send(refundOut(refund));
    },
  );

  app.post(
    '/v1/holds/:holdId/earn',
    {
      // Only the service that owns the hold's purpose earns it, as it releases one (R1-52).
      config: { auth: { permission: 'payments:hold:release', kinds: ['service'] } },
      schema: {
        operationId: 'earnHold',
        tags: ['holds'],
        params: HoldParams,
        headers: IdempotencyHeaders,
        // inspection-fees.md §4: the fee as core-api pinned it (IF1, IF2), now {Brand}'s (IF3).
        body: z.object({
          /** The invoice's line text. */
          description: z.string().trim().min(3).max(200),
          sacCode: z.string().regex(/^\d{4,8}$/),
          taxablePaise: PaiseInput,
          gstPaise: PaiseOrZero,
          gstRateBps: z.number().int().min(0).max(10_000),
          /** The customer's state: the place of supply of {Brand}'s invoice to them. */
          customerStateCode: z.string().regex(/^\d{2}$/),
        }),
        // The hold, released to {Brand}, and its invoice; a replayed key answers the same.
        response: { 200: z.object({ hold: HoldDto, invoice: InvoiceDto }) },
      },
    },
    async (request) => {
      const { body } = request;
      const earned = await earnings.earn(
        request.params.holdId,
        {
          description: body.description,
          sacCode: body.sacCode,
          taxablePaise: BigInt(body.taxablePaise),
          gstPaise: BigInt(body.gstPaise),
          gstRateBps: body.gstRateBps,
          customerStateCode: body.customerStateCode,
        },
        actor(request),
        request.headers['idempotency-key'],
      );
      return { hold: holdOut(earned.hold), invoice: invoiceOut(earned.invoice, [], null) };
    },
  );

  app.get(
    '/v1/refunds/:refundId',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getRefund',
        tags: ['holds'],
        params: RefundParams,
        // samples.md §7: core-api settles a sample refund whose answer it never heard.
        response: { 200: RefundDto },
      },
    },
    async (request) => refundOut(await refunds.get(request.params.refundId)),
  );

  const FINANCE_APPROVAL = {
    auth: { permission: 'finance:hold:refund_disputed', kinds: ['staff'] },
  } as const;

  app.post(
    '/v1/refunds/:refundId/approve',
    {
      config: FINANCE_APPROVAL,
      schema: {
        operationId: 'approveRefund',
        tags: ['holds'],
        params: RefundParams,
        response: { 200: RefundDto },
      },
    },
    async (request) => refundOut(await refunds.approve(request.params.refundId, actor(request))),
  );

  app.post(
    '/v1/refunds/:refundId/reject',
    {
      config: FINANCE_APPROVAL,
      schema: {
        operationId: 'rejectRefund',
        tags: ['holds'],
        params: RefundParams,
        body: z.object({ note: z.string().trim().min(3).max(500) }),
        response: { 200: RefundDto },
      },
    },
    async (request) =>
      refundOut(await refunds.reject(request.params.refundId, request.body.note, actor(request))),
  );

  app.post(
    '/v1/holds/:holdId/dispute',
    {
      config: { auth: { permission: 'payments:hold:dispute', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'disputeHold',
        tags: ['holds'],
        params: HoldParams,
        body: z.object({ disputeRef: DisputeRef }),
        response: { 200: HoldDto },
      },
    },
    async (request) =>
      holdOut(await holds.dispute(request.params.holdId, request.body.disputeRef, actor(request))),
  );

  app.delete(
    '/v1/holds/:holdId/dispute',
    {
      // Who may clear depends on who opened the dispute, so the handler and service decide.
      config: { auth: { authenticated: true, kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'clearHoldDispute',
        tags: ['holds'],
        params: HoldParams,
        body: z.object({ disputeRef: DisputeRef }),
        response: { 200: HoldDto },
      },
    },
    async (request) => {
      assertCanClearDispute(request);
      return holdOut(
        await holds.clearDispute(request.params.holdId, request.body.disputeRef, actor(request)),
      );
    },
  );
}
