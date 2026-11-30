// What a seller order's money looks like to its buyer and to its supplier (docs/design/
// payment-visibility.md Y1 to Y3; plan TD-12), worked out from Commerce's order and Payments'
// hold, refunds and payouts. Pure: unit-tested; the service reads the facts.

/** Payments' hold states (payments-ledger.md §4.1). */
export type HoldStatus =
  'requested' | 'held' | 'releasing' | 'released' | 'refunding' | 'refunded' | 'void';

/** A refund of the hold as Payments lists it. */
export interface HoldRefundFact {
  id: string;
  kind: 'hold' | 'excess_payment' | 'platform';
  /** The customer's money it returns. */
  amountPaise: bigint;
  /** {Brand}'s promotion contribution going back to {Brand} with it, never to the customer. */
  contributionPaise: bigint;
  /** awaiting_approval, requested, instructed, completed, failed or rejected. */
  status: string;
  /** Why it was asked; an excess-payment refund's says why the payment came back (TD-13). */
  reason?: string | undefined;
  failureCode: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

/**
 * material-bank-transfer.md T12 (TD-13): why Payments returned a payment (its excess-payment
 * refund's reason): a short transfer, the excess of one, one after the order closed, or a second.
 */
export const RETURNED_AS = ['short', 'excess', 'late', 'duplicate', 'other'] as const;
export type ReturnedAs = (typeof RETURNED_AS)[number];

export function returnedAs(reason: string | undefined): ReturnedAs {
  switch (reason) {
    case 'bank_transfer_short':
      return 'short';
    case 'bank_transfer_excess':
      return 'excess';
    case 'late_payment':
      return 'late';
    case 'duplicate_payment':
      return 'duplicate';
    default:
      return 'other';
  }
}

/** An open dispute on the hold: its reference and when it was opened. */
export interface HoldDisputeFact {
  ref: string;
  openedAt: Date;
}

/** The order's hold at Payments. */
export interface HoldFact {
  id: string;
  status: HoldStatus;
  amountPaise: bigint;
  heldAt: Date | null;
  releasedAt: Date | null;
  disputes: readonly HoldDisputeFact[];
  refunds: readonly HoldRefundFact[];
}

/** A payout of the released hold. */
export interface PayoutFact {
  id: string;
  amountPaise: bigint;
  /** pending, instructed, settled or failed. */
  status: string;
  createdAt: Date | null;
  instructedAt: Date | null;
  settledAt: Date | null;
  /** The aggregator's transfer: the bank reference the supplier can quote. */
  transferRef: string | null;
  /** The bank's own reference (UTR) of the credit, where the aggregator gave one (FG-12, M3). */
  utr?: string | null | undefined;
  /** The payout waits for its payee (an account to activate or replace). */
  waiting: boolean;
}

// ---------------------------------------------------------------------------------------------
// The buyer (Y1)

export const BUYER_PAYMENT_STATES = [
  'initiated',
  'failed',
  'confirmed',
  'refund_pending',
  'refunded',
] as const;
export type BuyerPaymentState = (typeof BUYER_PAYMENT_STATES)[number];

/** A refund as the buyer reads it: asked for, settled, or failed (and being sent again). */
export const REFUND_VIEW_STATES = ['requested', 'settled', 'failed'] as const;
export type RefundViewState = (typeof REFUND_VIEW_STATES)[number];

export const BUYER_EVENTS = [
  'initiated',
  'confirmed',
  'failed',
  'refund_requested',
  'refund_settled',
] as const;
export type BuyerEvent = (typeof BUYER_EVENTS)[number];

/** Payments' refund state as the buyer reads it; a rejected refund is none. I2: only completed is settled. */
export function refundViewState(status: string): RefundViewState | null {
  if (status === 'completed') return 'settled';
  if (status === 'failed') return 'failed';
  if (status === 'rejected') return null;
  return 'requested';
}

/**
 * A return or credit Commerce owes the buyer that is not at Payments as an asked refund now: its
 * goods are back and the refund waits (for the supplier's inspection, to be asked again after a
 * failure, or for Ops when the supplier was already paid).
 */
export interface RefundWait {
  ref: string;
  amountPaise: bigint;
  since: Date;
}

export interface BuyerRefundView {
  ref: string;
  /** `hold`: the order's money; `platform`: {Brand}'s own (a sample fee); `waiting`: Commerce's. */
  source: 'hold' | 'excess_payment' | 'platform' | 'waiting';
  status: RefundViewState;
  amountPaise: bigint;
  requestedAt: Date;
  settledAt: Date | null;
  /** A payment Payments returned (`excess_payment`): why (TD-13); null for the order's refunds. */
  returnedAs: ReturnedAs | null;
}

export interface BuyerPayment {
  state: BuyerPaymentState;
  orderPaise: bigint;
  paidPaise: bigint;
  refundPendingPaise: bigint;
  refundedPaise: bigint;
  outstandingPaise: bigint;
  /** Approved extra charges not yet collected, before GST (TD-09 F6; collected by TD-16). */
  extrasPaise: bigint;
  /**
   * A second payment of the order returned to the buyer (Payments' excess-payment refund, which
   * it files under the hold): never the order's own refund, so outside the state and the amounts
   * above (review 4).
   */
  duplicatePaise: bigint;
  refunds: BuyerRefundView[];
  timeline: { event: BuyerEvent; at: Date; amountPaise: bigint | null; ref: string | null }[];
}

export interface BuyerFacts {
  checkout: {
    status: 'pending_payment' | 'paid' | 'lapsed';
    createdAt: Date;
    paidAt: Date | null;
    lapsedAt: Date | null;
    intentId: string;
  };
  /** What this seller's part costs the buyer: goods, freight and their GST, less promotions. */
  orderPaise: bigint;
  /** Payments' refunds of the hold; none before payment. */
  refunds: readonly HoldRefundFact[];
  waiting: readonly RefundWait[];
  extrasPaise: bigint;
}

const sum = (values: readonly bigint[]) => values.reduce((acc, v) => acc + v, 0n);

export function buyerPayment(f: BuyerFacts): BuyerPayment {
  const refunds: BuyerRefundView[] = [];
  for (const r of f.refunds) {
    const status = refundViewState(r.status);
    if (!status) continue;
    refunds.push({
      ref: r.id,
      source: r.kind,
      status,
      amountPaise: r.amountPaise,
      requestedAt: r.createdAt,
      settledAt: status === 'settled' ? r.completedAt : null,
      returnedAs: r.kind === 'excess_payment' ? returnedAs(r.reason) : null,
    });
  }
  for (const w of f.waiting) {
    refunds.push({
      ref: w.ref,
      source: 'waiting',
      status: 'requested',
      amountPaise: w.amountPaise,
      requestedAt: w.since,
      settledAt: null,
      returnedAs: null,
    });
  }
  refunds.sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  const paid = f.checkout.status === 'paid';
  const own = refunds.filter((r) => r.source !== 'excess_payment');
  const refundPendingPaise = sum(
    own.filter((r) => r.status === 'requested').map((r) => r.amountPaise),
  );
  const refundedPaise = sum(own.filter((r) => r.status === 'settled').map((r) => r.amountPaise));
  const duplicatePaise = sum(
    refunds
      .filter((r) => r.source === 'excess_payment' && r.status !== 'failed')
      .map((r) => r.amountPaise),
  );
  const state: BuyerPaymentState =
    f.checkout.status === 'pending_payment'
      ? 'initiated'
      : f.checkout.status === 'lapsed'
        ? 'failed'
        : refundPendingPaise > 0n
          ? 'refund_pending'
          : refundedPaise > 0n
            ? 'refunded'
            : 'confirmed';
  const timeline: BuyerPayment['timeline'] = [
    {
      event: 'initiated',
      at: f.checkout.createdAt,
      amountPaise: f.orderPaise,
      ref: f.checkout.intentId,
    },
  ];
  if (f.checkout.paidAt) {
    timeline.push({
      event: 'confirmed',
      at: f.checkout.paidAt,
      amountPaise: f.orderPaise,
      ref: f.checkout.intentId,
    });
  }
  if (f.checkout.status === 'lapsed' && f.checkout.lapsedAt) {
    timeline.push({
      event: 'failed',
      at: f.checkout.lapsedAt,
      amountPaise: null,
      ref: f.checkout.intentId,
    });
  }
  for (const r of refunds) {
    timeline.push({
      event: 'refund_requested',
      at: r.requestedAt,
      amountPaise: r.amountPaise,
      ref: r.ref,
    });
    if (r.settledAt) {
      timeline.push({
        event: 'refund_settled',
        at: r.settledAt,
        amountPaise: r.amountPaise,
        ref: r.ref,
      });
    }
  }
  timeline.sort((a, b) => a.at.getTime() - b.at.getTime());
  return {
    state,
    orderPaise: f.orderPaise,
    paidPaise: paid ? f.orderPaise : 0n,
    refundPendingPaise,
    refundedPaise,
    outstandingPaise: f.checkout.status === 'pending_payment' ? f.orderPaise : 0n,
    extrasPaise: paid ? f.extrasPaise : 0n,
    duplicatePaise,
    refunds,
    timeline,
  };
}

// ---------------------------------------------------------------------------------------------
// The supplier (Y2)

export const SUPPLIER_PAYOUT_STATES = [
  'held',
  'disputed',
  'payable',
  'payout_pending',
  'paid',
  'none',
] as const;
export type SupplierPayoutState = (typeof SUPPLIER_PAYOUT_STATES)[number];

/** Why the money waits: a buyer's claim or return, the site's receipt, or the platform's freeze. */
export const DISPUTE_REASONS = ['claim', 'return', 'receiving', 'platform'] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

/** A payout as the supplier reads it. */
export const PAYOUT_VIEW_STATES = ['pending', 'sent', 'paid', 'failed'] as const;
export type PayoutViewState = (typeof PAYOUT_VIEW_STATES)[number];

export function payoutViewState(status: string): PayoutViewState {
  if (status === 'settled') return 'paid';
  if (status === 'instructed') return 'sent';
  if (status === 'failed') return 'failed';
  return 'pending';
}

/** Receiving's dispute reference on an order's hold (goods-receiving.md R10). */
export const receivingRef = (orderId: string) => `receiving:${orderId}`;

/**
 * Y2: each open dispute by its reason. Commerce's claims and returns dispute with the order's id
 * (which of them by what is live), receiving with its own reference; anything else is a freeze by
 * Ops, Support or Finance. A claim or return live in Commerce counts even before its dispute
 * reaches Payments. One reason once, at its earliest.
 */
export function disputeReasons(
  orderId: string,
  disputes: readonly HoldDisputeFact[],
  live: { claimSince: Date | null; returnSince: Date | null },
): { reason: DisputeReason; since: Date }[] {
  const found = new Map<DisputeReason, Date>();
  const add = (reason: DisputeReason, since: Date) => {
    const known = found.get(reason);
    if (!known || since < known) found.set(reason, since);
  };
  for (const d of disputes) {
    if (d.ref === receivingRef(orderId)) add('receiving', d.openedAt);
    else if (d.ref === orderId) {
      if (live.returnSince) add('return', d.openedAt);
      else if (live.claimSince) add('claim', d.openedAt);
      else add('platform', d.openedAt);
    } else add('platform', d.openedAt);
  }
  if (live.claimSince && !found.has('claim')) add('claim', live.claimSince);
  if (live.returnSince && !found.has('return')) add('return', live.returnSince);
  return DISPUTE_REASONS.filter((r) => found.has(r)).map((reason) => ({
    reason,
    since: found.get(reason)!,
  }));
}

export interface SupplierFacts {
  order: {
    status: string;
    amountPaise: bigint;
    deliveredAt: Date | null;
    releaseAt: Date | null;
  };
  hold: HoldFact;
  reasons: readonly { reason: DisputeReason; since: Date }[];
  payouts: readonly PayoutFact[];
  /** Open recoveries' amounts (Y8). */
  owedBackPaise: bigint;
}

export interface SupplierPayout {
  state: SupplierPayoutState;
  goodsPaise: bigint;
  refundedPaise: bigint;
  heldPaise: bigint;
  payoutPendingPaise: bigint;
  paidPaise: bigint;
  owedBackPaise: bigint;
  payouts: {
    id: string;
    status: PayoutViewState;
    waiting: boolean;
    amountPaise: bigint;
    createdAt: Date | null;
    sentAt: Date | null;
    paidAt: Date | null;
    bankRef: string | null;
    /** FG-12 (M3): the bank's UTR of the credit to the supplier, once paid, where reported. */
    utr: string | null;
  }[];
}

const GONE: readonly string[] = ['cancelled', 'refunding', 'refunded', 'pending_payment'];

export function supplierPayout(f: SupplierFacts): SupplierPayout {
  const { hold, order } = f;
  // Money that left the hold for the buyer, or is on its way back to them (and {Brand}'s share).
  const refundedPaise = sum(
    hold.refunds
      .filter((r) => r.kind === 'hold' && r.status !== 'failed' && r.status !== 'rejected')
      .map((r) => r.amountPaise + r.contributionPaise),
  );
  const released = hold.status === 'releasing' || hold.status === 'released';
  const left = hold.amountPaise - refundedPaise;
  const heldPaise =
    (hold.status === 'held' || hold.status === 'refunding') && left > 0n ? left : 0n;
  const paidPaise = sum(f.payouts.filter((p) => p.status === 'settled').map((p) => p.amountPaise));
  const payoutPendingPaise = sum(
    f.payouts.filter((p) => p.status !== 'settled').map((p) => p.amountPaise),
  );
  const state: SupplierPayoutState = released
    ? f.payouts.length > 0 && f.payouts.every((p) => p.status === 'settled')
      ? 'paid'
      : 'payout_pending'
    : GONE.includes(order.status) || hold.status === 'refunded' || hold.status === 'void'
      ? 'none'
      : f.reasons.length > 0 || order.status === 'claimed' || order.status === 'returning'
        ? 'disputed'
        : order.deliveredAt
          ? 'payable'
          : 'held';
  return {
    state,
    goodsPaise: order.amountPaise,
    refundedPaise,
    heldPaise,
    payoutPendingPaise,
    paidPaise,
    owedBackPaise: f.owedBackPaise,
    payouts: f.payouts.map((p) => ({
      id: p.id,
      status: payoutViewState(p.status),
      waiting: p.waiting && p.status === 'pending',
      amountPaise: p.amountPaise,
      createdAt: p.createdAt,
      sentAt: p.instructedAt,
      paidAt: p.settledAt,
      bankRef: p.transferRef,
      utr: p.utr ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Documents (Y3)

/** Payments' invoice kinds a party may see on its order; the other party's are never listed. */
const DOCUMENT_KINDS = {
  buyer: ['supply', 'credit_note', 'debit_note', 'platform_fee'],
  supplier: ['supply', 'credit_note', 'debit_note', 'commission'],
} as const satisfies Record<'buyer' | 'supplier', readonly string[]>;

export function documentsFor<T extends { kind: string }>(
  party: 'buyer' | 'supplier',
  invoices: readonly T[],
): T[] {
  const kinds: readonly string[] = DOCUMENT_KINDS[party];
  return invoices.filter((i) => kinds.includes(i.kind));
}
