// The payment aggregator boundary (payments-ledger.md §7). Adapters translate one aggregator's
// API and webhooks into these provider-neutral shapes; nothing else in the service knows which
// aggregator is in use.

/** A webhook, parsed into what the ledger acts on. Amounts are paise as decimal strings. */
export type ProviderEvent =
  | {
      type: 'payment.captured';
      providerOrderRef: string;
      providerPaymentRef: string;
      amountPaise: string;
      method?: string | undefined;
      /** The aggregator's offer the payment used (financing.md §4), where it reports one. */
      offerRef?: string | undefined;
      /** An EMI payment's plan length in months, where the aggregator reports it. */
      emiTenureMonths?: number | undefined;
      /** An EMI payment's issuing bank (e.g. `HDFC`), where the aggregator reports it. */
      emiIssuer?: string | undefined;
    }
  | {
      type: 'payment.failed';
      providerOrderRef: string;
      providerPaymentRef: string;
      failureCode: string;
    }
  | { type: 'refund.processed'; providerRefundRef: string; refundId?: string | undefined }
  | {
      type: 'refund.failed';
      providerRefundRef: string;
      refundId?: string | undefined;
      failureCode: string;
    }
  | {
      type: 'transfer.settled';
      providerTransferRef: string;
      payoutId?: string | undefined;
      /** The bank's reference (UTR) of the credit to the payee, where reported (FG-12, M3). */
      utr?: string | undefined;
    }
  | {
      type: 'transfer.failed';
      providerTransferRef: string;
      payoutId?: string | undefined;
      failureCode: string;
    }
  | {
      type: 'submerchant.updated';
      providerAccountRef: string;
      status: 'activated' | 'needs_clarification' | 'suspended';
    }
  /** A payment link was paid (invoices-and-tax.md §4): the ledger opens a hold for its payee. */
  | {
      type: 'payment_link.paid';
      providerLinkRef: string;
      providerOrderRef: string;
      providerPaymentRef: string;
      amountPaise: string;
      method?: string | undefined;
    }
  /** A bank transfer reached a virtual account (bank-transfers.md §3): one credit. */
  | {
      type: 'virtual_account.credited';
      providerVaRef: string;
      providerPaymentRef: string;
      amountPaise: string;
      /** The sending bank's reference (UTR), where reported (FG-12, money-edges.md M3). */
      utr?: string | undefined;
    }
  /**
   * The Pro subscription (pro-subscription.md §6): the vendor authorised the mandate at the
   * aggregator; no money moved yet.
   */
  | { type: 'subscription.authenticated'; providerSubscriptionRef: string }
  /** One of its monthly charges, for the period it pays (ISO instants). */
  | {
      type: 'subscription.charged';
      providerSubscriptionRef: string;
      providerPaymentRef: string;
      amountPaise: string;
      periodStart: string;
      periodEnd: string;
    }
  /** The aggregator stopped retrying a charge that failed. */
  | { type: 'subscription.halted'; providerSubscriptionRef: string }
  /** Cancelled at the aggregator (by us, or the mandate revoked), or run to its last charge. */
  | { type: 'subscription.cancelled'; providerSubscriptionRef: string }
  /** Recognised as genuine but not something the ledger acts on. */
  | { type: 'ignored'; rawType: string };

export type VerifiedWebhook =
  | { valid: false; reason: string }
  | { valid: true; eventId: string; rawType: string; event: ProviderEvent; payload: unknown };

export interface PaymentProvider {
  readonly name: string;
  /**
   * A hosted payment page for an off-platform client (compliance §5.2). Money lands in escrow
   * like any capture; the payee is paid by a transfer at release, never by the link itself.
   */
  createPaymentLink(input: {
    linkId: string;
    amountPaise: bigint;
    description: string;
    expiresAt: Date;
  }): Promise<{ providerLinkRef: string; shortUrl: string }>;
  createOrder(input: {
    intentId: string;
    amountPaise: bigint;
    customerRef: string;
    /**
     * A no-cost EMI checkout (financing.md §4): the order is paid by this EMI plan only, so the
     * interest {Brand} pays into its holds buys what it was for (F3).
     */
    emi?: EmiRestriction | undefined;
  }): Promise<{ providerOrderRef: string; checkout: Record<string, unknown> }>;
  /**
   * What the aggregator's checkout offers beyond paying in full (financing.md §1): its EMI plans
   * with their rates, pay-later providers and the bank offers it applies.
   */
  checkoutOptions(): Promise<CheckoutOptions>;
  /**
   * A virtual account for one bank-transfer intent (bank-transfers.md §4): its own account
   * number, IFSC and UPI ID, closing itself at `closeBy`. Idempotent on the intent.
   */
  createVirtualAccount(input: {
    intentId: string;
    amountPaise: bigint;
    customerRef: string;
    closeBy: Date;
  }): Promise<VirtualAccount>;
  /** Closes a virtual account so nothing more can be credited; closing twice is fine. */
  closeVirtualAccount(providerVaRef: string): Promise<void>;
  /** Idempotent on `refundId`: asking twice returns the same refund. */
  createRefund(input: {
    refundId: string;
    providerPaymentRef: string;
    amountPaise: bigint;
  }): Promise<{ providerRefundRef: string }>;
  /**
   * Moves money from the captured payment to the payee's linked account. `attemptKey` is the
   * payout id, or `<payout id>:retryN` after a manual retry. A payout is paid once: while a
   * transfer for `payoutId` exists that has not failed, that transfer is returned and nothing new
   * is created, whatever the key (a retry after a lost answer must not pay twice, R1-52).
   */
  createTransfer(input: {
    payoutId: string;
    attemptKey: string;
    providerPaymentRef: string;
    linkedAccountRef: string;
    amountPaise: bigint;
    /**
     * From {Brand}'s own balance at the aggregator instead of the payment: a hold {Brand} paid
     * into for a promotion, whose payment alone may not cover its payees (promotions.md §5).
     */
    fromBalance?: boolean | undefined;
    /** When the payout was made: none of its transfers is older (a direct transfer's search). */
    since?: Date | undefined;
  }): Promise<{ providerTransferRef: string }>;
  /**
   * Creates the payee's linked account; KYC and bank details go to the aggregator only. The same
   * `key` (the party ref by default; a replacement names its own) returns the same account.
   */
  onboardSubMerchant(input: SubMerchantKyc, key?: string): Promise<{ providerAccountRef: string }>;
  /** Closes a linked account so nothing more can be paid into it (SVC-17); closing twice is fine. */
  closeSubMerchant(providerAccountRef: string): Promise<void>;
  /**
   * A monthly plan of this total (pro-subscription.md §2): the aggregator charges subscriptions
   * by plan. The same `planId` (ours) returns the same plan.
   */
  createPlan(input: {
    planId: string;
    amountPaise: bigint;
    name: string;
  }): Promise<{ providerPlanRef: string }>;
  /**
   * A subscription to a plan, charged monthly from `startAt` up to `totalCount` times, for the
   * vendor to authorise at `authUrl`. Idempotent on `subscriptionId` (ours).
   */
  createSubscription(input: {
    subscriptionId: string;
    providerPlanRef: string;
    startAt: Date;
    totalCount: number;
  }): Promise<{ providerSubscriptionRef: string; authUrl: string }>;
  /** No more charges; cancelling twice is fine. */
  cancelSubscription(providerSubscriptionRef: string): Promise<void>;
  /** Checks the signature (and replay window, where the aggregator signs a time) first. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, unknown>, now: Date): VerifiedWebhook;
  /** Every transaction the aggregator settled on one IST day (`YYYY-MM-DD`). */
  fetchSettlementReport(reportDate: string): Promise<SettlementLine[]>;
  /**
   * The escrow balance attributable to {Brand} (I4). Not every aggregator offers it; without
   * it reconciliation checks transactions only (payments-ledger.md §13).
   */
  fetchEscrowBalance?(): Promise<{ balancePaise: bigint; asOf: Date } | null>;
}

/**
 * One settled transaction, provider-neutral. `settlement` lines are the aggregator paying
 * {Brand}'s own bank (F5); payment lines carry the aggregator's fee and tax on it (F8).
 */
export interface SettlementLine {
  type: 'payment' | 'refund' | 'transfer' | 'settlement' | 'adjustment';
  providerRef: string;
  amountPaise: bigint;
  feePaise: bigint;
  taxPaise: bigint;
  occurredAt: Date;
}

/** An order restricted to one EMI plan. */
export interface EmiRestriction {
  tenureMonths: number;
  /** The issuing bank's code (e.g. `HDFC`); any issuer of that length when absent. */
  issuer?: string | undefined;
}

/** One issuer's EMI plan: its length and the yearly interest the bank charges. */
export interface EmiPlan {
  issuer: string;
  issuerName: string;
  tenureMonths: number;
  /** Yearly interest in basis points (1,500 = 15%). */
  annualRateBps: number;
  /** The least order the plan takes. */
  minAmountPaise: bigint;
}

export interface PayLaterOption {
  provider: string;
  name: string;
  minAmountPaise: bigint;
  maxAmountPaise: bigint;
}

/** A bank's offer at the aggregator's checkout, funded by the bank (D23). */
export interface BankOffer {
  ref: string;
  title: string;
  issuer: string;
  method: 'card' | 'emi' | 'upi' | 'netbanking';
  /** A percentage off (with `maxDiscountPaise`) or a flat amount. */
  percentBps: number | null;
  flatPaise: bigint | null;
  maxDiscountPaise: bigint | null;
  minAmountPaise: bigint;
  validUntil: Date;
}

export interface CheckoutOptions {
  emiPlans: EmiPlan[];
  payLater: PayLaterOption[];
  offers: BankOffer[];
}

/** What the customer pays a bank transfer into. */
export interface VirtualAccount {
  providerVaRef: string;
  accountNumber: string;
  ifsc: string;
  beneficiaryName: string;
  upiId: string;
  /** The UPI QR's payload (`upi://pay?...`). */
  upiQr: string;
}

export interface SubMerchantKyc {
  partyRef: string;
  partyKind: 'vendor' | 'seller';
  /** As the aggregator classifies it, e.g. `individual`, `proprietorship`, `private_limited`. */
  businessType: string;
  legalName: string;
  pan: string;
  gstin?: string | undefined;
  email: string;
  phone?: string | undefined;
  bank: { accountNumber: string; ifsc: string; holderName: string };
}

/** The aggregator could not be reached or refused for a transient reason; safe to retry. */
export class ProviderUnavailableError extends Error {
  constructor(operation: string, cause?: unknown) {
    super(`Payment provider unavailable during ${operation}`, { cause });
    this.name = 'ProviderUnavailableError';
  }
}
