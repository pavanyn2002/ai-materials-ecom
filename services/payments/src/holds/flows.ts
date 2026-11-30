// Journal flows for holds (payments-ledger.md §5). Each returns the entry to post; amounts are
// signed paise (debit positive). F2/F3 lines come from releases/breakdown.ts.
import { Money } from '@platform/kernel';
import type { EntryInput, EntryLine } from '../ledger/journal';

const line = (account: string, amount: bigint, role: string, partyRef?: string) => ({
  account,
  amount: Money.ofPaise(amount),
  role,
  ...(partyRef ? { partyRef } : {}),
});

/**
 * F1: Dr funds_at_pa · Cr customer_holds[c]. Keyed by the aggregator's payment, not the intent.
 * With a promotion (promotions.md §5), {Brand}'s contribution funds the holds too: Dr
 * promotion_expense · Cr customer_holds[c], so each hold holds its order's full price.
 */
export const captureEntry = (input: {
  intentId: string;
  customerRef: string;
  providerPaymentRef: string;
  amountPaise: bigint;
  contributionPaise?: bigint;
  createdBy: string;
}): EntryInput => {
  const contribution = input.contributionPaise ?? 0n;
  return {
    idempotencyKey: `capture:${input.providerPaymentRef}`,
    kind: 'capture',
    source: { type: 'payment_intent', id: input.intentId },
    description:
      contribution > 0n
        ? "Customer payment captured into escrow, with the platform's promotion"
        : 'Customer payment captured into escrow',
    lines: [
      line('funds_at_pa', input.amountPaise, 'captured'),
      ...(contribution > 0n ? [line('promotion_expense', contribution, 'promotion')] : []),
      line('customer_holds', -(input.amountPaise + contribution), 'held', input.customerRef),
    ],
    createdBy: input.createdBy,
  };
};

interface RefundRef {
  id: string;
  customerRef: string;
  amountPaise: bigint;
  /** {Brand}'s contribution on the refunded part (promotions.md P5); 0 without a promotion. */
  contributionPaise?: bigint;
}

/**
 * F6: Dr customer_holds[c] · Cr refunds_payable[c]; {Brand}'s contribution on the refunded part
 * goes back to it: Dr customer_holds[c] · Cr promotion_expense.
 */
export const refundInstructedEntry = (refund: RefundRef, createdBy: string): EntryInput => {
  const contribution = refund.contributionPaise ?? 0n;
  return {
    idempotencyKey: `refund:${refund.id}`,
    kind: 'refund_instructed',
    source: { type: 'refund', id: refund.id },
    description: 'Refund instructed to the aggregator',
    lines: [
      line('customer_holds', refund.amountPaise + contribution, 'refund', refund.customerRef),
      line('refunds_payable', -refund.amountPaise, 'refund', refund.customerRef),
      ...(contribution > 0n
        ? [line('promotion_expense', -contribution, 'promotion_returned')]
        : []),
    ],
    createdBy,
  };
};

/**
 * F6 for a refund {Brand} funds (samples.md S6): Dr promotion_expense · Cr refunds_payable[c].
 * The hold is not touched: the money comes from {Brand}'s own balance at the aggregator.
 */
export const platformRefundInstructedEntry = (
  refund: RefundRef,
  createdBy: string,
): EntryInput => ({
  idempotencyKey: `refund:${refund.id}`,
  kind: 'refund_instructed',
  source: { type: 'refund', id: refund.id },
  description: 'Refund funded by the platform, instructed to the aggregator',
  lines: [
    line('promotion_expense', refund.amountPaise, 'platform_refund'),
    line('refunds_payable', -refund.amountPaise, 'refund', refund.customerRef),
  ],
  createdBy,
});

/** The platform-funded F6 reversed: the aggregator failed it, so {Brand} keeps its money. */
export const platformRefundFailedEntry = (
  refund: RefundRef & { entryId: string },
  createdBy: string,
): EntryInput => ({
  idempotencyKey: `refund-failed:${refund.id}`,
  kind: 'refund_failed',
  source: { type: 'refund', id: refund.id },
  description: 'Platform-funded refund failed at the aggregator',
  reversesEntryId: refund.entryId,
  lines: [
    line('promotion_expense', -refund.amountPaise, 'reverse:platform_refund'),
    line('refunds_payable', refund.amountPaise, 'reverse:refund', refund.customerRef),
  ],
  createdBy,
});

/**
 * Where a settled movement left from, and when: the aggregator by default; a bank-escrow hold's
 * money leaves `funds_at_escrow_bank` at the bank's own time (bank-escrow.md §5).
 */
export interface CustodyLeg {
  account?: 'funds_at_pa' | 'funds_at_escrow_bank' | undefined;
  effectiveAt?: Date | undefined;
}

/** F7: Dr refunds_payable[c] · Cr funds_at_pa (or funds_at_escrow_bank). */
export const refundCompletedEntry = (
  refund: RefundRef,
  createdBy: string,
  leg: CustodyLeg = {},
): EntryInput => ({
  idempotencyKey: `refund-completed:${refund.id}`,
  kind: 'refund_completed',
  source: { type: 'refund', id: refund.id },
  description:
    leg.account === 'funds_at_escrow_bank'
      ? 'Refund paid back to the customer by the escrow bank'
      : 'Refund paid back to the customer by the aggregator',
  lines: [
    line('refunds_payable', refund.amountPaise, 'refunded', refund.customerRef),
    line(leg.account ?? 'funds_at_pa', -refund.amountPaise, 'refunded'),
  ],
  createdBy,
  ...(leg.effectiveAt ? { effectiveAt: leg.effectiveAt } : {}),
});

/** F6 reversed: the aggregator failed the refund, so the money is held for the customer again. */
export const refundFailedEntry = (
  refund: RefundRef & { entryId: string },
  createdBy: string,
): EntryInput => {
  const contribution = refund.contributionPaise ?? 0n;
  return {
    idempotencyKey: `refund-failed:${refund.id}`,
    kind: 'refund_failed',
    source: { type: 'refund', id: refund.id },
    description: 'Refund failed at the aggregator; money held again',
    reversesEntryId: refund.entryId,
    lines: [
      line(
        'customer_holds',
        -(refund.amountPaise + contribution),
        'reverse:refund',
        refund.customerRef,
      ),
      line('refunds_payable', refund.amountPaise, 'reverse:refund', refund.customerRef),
      ...(contribution > 0n
        ? [line('promotion_expense', contribution, 'reverse:promotion_returned')]
        : []),
    ],
    createdBy,
  };
};

/** F2 (registered payee) or F3 (unregistered): one release per hold. */
export const releaseEntry = (
  input: { holdId: string; lines: EntryLine[]; unregistered: boolean },
  createdBy: string,
  requestId?: string,
): EntryInput => ({
  idempotencyKey: `release:${input.holdId}`,
  kind: input.unregistered ? 'release_9_5' : 'release',
  source: { type: 'hold', id: input.holdId },
  description: 'Hold released to the payee, with tax and commission lines',
  lines: input.lines,
  createdBy,
  requestId,
});

/**
 * F-earn (inspection-fees.md §4, IF3): an inspection's hold becomes {Brand}'s own revenue once the
 * inspection is done. Dr customer_holds[c] (what is left of the hold) · Cr platform_service_revenue
 * (taxable) · Cr gst_output_fees_payable (GST). Nothing is paid out: the money stays at the
 * aggregator as the platform's share and settles to {Brand}'s bank with it (F5). One per hold.
 */
export const earnEntry = (
  input: { holdId: string; customerRef: string; taxablePaise: bigint; gstPaise: bigint },
  createdBy: string,
  requestId?: string,
): EntryInput => ({
  idempotencyKey: `earn:${input.holdId}`,
  kind: 'earn',
  source: { type: 'hold', id: input.holdId },
  description: "Hold earned as the platform's revenue for its own service",
  lines: [
    line('customer_holds', input.taxablePaise + input.gstPaise, 'earned', input.customerRef),
    line('platform_service_revenue', -input.taxablePaise, 'platform_service'),
    ...(input.gstPaise > 0n
      ? [line('gst_output_fees_payable', -input.gstPaise, 'platform_service_gst')]
      : []),
  ],
  createdBy,
  requestId,
});

interface PayoutRef {
  id: string;
  payeeRef: string;
  amountPaise: bigint;
}

/** F4: Dr vendor_payable[v] · Cr funds_at_pa (or funds_at_escrow_bank). */
export const payoutSettledEntry = (
  payout: PayoutRef,
  createdBy: string,
  leg: CustodyLeg = {},
): EntryInput => ({
  idempotencyKey: `payout-settled:${payout.id}`,
  kind: 'payout_settled',
  source: { type: 'payout', id: payout.id },
  description:
    leg.account === 'funds_at_escrow_bank'
      ? 'Payout released to the payee by the escrow bank'
      : 'Payout settled to the payee by the aggregator',
  lines: [
    line('vendor_payable', payout.amountPaise, 'payout', payout.payeeRef),
    line(leg.account ?? 'funds_at_pa', -payout.amountPaise, 'payout'),
  ],
  createdBy,
  ...(leg.effectiveAt ? { effectiveAt: leg.effectiveAt } : {}),
});

/** F5: the aggregator paid {Brand}'s own bank. Dr platform_bank · Cr funds_at_pa. */
export const platformSettledEntry = (
  input: { settlementRef: string; amountPaise: bigint; lineId: string },
  createdBy: string,
): EntryInput => ({
  idempotencyKey: `pa-settlement:${input.settlementRef}`,
  kind: 'platform_settled',
  source: { type: 'settlement_line', id: input.lineId },
  description: 'Aggregator settled the platform share to the platform bank',
  lines: [
    line('platform_bank', input.amountPaise, 'settled'),
    line('funds_at_pa', -input.amountPaise, 'settled'),
  ],
  createdBy,
});

/**
 * F8: the aggregator's fee and GST on it. Dr pa_fees_expense · Dr itc_receivable · Cr funds_at_pa,
 * or Cr own_funds_at_pa for a Pro subscription's charge, which never was escrow
 * (pro-subscription.md U13).
 */
export const paFeeEntry = (
  input: {
    providerRef: string;
    feePaise: bigint;
    taxPaise: bigint;
    lineId: string;
    from?: 'funds_at_pa' | 'own_funds_at_pa' | undefined;
  },
  createdBy: string,
): EntryInput => ({
  idempotencyKey: `pa-fee:${input.providerRef}`,
  kind: 'pa_fee',
  source: { type: 'settlement_line', id: input.lineId },
  description: 'Aggregator fee and GST on a payment',
  lines: [
    line('pa_fees_expense', input.feePaise, 'fee'),
    line('itc_receivable', input.taxPaise, 'fee_gst'),
    line(input.from ?? 'funds_at_pa', -(input.feePaise + input.taxPaise), 'fee'),
  ].filter((l) => l.amount.amountPaise !== 0n),
  createdBy,
});
