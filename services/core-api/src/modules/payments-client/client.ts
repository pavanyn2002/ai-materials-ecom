// The payments client (docs/design/milestones.md §4; editions.md §4.2): intents into holds,
// releases with Pricing's breakdown, auto-release schedules, disputes and refunds to source. Policy
// lives with each caller; Payments keeps its policy-free primitives (R1 plan §5.3). Every call that
// moves money carries an idempotency key derived from its subject, so a retry never moves it twice.
import { createHash } from 'node:crypto';
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';
import { labourLevyWire, withholdingWire, type ReleaseBreakdown } from '../pricing';

/** Pricing's breakdown with what the release's invoices need (invoices-and-tax.md §2, Q3). */
export interface MilestoneBreakdown extends ReleaseBreakdown {
  customerStateCode?: string;
  payeeStateCode?: string;
  serviceSacCode?: string;
  /** A registered vendor's GSTIN and legal name: Payments issues its tax invoice too. */
  supplierGstin?: string;
  supplierName?: string;
  /** Its registered business address (Rule 46), when Network has it. */
  supplierAddress?: string;
  /**
   * An unregistered vendor's legal name: {Brand}'s s.9(5) invoice names who provided the service
   * (consumer-protection-2026.md CP4).
   */
  serviceProviderName?: string;
}

/** An intent as Payments reports it; a replayed key returns the intent whatever its state. */
export interface FundingIntent {
  intentId: string;
  holdId: string;
  status: 'created' | 'captured' | 'expired';
  expiresAt: Date;
  checkout: Record<string, unknown>;
  /** How it is paid, and a bank transfer's credits so far (bank-transfers.md). */
  method: FundingMethod;
  amountPaise: bigint;
  paidPaise: bigint;
  /** A split intent's holds, one per share in the shares' order (amc-plans.md A2); else one. */
  holds: { holdId: string; purposeRef: string }[];
}

/** One hold of a split intent: what it is for and what it takes (amc-plans.md A2). */
export interface IntentShare {
  purposeRef: string;
  amountPaise: bigint;
}

/**
 * The aggregator's checkout, a bank transfer into a virtual account (bank-transfers.md), a
 * lending partner paying that account on the customer's behalf (financing.md §4), or a deposit
 * into the project's account at the escrow bank (bank-escrow.md, D25): a project's contract
 * decides that one, not the customer. A lender pays an escrow project's deposit account instead.
 */
export type FundingMethod = 'checkout' | 'bank_transfer' | 'lending_partner' | 'bank_escrow';

/**
 * How Payments is asked to take a funding method's money: a lender's transfer is a bank transfer,
 * and under bank escrow every payment is a deposit into the escrow account.
 */
export const paymentsMethodOf = (
  method: FundingMethod,
  escrow = false,
): 'checkout' | 'bank_transfer' | 'bank_escrow' =>
  escrow || method === 'bank_escrow'
    ? 'bank_escrow'
    : method === 'checkout'
      ? 'checkout'
      : 'bank_transfer';

/**
 * What a hold pays for: a project milestone, a quick job (quick-jobs.md §4), a materials order
 * (Commerce uses the same primitives, materials-orders.md §4), or an enquiry line's booking
 * (Enquiries, adaptability.md §5.2), or a project's paid inspection (inspection-fees.md, TF-13).
 */
export type HoldPurpose =
  | 'milestone'
  | 'quick_job'
  | 'order'
  | 'enquiry_booking'
  | 'inspection'
  // TP-03: a designer's fee (design-fees-escrow.md U1).
  | 'design_fee';

/**
 * What {Brand} earns from an inspection hold (inspection-fees.md §4): Payments releases the hold to
 * {Brand}'s revenue and issues {Brand}'s invoice with these parts, which add up to what it holds.
 */
export interface EarnedSupply {
  /** The invoice line, at most 200 characters. */
  description: string;
  /** 4 to 8 digits. */
  sacCode: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  gstRateBps: number;
  /** The place of supply's GST state code, two digits. */
  customerStateCode: string;
}

/**
 * Payments as Projects uses it, for milestones and quick jobs alike: holds are policy-free at
 * Payments, and each caller keeps its own rules (R1 plan §5.3).
 */
/** What a hold was released with, as Payments stored it, and the payouts it made. */
export interface ReleasedHold {
  breakdown: Record<string, string>;
  releasedAt: Date;
  payouts: {
    id: string;
    amountPaise: bigint;
    /** pending, instructed, settled or failed (payments-ledger.md §6). */
    status: string;
    settledAt: Date | null;
    /** When it was made and sent, and the aggregator's transfer (payment-visibility.md Y3). */
    createdAt?: Date | null | undefined;
    instructedAt?: Date | null | undefined;
    transferRef?: string | null | undefined;
    /** FG-12 (M3): the bank's UTR of the credit, where reported. */
    utr?: string | null | undefined;
    /** It waits for its payee (an account to activate or replace): Payments' reason is set. */
    waiting?: boolean | undefined;
  }[];
}

/**
 * A hold with its open disputes and every refund, as Payments shows it (`GET /v1/holds/:id`), for
 * Commerce's payment views and check (payment-visibility.md, TD-12). Read only.
 */
export interface HoldView {
  id: string;
  status: HoldLedger['status'];
  amountPaise: bigint;
  heldAt: Date | null;
  releasedAt: Date | null;
  disputes: { ref: string; openedAt: Date }[];
  refunds: {
    id: string;
    kind: 'hold' | 'excess_payment' | 'platform';
    amountPaise: bigint;
    contributionPaise: bigint;
    status: string;
    /** Why it was asked (an excess-payment refund's: why the payment came back, TD-13). */
    reason?: string | undefined;
    failureCode: string | null;
    createdAt: Date;
    completedAt: Date | null;
  }[];
  /**
   * partial-payments.md D11 (TD-16): the payments that funded it, oldest first: the first and
   * each captured top-up, with what was refunded to each. Absent where the reader does not say.
   */
  payments?:
    | {
        intentId: string;
        kind: 'first' | 'top_up';
        amountPaise: bigint;
        capturedAt: Date | null;
        refundedPaise: bigint;
      }[]
    | undefined;
}

/**
 * A hold as Payments' ledger has it, for a statement (milestones.md §3b): read only.
 * `refundedPaise` counts every refund asked for (Payments reserves it at once);
 * `refundsCompletedPaise` those the aggregator completed.
 */
export interface HoldLedger {
  status: 'requested' | 'held' | 'releasing' | 'released' | 'refunding' | 'refunded' | 'void';
  amountPaise: bigint;
  refundedPaise: bigint;
  refundsCompletedPaise: bigint;
  /** {Brand}'s contribution in the hold, and what of it went back to {Brand} (promotions.md P5). */
  contributionPaise: bigint;
  contributionReturnedPaise: bigint;
}

export interface MilestonePayments {
  /** A payment intent and its hold for a milestone or a quick job. */
  createIntent(
    input: {
      customerRef: string;
      purpose: HoldPurpose;
      purposeRef: string;
      amountPaise: bigint;
      method?: FundingMethod | undefined;
      /** `bank_escrow`: the project and the vendor its escrow agreement names (bank-escrow.md). */
      escrow?: { projectRef: string; vendorRef: string } | undefined;
      /** A hold per share instead of one (an AMC plan's visits, at most 20); they add up. */
      shares?: readonly IntentShare[] | undefined;
      /**
       * {Brand}'s contribution into the one hold (an inspection fee's credit, inspection-fees.md
       * IF5): the hold takes `amountPaise` (what the customer pays) plus this. A checkout only;
       * never with `shares`.
       */
      contributionPaise?: bigint | undefined;
    },
    key: string,
  ): Promise<FundingIntent>;
  /** An intent as it stands: a bank transfer's progress (bank-transfers.md §3 step 4). */
  intent(intentId: string): Promise<FundingIntent>;
  /** Gives up an unpaid intent now (a switch of method); `INTENT_PAID` when it was paid. */
  cancelIntent(intentId: string): Promise<void>;
  /**
   * A refund of a held amount to its source (M6). With `disputeRef`, Payments clears core-api's
   * own dispute in the refund's transaction (a split, dispute-settlement.md §4); anyone else's
   * freeze stays and the refund is refused. `contributionPaise` is {Brand}'s contribution in the
   * hold going back to {Brand} with it (inspection-fees.md IF5), never to the customer.
   */
  refund(
    holdId: string,
    amountPaise: bigint,
    reason: string,
    key: string,
    disputeRef?: string,
    contributionPaise?: bigint,
  ): Promise<{ status: string }>;
  /** What the hold still holds: its amount less what was refunded. */
  heldPaise(holdId: string): Promise<bigint>;
  /** Releases the hold to the payee (idempotent on the hold at Payments). */
  release(holdId: string, breakdown: MilestoneBreakdown): Promise<void>;
  /**
   * Earns an `inspection` hold for {Brand} (inspection-fees.md §4): released to its revenue, with
   * its invoice; refused unless the parts add up to what the hold still holds.
   */
  earn(holdId: string, supply: EarnedSupply, key: string): Promise<void>;
  /** Releases at `at` with this breakdown unless the hold is disputed first (M3). */
  scheduleAutoRelease(holdId: string, at: Date, breakdown: MilestoneBreakdown): Promise<void>;
  /** Freezes the hold: no release, automatic or not, until every dispute on it is cleared. */
  dispute(holdId: string, disputeRef: string): Promise<void>;
  /**
   * Clears core-api's own dispute `disputeRef`. Payments leaves anyone else's (Ops', Finance's)
   * in place, and the hold stays frozen while one is open (R1-52).
   */
  clearDispute(holdId: string, disputeRef: string): Promise<void>;
  /** The payee's gross through the platform this financial year (194-O, Pricing's input). */
  grossThisYear(partyRef: string): Promise<bigint>;
  /** What the hold was released with and its payouts; null while it is not released. */
  releasedWith(holdId: string): Promise<ReleasedHold | null>;
  /**
   * FG-12 (money-edges.md M1): every payout of the hold, its part releases' among them, while
   * the hold is still held; absent where Payments is not wired.
   */
  payoutsOfHold?(holdId: string): Promise<ReleasedHold['payouts']>;
  /** The hold's money as Payments' ledger has it; moves nothing (a termination statement). */
  holdState(holdId: string): Promise<HoldLedger>;
  /** The hold with its disputes and refunds (payment-visibility.md, TD-12); moves nothing. */
  holdView?(holdId: string): Promise<HoldView>;
  /**
   * The invoices and credit notes issued on these holds, as Payments shows them to recipients
   * (none pending or failed at the IRP), for a project's files (projects.md §16, TP-18). Absent
   * where Payments is not wired: the files say invoices are unavailable.
   */
  invoicesFor?(holdIds: readonly string[]): Promise<HoldInvoice[]>;
}

/** An invoice on a hold as a project's files list it: whose it is and its PDF. */
export interface HoldInvoice {
  id: string;
  number: string;
  /** `platform_service`: {Brand}'s own service to the customer, a paid inspection (TF-13). */
  kind:
    | 'commission'
    | 'platform_fee'
    | 'service_9_5'
    | 'supply'
    | 'credit_note'
    | 'subscription'
    | 'platform_service'
    /** FG-05: a supplier's debit note (gst-documents.md §3). */
    | 'debit_note';
  holdId: string;
  recipientRef: string;
  issuedAt: Date;
  /** The PDF, once rendered. */
  documentMediaId: string | null;
}

/** Payments' invoice reads in flight at once for one project's holds. */
const INVOICE_CALLS_AT_ONCE = 4;

/** Pricing's breakdown in Payments' wire form: amounts as paise strings. */
export function breakdownWire(b: MilestoneBreakdown) {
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
    ...(b.serviceSacCode ? { serviceSacCode: b.serviceSacCode } : {}),
    ...(b.supplierGstin ? { supplierGstin: b.supplierGstin } : {}),
    ...(b.supplierName ? { supplierName: b.supplierName } : {}),
    ...(b.supplierAddress ? { supplierAddress: b.supplierAddress } : {}),
    ...(b.serviceProviderName ? { serviceProviderName: b.serviceProviderName } : {}),
    // The settings rows its rates came from (configuration.md C3), kept by Payments.
    ...(b.settingRefs?.length ? { settingRefs: b.settingRefs.map((r) => ({ ...r })) } : {}),
    // Each withholding head (adaptability.md §4.3), beside the old fields it equals.
    ...(b.withholdings ? { withholdings: b.withholdings.map(withholdingWire) } : {}),
    // TC-07: the labour levies and their scope, only while a levy is on (absent, the wire is as before).
    ...(b.labourLevies?.length ? { labourLevies: b.labourLevies.map(labourLevyWire) } : {}),
    ...(b.labourLevyScope ? { labourLevyScope: { ...b.labourLevyScope } } : {}),
  };
}

/** Payments takes UUID idempotency keys: one derived from what the call is for. */
export function paymentsKey(...parts: string[]): string {
  const hex = createHash('sha256').update(parts.join(':')).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Payments' intent as Projects reads it. */
function intentOf(
  i: {
    id: string;
    holdId: string;
    status: string;
    expiresAt: string;
    checkout: Record<string, unknown>;
    methodRequested: FundingMethod | 'supplier_credit';
    amount: { amountPaise: string };
    paid: { amountPaise: string };
  },
  holds?: readonly { id: string; purposeRef: string }[],
): FundingIntent {
  // An order on supplier credit is Commerce's alone (supplier-credit.md D1): never a project's.
  if (i.methodRequested === 'supplier_credit') {
    throw new Error(`Payment intent ${i.id} is on supplier credit, which Projects never opens.`);
  }
  return {
    holds: holds?.map((h) => ({ holdId: h.id, purposeRef: h.purposeRef })) ?? [
      { holdId: i.holdId, purposeRef: '' },
    ],
    intentId: i.id,
    holdId: i.holdId,
    status: i.status as FundingIntent['status'],
    expiresAt: new Date(i.expiresAt),
    checkout: i.checkout,
    method: i.methodRequested,
    amountPaise: BigInt(i.amount.amountPaise),
    paidPaise: BigInt(i.paid.amountPaise),
  };
}

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

export function paymentsMilestones(
  payments: ReturnType<typeof createPaymentsClient>,
  /**
   * When an intent made now lapses, by its method (configuration.md S3); a deposit into bank
   * escrow takes the bank transfer's window.
   */
  expiry?: (method: 'checkout' | 'bank_transfer') => Date,
): MilestonePayments {
  /** Payments' own refusals pass through; its outages and network failures become a 503. */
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
    async createIntent(input, key) {
      const contribution = input.contributionPaise ?? 0n;
      if (
        contribution > 0n &&
        (input.shares || input.escrow || (input.method ?? 'checkout') !== 'checkout')
      ) {
        throw new RangeError('A contribution goes with a checkout of one hold only.');
      }
      const res = await reach(() =>
        payments.POST('/v1/payment-intents', {
          params: { header: { 'idempotency-key': key } },
          body: {
            customerRef: input.customerRef as `usr_${string}`,
            purpose: input.purpose,
            purposeRef: input.purposeRef,
            amountPaise: String(input.amountPaise),
            ...(paymentsMethodOf(input.method ?? 'checkout', !!input.escrow) === 'bank_transfer'
              ? { method: 'bank_transfer' as const }
              : {}),
            ...(input.escrow
              ? {
                  method: 'bank_escrow' as const,
                  escrow: {
                    projectRef: input.escrow.projectRef as `prj_${string}`,
                    vendorRef: input.escrow.vendorRef as `org_${string}`,
                  },
                }
              : {}),
            ...(input.shares
              ? {
                  shares: input.shares.map((s) => ({
                    purposeRef: s.purposeRef,
                    amountPaise: String(s.amountPaise),
                  })),
                }
              : {}),
            // One share for the whole hold, {Brand}'s contribution in it (promotions.md P2).
            ...(contribution > 0n
              ? {
                  shares: [
                    {
                      purposeRef: input.purposeRef,
                      amountPaise: String(input.amountPaise + contribution),
                      contributionPaise: String(contribution),
                    },
                  ],
                }
              : {}),
            ...(expiry
              ? {
                  // A deposit into escrow is a bank transfer too: it gets the transfer's window.
                  expiresAt: expiry(
                    paymentsMethodOf(input.method ?? 'checkout', !!input.escrow) === 'checkout'
                      ? 'checkout'
                      : 'bank_transfer',
                  ).toISOString(),
                }
              : {}),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return intentOf(res.data.intent, res.data.holds);
    },
    async cancelIntent(intentId) {
      const res = await reach(() =>
        payments.POST('/v1/payment-intents/{intentId}/cancel', {
          params: { path: { intentId } },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async intent(intentId) {
      const res = await reach(() =>
        payments.GET('/v1/payment-intents/{intentId}', { params: { path: { intentId } } }),
      );
      if (!res.data) throw fail(res);
      return intentOf(res.data);
    },
    async refund(holdId, amountPaise, reason, key, disputeRef, contributionPaise) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/refund', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          body: {
            amountPaise: String(amountPaise),
            reason,
            ...(disputeRef ? { disputeRef } : {}),
            ...(contributionPaise ? { contributionPaise: String(contributionPaise) } : {}),
          },
        }),
      );
      if (!res.data) throw fail(res);
      return { status: res.data.status };
    },
    async heldPaise(holdId) {
      const res = await reach(() =>
        payments.GET('/v1/holds/{holdId}', { params: { path: { holdId } } }),
      );
      if (!res.data) throw fail(res);
      // FG-12 (money-edges.md M1): less what part releases already paid out of it.
      return (
        BigInt(res.data.amount.amountPaise) -
        BigInt(res.data.refunded.amountPaise) -
        BigInt(res.data.releasedInParts?.amountPaise ?? '0')
      );
    },
    async release(holdId, breakdown) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/release', {
          params: { path: { holdId } },
          body: breakdownWire(breakdown),
        }),
      );
      if (!res.data) throw fail(res);
    },
    async earn(holdId, supply, key) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/earn', {
          params: { path: { holdId }, header: { 'idempotency-key': key } },
          body: {
            description: supply.description,
            sacCode: supply.sacCode,
            taxablePaise: String(supply.taxablePaise),
            gstPaise: String(supply.gstPaise),
            gstRateBps: supply.gstRateBps,
            customerStateCode: supply.customerStateCode,
          },
        }),
      );
      if (!res.response.ok) throw fail(res);
    },
    async scheduleAutoRelease(holdId, at, breakdown) {
      const res = await reach(() =>
        payments.PATCH('/v1/holds/{holdId}/auto-release', {
          params: { path: { holdId } },
          body: { autoReleaseAt: at.toISOString(), breakdown: breakdownWire(breakdown) },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async dispute(holdId, disputeRef) {
      const res = await reach(() =>
        payments.POST('/v1/holds/{holdId}/dispute', {
          params: { path: { holdId } },
          body: { disputeRef },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async clearDispute(holdId, disputeRef) {
      const res = await reach(() =>
        payments.DELETE('/v1/holds/{holdId}/dispute', {
          params: { path: { holdId } },
          body: { disputeRef },
        }),
      );
      if (!res.data) throw fail(res);
    },
    async grossThisYear(partyRef) {
      const res = await reach(() =>
        payments.GET('/v1/parties/{partyRef}/tax-summary', { params: { path: { partyRef } } }),
      );
      if (!res.data) throw fail(res);
      return BigInt(res.data.gross.amountPaise);
    },
    async holdState(holdId) {
      const res = await reach(() =>
        payments.GET('/v1/holds/{holdId}', { params: { path: { holdId } } }),
      );
      if (!res.data) throw fail(res);
      // A hold refund's money, with any promotion contribution it returned (as `refunded` counts).
      const completed = res.data.refunds
        .filter((r) => r.kind === 'hold' && r.status === 'completed')
        .reduce(
          (sum, r) => sum + BigInt(r.amount.amountPaise) + BigInt(r.contribution.amountPaise),
          0n,
        );
      return {
        status: res.data.status,
        amountPaise: BigInt(res.data.amount.amountPaise),
        refundedPaise: BigInt(res.data.refunded.amountPaise),
        refundsCompletedPaise: completed,
        contributionPaise: BigInt(res.data.contribution.amountPaise),
        contributionReturnedPaise: BigInt(res.data.contributionReturned.amountPaise),
      };
    },
    async holdView(holdId) {
      const res = await reach(() =>
        payments.GET('/v1/holds/{holdId}', { params: { path: { holdId } } }),
      );
      if (!res.data) throw fail(res);
      const at = (value: string | null) => (value ? new Date(value) : null);
      return {
        id: res.data.id,
        status: res.data.status,
        amountPaise: BigInt(res.data.amount.amountPaise),
        heldAt: at(res.data.heldAt),
        releasedAt: at(res.data.releasedAt),
        disputes: res.data.disputes.map((d) => ({
          ref: d.disputeRef,
          openedAt: new Date(d.openedAt),
        })),
        refunds: res.data.refunds.map((r) => ({
          id: r.id,
          kind: r.kind,
          amountPaise: BigInt(r.amount.amountPaise),
          contributionPaise: BigInt(r.contribution.amountPaise),
          status: r.status,
          reason: r.reason,
          failureCode: r.failureCode,
          createdAt: new Date(r.createdAt),
          completedAt: at(r.completedAt),
        })),
        payments: res.data.payments.map((p) => ({
          intentId: p.intentId,
          kind: p.kind,
          amountPaise: BigInt(p.amount.amountPaise),
          capturedAt: at(p.capturedAt),
          refundedPaise: BigInt(p.refunded.amountPaise),
        })),
      };
    },
    async payoutsOfHold(holdId) {
      const res = await reach(() =>
        payments.GET('/v1/holds/{holdId}/payouts', { params: { path: { holdId } } }),
      );
      if (!res.data) throw fail(res);
      return res.data.payouts.map((p) => ({
        id: p.id,
        amountPaise: BigInt(p.amount.amountPaise),
        status: p.status,
        settledAt: p.settledAt ? new Date(p.settledAt) : null,
        createdAt: new Date(p.createdAt),
        instructedAt: p.instructedAt ? new Date(p.instructedAt) : null,
        transferRef: p.providerTransferRef,
        utr: p.utr ?? null,
        waiting: p.status === 'pending' && p.lastError !== null,
      }));
    },
    async releasedWith(holdId) {
      const res = await reach(() =>
        payments.GET('/v1/holds/{holdId}/release', { params: { path: { holdId } } }),
      );
      if (res.response.status === 404) return null;
      if (!res.data) throw fail(res);
      return {
        breakdown: res.data.breakdown,
        releasedAt: new Date(res.data.releasedAt),
        payouts: res.data.payouts.map((p) => ({
          id: p.id,
          amountPaise: BigInt(p.amount.amountPaise),
          status: p.status,
          settledAt: p.settledAt ? new Date(p.settledAt) : null,
          createdAt: new Date(p.createdAt),
          instructedAt: p.instructedAt ? new Date(p.instructedAt) : null,
          transferRef: p.providerTransferRef,
          utr: p.utr ?? null,
          waiting: p.status === 'pending' && p.lastError !== null,
        })),
      };
    },
    async invoicesFor(holdIds) {
      const one = async (holdId: string): Promise<HoldInvoice[]> => {
        const res = await reach(() =>
          payments.GET('/v1/invoices', { params: { query: { holdId } } }),
        );
        if (!res.data) throw fail(res);
        return res.data.invoices.map((i) => ({
          id: i.id,
          number: i.number,
          kind: i.kind,
          holdId: i.holdId,
          recipientRef: i.recipientRef,
          issuedAt: new Date(i.issuedAt),
          documentMediaId: i.documentMediaId,
        }));
      };
      const ids = [...new Set(holdIds)];
      const out: HoldInvoice[] = [];
      for (let at = 0; at < ids.length; at += INVOICE_CALLS_AT_ONCE) {
        const pages = await Promise.all(ids.slice(at, at + INVOICE_CALLS_AT_ONCE).map(one));
        out.push(...pages.flat());
      }
      return out;
    },
  };
}

/** Where PAYMENTS_URL is not set: no money moves. */
export function unavailableMilestonePayments(): MilestonePayments {
  const down = async (): Promise<never> => {
    throw paymentsDown();
  };
  return {
    createIntent: down,
    intent: down,
    cancelIntent: down,
    refund: down,
    heldPaise: down,
    release: down,
    earn: down,
    scheduleAutoRelease: down,
    dispute: down,
    clearDispute: down,
    grossThisYear: down,
    releasedWith: down,
    holdState: down,
    holdView: down,
  };
}
