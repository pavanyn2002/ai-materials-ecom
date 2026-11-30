// A customer's money at Payments, for their statement (TF-UI-11): every hold money reached and
// every refund made or on its way, read with core-api's service token (`payments:customer:read`,
// Payments' `getCustomerPaymentStatement`). Read only: nothing here moves money.
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';

/** What a hold pays for, as Payments names it (payments-ledger.md §4). */
export type HoldPurpose =
  | 'order'
  | 'milestone'
  | 'quick_job'
  | 'payment_link'
  | 'enquiry_booking'
  | 'inspection'
  | 'design_fee';

/** Where a hold's money sits: the aggregator, or a project's escrow bank account. */
export type Custody = 'pa' | 'escrow_bank' | 'supplier_credit';

/** A hold as the statement reads it; `status` is Payments' own, narrowed by the rules. */
export interface LedgerHold {
  id: string;
  customerRef: string;
  purpose: HoldPurpose;
  purposeRef: string;
  amountPaise: bigint;
  /** {Brand}'s promotion contribution in the hold: not the customer's money (promotions.md P5). */
  contributionPaise: bigint;
  status: string;
  custody: Custody;
  heldAt: Date | null;
  createdAt: Date;
}

export type RefundKind = 'hold' | 'excess_payment' | 'platform';

export interface LedgerRefund {
  id: string;
  kind: RefundKind;
  holdId: string;
  customerRef: string;
  amountPaise: bigint;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
}

/** The customer's statement at Payments, with its "wallet" totals (D12). */
export interface CustomerLedger {
  heldPaise: bigint;
  refundingPaise: bigint;
  /** The holds money reached, then each listed refund's hold when not among them. */
  holds: LedgerHold[];
  refunds: LedgerRefund[];
  /** More holds or refunds than Payments lists (its 200 newest of each). */
  truncated: boolean;
}

export interface CustomerLedgerGateway {
  /** `requestId` names the customer's request in the log should Payments fail. */
  statement(customerRef: string, requestId?: string): Promise<CustomerLedger>;
}

export const ledgerUnavailable = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

/**
 * Payments over HTTP. Every failure is an outage to the customer: the read is their own, so a
 * refusal (core-api's token lacking the permission) is a fault of ours, never theirs. Each is
 * logged with what failed and the request, never an amount or the customer.
 */
export function paymentsCustomerLedger(
  payments: ReturnType<typeof createPaymentsClient>,
  logger?: Logger | false,
): CustomerLedgerGateway {
  const failed = (
    requestId: string | undefined,
    failure: { status: number } | { errorClass: string },
  ) => {
    if (logger) {
      logger.warn({ ...failure, ...(requestId ? { requestId } : {}) }, 'customer statement failed');
    }
    return ledgerUnavailable();
  };
  return {
    async statement(customerRef, requestId) {
      const res = await payments
        .GET('/v1/customers/{customerRef}/statement', { params: { path: { customerRef } } })
        .catch((error: unknown) => {
          const errorClass = error instanceof Error ? error.name : typeof error;
          throw failed(requestId, { errorClass });
        });
      if (!res.data) throw failed(requestId, { status: res.response.status });
      const at = (value: string | null) => (value ? new Date(value) : null);
      return {
        heldPaise: BigInt(res.data.heldPaise),
        refundingPaise: BigInt(res.data.refundingPaise),
        holds: res.data.holds.map((h) => ({
          id: h.id,
          customerRef: h.customerRef,
          purpose: h.purpose,
          purposeRef: h.purposeRef,
          amountPaise: BigInt(h.amount.amountPaise),
          contributionPaise: BigInt(h.contribution.amountPaise),
          status: h.status,
          custody: h.custody,
          heldAt: at(h.heldAt),
          createdAt: new Date(h.createdAt),
        })),
        refunds: res.data.refunds.map((r) => ({
          id: r.id,
          kind: r.kind,
          holdId: r.holdId,
          customerRef: r.customerRef,
          amountPaise: BigInt(r.amount.amountPaise),
          status: r.status,
          createdAt: new Date(r.createdAt),
          completedAt: at(r.completedAt),
        })),
        truncated: res.data.truncated,
      };
    },
  };
}

/** Where PAYMENTS_URL is not set: the statement answers as an outage would. */
export function unavailableCustomerLedger(): CustomerLedgerGateway {
  return {
    async statement() {
      throw ledgerUnavailable();
    },
  };
}
