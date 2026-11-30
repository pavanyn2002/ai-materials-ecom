// Payments' goods invoices and credit notes for materials orders (materials-orders.md Q4, C7),
// and checkouts' split intents, refunds and releases (marketplace-orders.md §6), with core-api's
// service token. Payments' refusals keep their code; outages become a 503.
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError, systemClock, type Clock } from '@platform/kernel';
import { paymentsLenderPlans } from '../financing';
import { levyColumnOf, levyLabelOf, withholdingWire, type LevyLineWire } from '../pricing';
import type { CheckoutPayments, OrderInvoices, PlatformRefund, SplitIntent } from './ports';
import type { OrderBreakdown } from './rules';

/** Payments' invoice reads in flight at once for one statement (trade-extras.md E2). */
const INVOICE_CALLS_AT_ONCE = 4;

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

export function paymentsOrderInvoices(
  payments: ReturnType<typeof createPaymentsClient>,
): OrderInvoices {
  const fail = (res: { response: Response; error?: unknown }) => {
    const error = (res.error as { error?: { code?: string; message?: string } } | undefined)?.error;
    if (res.response.status >= 500 || !error?.code) return paymentsDown();
    return new AppError(error.code, res.response.status, error.message ?? 'Payments refused.');
  };
  const reach = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch {
      throw paymentsDown();
    }
  };
  return {
    async issueGoods(holdId, input) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/supply-invoice', {
          params: { path: { holdId } },
          body: {
            ...input,
            lines: input.lines.map(({ discountPaise, levies, ...l }) => ({
              ...l,
              taxablePaise: String(l.taxablePaise),
              gstPaise: String(l.gstPaise),
              // S5: the seller's own discount, recorded on its invoice.
              ...(discountPaise ? { discountPaise: String(discountPaise) } : {}),
              // R3-16: its levies, each checked by Payments at its rate on its base.
              ...(levies?.length ? { levies: levies.map(invoiceLevyWire) } : {}),
            })),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { id: res.data.invoice.id, number: res.data.invoice.number };
    },
    async creditNote(invoiceId, input, key) {
      const res = await reach(() =>
        payments.POST('/v1/invoices/{invoiceId}/credit-notes', {
          params: { path: { invoiceId }, header: { 'idempotency-key': key } },
          body: {
            reason: input.reason,
            lines: input.lines.map(({ levies, ...l }) => ({
              ...l,
              taxablePaise: String(l.taxablePaise),
              gstPaise: String(l.gstPaise),
              // R3-16: the part's share of each levy; left out without one, as before.
              ...(levies?.length
                ? { levies: levies.map((v) => ({ code: v.code, amountPaise: v.amountPaise })) }
                : {}),
            })),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { id: res.data.invoice.id, number: res.data.invoice.number };
    },
    async debitNote(invoiceId, input, key) {
      const res = await reach(() =>
        payments.POST('/v1/invoices/{invoiceId}/debit-notes', {
          params: { path: { invoiceId }, header: { 'idempotency-key': key } },
          body: {
            reason: input.reason,
            lines: input.lines.map((l) => ({
              ...l,
              taxablePaise: String(l.taxablePaise),
              gstPaise: String(l.gstPaise),
            })),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { id: res.data.invoice.id, number: res.data.invoice.number };
    },
    async forHold(holdId) {
      const res = await reach(() =>
        payments.GET('/v1/invoices', { params: { query: { holdId } } }),
      );
      if (!res.data) throw fail(res);
      return res.data.invoices.map((i) => ({
        id: i.id,
        number: i.number,
        kind: i.kind,
        totalPaise: i.total.amountPaise,
        issuedAt: i.issuedAt,
        documentMediaId: i.documentMediaId,
        // invoice-matching.md M2: the lines matched against the order and its receipts.
        originalInvoiceId: i.originalInvoiceId,
        lines: i.lines.map((l) => ({
          lineNo: l.lineNo,
          originalLineNo: l.originalLineNo,
          quantity: l.quantity,
          taxablePaise: l.taxable.amountPaise,
          gstRateBps: l.gstRateBps,
          gstPaise: String(
            BigInt(l.cgst.amountPaise) + BigInt(l.sgst.amountPaise) + BigInt(l.igst.amountPaise),
          ),
        })),
      }));
    },
    async byIds(ids, { from, to }) {
      const page = async (chunk: readonly string[]) => {
        const res = await reach(() =>
          payments.GET('/v1/invoices', {
            params: {
              query: {
                ids: chunk.join(','),
                issuedFrom: from.toISOString(),
                issuedTo: to.toISOString(),
              },
            },
          }),
        );
        if (!res.data) throw fail(res);
        return res.data.invoices.map((inv) => ({
          id: inv.id,
          number: inv.number,
          kind: inv.kind,
          issuedAt: new Date(inv.issuedAt),
          taxablePaise: BigInt(inv.taxable.amountPaise),
          cgstPaise: BigInt(inv.cgst.amountPaise),
          sgstPaise: BigInt(inv.sgst.amountPaise),
          igstPaise: BigInt(inv.igst.amountPaise),
          totalPaise: BigInt(inv.total.amountPaise),
          issuerGstin: inv.issuerGstin,
          issuerName: inv.issuerName,
        }));
      };
      // Payments answers at most 200 ids a call (trade-extras.md §2); a few calls at a time.
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
      const out: Awaited<ReturnType<OrderInvoices['byIds']>> = [];
      for (let i = 0; i < chunks.length; i += INVOICE_CALLS_AT_ONCE) {
        const pages = await Promise.all(chunks.slice(i, i + INVOICE_CALLS_AT_ONCE).map(page));
        out.push(...pages.flat());
      }
      return out;
    },
  };
}

/** Where PAYMENTS_URL is not set: nothing is invoiced. */
export function unavailableOrderInvoices(): OrderInvoices {
  const down = async (): Promise<never> => {
    throw paymentsDown();
  };
  return { issueGoods: down, creditNote: down, debitNote: down, forHold: down, byIds: down };
}

/** An order line's levy as Payments' goods invoice takes it (adaptability.md §4.2, R3-16). */
export const invoiceLevyWire = (l: LevyLineWire) => ({
  code: l.code,
  label: levyLabelOf(l),
  returnColumn: levyColumnOf(l),
  computation: l.computation,
  rateBps: l.rateBps,
  specificPaise: l.specificPaise,
  uqc: l.uqc,
  basePaise: l.basePaise,
  amountPaise: l.amountPaise,
});

/** A seller order's release breakdown in Payments' wire form, with the freight's SAC (Q6). */
export function orderBreakdownWire(b: OrderBreakdown) {
  return {
    payeeRef: b.payeeRef as `org_${string}`,
    payeeKind: b.payeeKind,
    gstClassification: b.gstClassification,
    supplyPaise: String(b.supplyPaise),
    supplyTaxablePaise: String(b.supplyTaxablePaise),
    gst95Paise: String(b.gst95Paise),
    platformFeePaise: String(b.platformFeePaise),
    platformFeeGstPaise: String(b.platformFeeGstPaise),
    commissionPaise: String(b.commissionPaise),
    commissionGstPaise: String(b.commissionGstPaise),
    tdsPaise: String(b.tdsPaise),
    ...(b.tdsExemptReason ? { tdsExemptReason: b.tdsExemptReason } : {}),
    tcsCgstPaise: String(b.tcsCgstPaise),
    tcsSgstPaise: String(b.tcsSgstPaise),
    tcsIgstPaise: String(b.tcsIgstPaise),
    ...(b.customerStateCode ? { customerStateCode: b.customerStateCode } : {}),
    ...(b.payeeStateCode ? { payeeStateCode: b.payeeStateCode } : {}),
    ...(b.platformFeeSacCode ? { platformFeeSacCode: b.platformFeeSacCode } : {}),
    ...(b.platformFeeDescription ? { platformFeeDescription: b.platformFeeDescription } : {}),
    // The settings rows its rates came from (configuration.md C3), kept by Payments.
    ...(b.settingRefs?.length ? { settingRefs: b.settingRefs.map((r) => ({ ...r })) } : {}),
    // Each withholding head (adaptability.md §4.3), beside the old fields it equals.
    ...(b.withholdings ? { withholdings: b.withholdings.map(withholdingWire) } : {}),
    // The supply's levies besides GST (adaptability.md §4.2, R3-16); left out without one.
    ...(b.levies?.length ? { levies: b.levies.map(releaseLevyWire) } : {}),
  };
}

/** A release's levy in Payments' wire form (R3-16). */
export const releaseLevyWire = (l: {
  code: string;
  label: string;
  returnColumn: string;
  amountPaise: bigint;
}) => ({
  code: l.code,
  label: l.label,
  returnColumn: l.returnColumn,
  amountPaise: String(l.amountPaise),
});

/** Payments' refund as samples read it. */
const platformRefundOf = (r: {
  id: string;
  status: string;
  amount: { amountPaise: string };
}): PlatformRefund => ({
  refundId: r.id,
  status: r.status,
  amountPaise: BigInt(r.amount.amountPaise),
});

/**
 * Payments for checkouts (marketplace-orders.md §6), with core-api's service token: the split
 * intent, a return's refund under the order's own dispute, and releases carrying the freight.
 */
export function paymentsCheckout(
  payments: ReturnType<typeof createPaymentsClient>,
  /** When a checkout made now lapses (`checkout.payment.window_minutes`, configuration.md S3). */
  expiry?: () => Date,
  clock: Clock = systemClock,
): CheckoutPayments {
  const fail = (res: { response: Response; error?: unknown }) => {
    const error = (res.error as { error?: { code?: string; message?: string } } | undefined)?.error;
    if (res.response.status >= 500 || !error?.code) return paymentsDown();
    return new AppError(error.code, res.response.status, error.message ?? 'Payments refused.');
  };
  const reach = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch {
      throw paymentsDown();
    }
  };
  // The lenders' plans, read and kept as the EMI calculator reads them (financing).
  const plans = paymentsLenderPlans(payments, clock);
  return {
    checkoutOptions: () => plans.checkoutOptions(),
    async createSplitIntent(input, key) {
      // What the customer pays: the holds less {Brand}'s contributions (promotions.md §5).
      const total = input.shares.reduce(
        (acc, s) => acc + s.amountPaise - (s.contributionPaise ?? 0n),
        0n,
      );
      const res = await reach(() =>
        payments.POST('/v1/payment-intents', {
          params: { header: { 'idempotency-key': key } },
          body: {
            customerRef: input.customerRef as `usr_${string}`,
            purpose: 'order',
            purposeRef: input.purposeRef,
            amountPaise: String(total),
            ...(input.emi
              ? { emi: { tenureMonths: input.emi.tenureMonths, issuer: input.emi.issuer } }
              : {}),
            // trade-credit.md TC4: the lender pays a bank transfer's account, shares and all.
            ...(input.lender ? { method: 'bank_transfer' as const, payer: 'lender' as const } : {}),
            // material-bank-transfer.md T1: the buyer pays the checkout's own account.
            ...(input.bankTransfer && !input.lender ? { method: 'bank_transfer' as const } : {}),
            // supplier-credit.md D1: no aggregator order; the holds open in the supplier's custody.
            ...(input.supplierCredit ? { method: 'supplier_credit' as const } : {}),
            ...(input.expiresAt
              ? { expiresAt: input.expiresAt.toISOString() }
              : expiry
                ? { expiresAt: expiry().toISOString() }
                : {}),
            shares: input.shares.map((s) => ({
              purposeRef: s.purposeRef,
              amountPaise: String(s.amountPaise),
              ...(s.purpose ? { purpose: s.purpose } : {}),
              // Only when there is one, so unpromoted checkouts replay as before.
              ...((s.contributionPaise ?? 0n) > 0n
                ? { contributionPaise: String(s.contributionPaise) }
                : {}),
            })),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return {
        intentId: res.data.intent.id,
        status: res.data.intent.status as SplitIntent['status'],
        expiresAt: new Date(res.data.intent.expiresAt),
        checkout: res.data.intent.checkout,
        holds: res.data.holds.map((h) => ({ holdId: h.id, purposeRef: h.purposeRef })),
      };
    },
    async settleSupplierCredit(intentId) {
      const res = await reach(() =>
        payments.POST('/v1/payment-intents/{intentId}/supplier-credit/settle', {
          params: { path: { intentId } },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async refundOwnDispute(holdId, amountPaise, reason, key, disputeRef, contributionPaise = 0n) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/refund', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          body: {
            amountPaise: String(amountPaise),
            reason,
            disputeRef,
            ...(contributionPaise > 0n ? { contributionPaise: String(contributionPaise) } : {}),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { refundId: res.data.id };
    },
    async refundWithContribution(holdId, amountPaise, contributionPaise, reason, key) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/refund', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          body: {
            amountPaise: String(amountPaise),
            reason,
            ...(contributionPaise > 0n ? { contributionPaise: String(contributionPaise) } : {}),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { refundId: res.data.id };
    },
    async platformRefund(holdId, amountPaise, reason, key) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/platform-refund', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          // At most the fee: less when a claim or cancellation gave some back first (S7).
          body: { amountPaise: String(amountPaise), reason, upToPaid: true },
        }),
      );
      if (!res.data) throw fail(res);
      return platformRefundOf(res.data);
    },
    async intentState(intentId) {
      const res = await reach(() =>
        payments.GET('/v1/payment-intents/{intentId}', { params: { path: { intentId } } }),
      );
      if (!res.data) throw fail(res);
      return res.data.status as SplitIntent['status'];
    },
    async cancelIntent(intentId) {
      const res = await reach(() =>
        payments.POST('/v1/payment-intents/{intentId}/cancel', {
          params: { path: { intentId } },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async transferOf(intentId) {
      const [intent, credits] = await Promise.all([
        reach(() =>
          payments.GET('/v1/payment-intents/{intentId}', { params: { path: { intentId } } }),
        ),
        reach(() =>
          payments.GET('/v1/payment-intents/{intentId}/credits', {
            params: { path: { intentId } },
          }),
        ),
      ]);
      if (!intent.data) throw fail(intent);
      if (!credits.data) throw fail(credits);
      const at = (value: string | null) => (value ? new Date(value) : null);
      return {
        intent: {
          id: intent.data.id,
          status: intent.data.status,
          methodRequested: intent.data.methodRequested,
          amountPaise: BigInt(intent.data.amount.amountPaise),
          providerOrderRef: intent.data.providerOrderRef,
          expiresAt: new Date(intent.data.expiresAt),
          checkout: intent.data.checkout,
        },
        credits: credits.data.credits.map((c) => ({
          id: c.id,
          amountPaise: BigInt(c.amount.amountPaise),
          appliedPaise: BigInt(c.applied.amountPaise),
          outcome: c.outcome,
          receivedAt: new Date(c.receivedAt),
          utr: c.utr ?? null,
          refund: c.refund
            ? {
                id: c.refund.id,
                status: c.refund.status,
                amountPaise: BigInt(c.refund.amount.amountPaise),
                failureCode: c.refund.failureCode,
                completedAt: at(c.refund.completedAt),
              }
            : null,
        })),
      };
    },
    async refundOf(refundId) {
      const res = await reach(() =>
        payments.GET('/v1/refunds/{refundId}', { params: { path: { refundId } } }),
      );
      if (!res.data) throw fail(res);
      return platformRefundOf(res.data);
    },
    async topUp(holdId, input, key) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/top-ups', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          body: {
            amountPaise: String(input.amountPaise),
            expiresAt: input.expiresAt.toISOString(),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return {
        intentId: res.data.intent.id,
        status: res.data.intent.status as SplitIntent['status'],
        expiresAt: new Date(res.data.intent.expiresAt),
        checkout: res.data.intent.checkout,
      };
    },
    async release(holdId, breakdown) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/release', {
          params: { path: { holdId } },
          body: orderBreakdownWire(breakdown),
        }),
      );
      if (!res.data) throw fail(res);
    },
    async scheduleAutoRelease(holdId, at, breakdown) {
      const res = await reach(() =>
        payments.PATCH('/v1/holds/{holdId}/auto-release', {
          params: { path: { holdId } },
          body: { autoReleaseAt: at.toISOString(), breakdown: orderBreakdownWire(breakdown) },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async releasePart(holdId, breakdown, disputeRef, key) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/release-part', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          body: {
            disputeRef,
            breakdown: breakdown as ReturnType<typeof orderBreakdownWire>,
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { part: res.data.part, releasedPaise: BigInt(res.data.released.amountPaise) };
    },
    async openSetOff(input, key) {
      const res = await reach(() =>
        payments.POST('/v1/set-offs', {
          params: { header: { 'idempotency-key': key } },
          body: { ...input, amountPaise: String(input.amountPaise) },
        }),
      );
      if (!res.data) throw fail(res);
      return { setOffId: res.data.id, refundId: res.data.refundId, status: res.data.status };
    },
    async setOffsOf(payeeRef) {
      const res = await reach(() =>
        payments.GET('/v1/set-offs', { params: { query: { payeeRef } } }),
      );
      if (!res.data) throw fail(res);
      return {
        setOffs: res.data.setOffs.map((o) => ({
          id: o.id,
          holdId: o.holdId,
          reason: o.reason,
          amountPaise: BigInt(o.amount.amountPaise),
          recoveredPaise: BigInt(o.recovered.amountPaise),
          writtenOffPaise: BigInt(o.writtenOff.amountPaise),
          outstandingPaise: BigInt(o.outstanding.amountPaise),
          status: o.status,
          createdAt: new Date(o.createdAt),
        })),
        outstandingPaise: BigInt(res.data.outstanding?.amountPaise ?? '0'),
      };
    },
  };
}

/** Where PAYMENTS_URL is not set: no checkout can be paid. */
export function unavailableCheckoutPayments(): CheckoutPayments {
  const down = async (): Promise<never> => {
    throw paymentsDown();
  };
  return {
    checkoutOptions: down,
    createSplitIntent: down,
    settleSupplierCredit: down,
    refundOwnDispute: down,
    refundWithContribution: down,
    platformRefund: down,
    refundOf: down,
    release: down,
    scheduleAutoRelease: down,
    intentState: down,
    cancelIntent: down,
    transferOf: down,
    topUp: down,
  };
}
