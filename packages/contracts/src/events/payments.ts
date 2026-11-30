// Payments & Ledger events (docs/design/payments-ledger.md §8). Amounts travel as paise strings.
import { z } from 'zod';
import { defineEvent } from './define-event';

export const LedgerEntryPostedV1 = defineEvent(
  'payments.entry.posted.v1',
  z.object({
    entryId: z.string().startsWith('je_'),
    kind: z.string(),
    sourceType: z.string(),
    sourceId: z.string(),
    effectiveAt: z.iso.datetime(),
  }),
);

const Paise = z.string().regex(/^\d+$/);
/**
 * `enquiry_booking`: a booking hold on an enquiry line (adaptability.md §5.2, D-ADAPT-8).
 * `inspection`: a project's inspection fee, {Brand}'s own supply (inspection-fees.md §5); an earned
 * one is released with `payeeRef` `platform` and no payouts. `design_fee`: a designer's fee milestone
 * (design-fees-escrow.md, TP-03).
 */
const Purpose = z.enum([
  'order',
  'milestone',
  'quick_job',
  'payment_link',
  'enquiry_booking',
  'inspection',
  'design_fee',
]);

/** F1: the customer's payment reached the aggregator's escrow and the hold is funded. */
export const PaymentCapturedV1 = defineEvent(
  'payments.payment.captured.v1',
  z.object({
    intentId: z.string().startsWith('pi_'),
    holdId: z.string().startsWith('hold_'),
    customerRef: z.string(),
    purpose: Purpose,
    purposeRef: z.string(),
    amountPaise: Paise,
  }),
);

export const HoldHeldV1 = defineEvent(
  'payments.hold.held.v1',
  z.object({
    holdId: z.string().startsWith('hold_'),
    purpose: Purpose,
    purposeRef: z.string(),
    /**
     * {Brand}'s contribution in the hold (promotions.md P2; an inspection fee's credit,
     * inspection-fees.md IF5); absent when there is none.
     */
    contributionPaise: Paise.optional(),
  }),
);

/**
 * A later payment was added to a held hold (partial-payments.md D4: an order's balance tops up
 * the hold its deposit opened). `amountPaise` is what the payment brought; `heldPaise` what the
 * hold holds after it (its amount less refunds).
 */
export const HoldToppedUpV1 = defineEvent(
  'payments.hold.topped_up.v1',
  z.object({
    holdId: z.string().startsWith('hold_'),
    purpose: Purpose,
    purposeRef: z.string(),
    intentId: z.string().startsWith('pi_'),
    amountPaise: Paise,
    heldPaise: Paise,
  }),
);

/** A refund reached the customer (full or partial); `holdStatus` says whether money remains held. */
export const HoldRefundedV1 = defineEvent(
  'payments.hold.refunded.v1',
  z.object({
    holdId: z.string().startsWith('hold_'),
    refundId: z.string().startsWith('rf_'),
    customerRef: z.string(),
    purpose: Purpose,
    purposeRef: z.string(),
    amountPaise: Paise,
    holdStatus: z.string(),
    /** {Brand}'s contribution returned with it (promotions.md P5); absent when there was none. */
    contributionPaise: Paise.optional(),
  }),
);

/**
 * A refund to the source of a hold's payment that {Brand} funds (samples.md S6): the hold itself
 * is untouched, whatever its state. Under `payments.hold.` so it reaches core-api's queue.
 */
export const HoldPlatformRefundedV1 = defineEvent(
  'payments.hold.platform_refunded.v1',
  z.object({
    holdId: z.string().startsWith('hold_'),
    refundId: z.string().startsWith('rf_'),
    customerRef: z.string(),
    purpose: Purpose,
    purposeRef: z.string(),
    amountPaise: Paise,
    reason: z.string(),
  }),
);

export const RefundFailedV1 = defineEvent(
  'payments.refund.failed.v1',
  z.object({
    refundId: z.string().startsWith('rf_'),
    holdId: z.string().startsWith('hold_'),
    customerRef: z.string(),
    amountPaise: Paise,
    failureCode: z.string(),
  }),
);

/** The customer did not pay in time; the hold is void and the order or milestone can be retried. */
export const IntentExpiredV1 = defineEvent(
  'payments.intent.expired.v1',
  z.object({
    intentId: z.string().startsWith('pi_'),
    holdId: z.string().startsWith('hold_'),
    purpose: Purpose,
    purposeRef: z.string(),
  }),
);

/** F2/F3 posted: the hold is releasing and its payouts are on their way to the payee. */
export const HoldReleasedV1 = defineEvent(
  'payments.hold.released.v1',
  z.object({
    holdId: z.string().startsWith('hold_'),
    customerRef: z.string(),
    purpose: Purpose,
    purposeRef: z.string(),
    payeeRef: z.string(),
    releasedPaise: Paise,
    payoutIds: z.array(z.string().startsWith('pay_')),
  }),
);

/** F4: the aggregator settled a payout to the payee's linked account. */
export const PayoutSettledV1 = defineEvent(
  'payments.payout.settled.v1',
  z.object({
    payoutId: z.string().startsWith('pay_'),
    holdId: z.string().startsWith('hold_'),
    payeeRef: z.string(),
    amountPaise: Paise,
  }),
);

/** A payout failed; the money stays in vendor_payable until Finance retries it. */
export const PayoutFailedV1 = defineEvent(
  'payments.payout.failed.v1',
  z.object({
    payoutId: z.string().startsWith('pay_'),
    holdId: z.string().startsWith('hold_'),
    payeeRef: z.string(),
    amountPaise: Paise,
    failureCode: z.string(),
  }),
);

export const SubmerchantActivatedV1 = defineEvent(
  'payments.submerchant.activated.v1',
  z.object({ partyRef: z.string(), partyKind: z.enum(['vendor', 'seller']) }),
);

// The Pro subscription's billing (pro-subscription.md §5): ids only, under `payments.subscription.`
// so they reach core-api's queue, where Network moves the business's plan.
const SubscriptionRef = z.object({
  subscriptionId: z.string().startsWith('bsu_'),
  partyRef: z.string().startsWith('org_'),
  /**
   * Set on a project's monthly workspace fee (project-billing.md §5, TV-03), with its project;
   * absent on the Pro plan's, as before.
   */
  purpose: z.literal('project_fee').optional(),
  subjectRef: z.string().startsWith('prj_').optional(),
});

/** The vendor authorised the mandate at the aggregator; the first charge comes at its start. */
export const SubscriptionAuthorisedV1 = defineEvent(
  'payments.subscription.authorised.v1',
  SubscriptionRef,
);

/** A monthly charge, recorded with its journal entry and {Brand}'s invoice (P4). */
export const SubscriptionChargedV1 = defineEvent(
  'payments.subscription.charged.v1',
  SubscriptionRef.extend({
    chargeId: z.string().startsWith('bch_'),
    invoiceId: z.string().startsWith('inv_'),
    amountPaise: Paise,
    periodStart: z.iso.datetime(),
    periodEnd: z.iso.datetime(),
  }),
);

/** The aggregator stopped retrying a failed charge. */
export const SubscriptionHaltedV1 = defineEvent('payments.subscription.halted.v1', SubscriptionRef);

/** No more charges: cancelled by Network or at the bank, or run to its last one. */
export const SubscriptionCancelledV1 = defineEvent(
  'payments.subscription.cancelled.v1',
  SubscriptionRef,
);

/** Reconciliation found a disagreement; Finance explains it or writes it off. */
export const ReconciliationBreakFoundV1 = defineEvent(
  'payments.reconciliation.break_found.v1',
  z.object({
    runId: z.string().startsWith('rr_'),
    breakId: z.string().startsWith('rb_'),
    kind: z.string(),
    amountPaise: Paise,
  }),
);

/** Why a payment is returned to where it came from, unapplied (refundExcess's reasons). */
export const PAYMENT_RETURN_REASONS = [
  'duplicate_payment',
  'late_payment',
  'bank_transfer_short',
  'bank_transfer_excess',
  'emi_plan_mismatch',
  'other',
] as const;

/**
 * A payment, or the part of one not applied, is going back to the account or card it came from
 * (material-bank-transfer.md §8, FG-10 H8): the customer hears of it with why. Never the account.
 */
export const PaymentReturnedV1 = defineEvent(
  'payments.payment.returned.v1',
  z.object({
    refundId: z.string().startsWith('rf_'),
    holdId: z.string().startsWith('hold_'),
    customerRef: z.string(),
    purpose: Purpose,
    purposeRef: z.string(),
    amountPaise: Paise,
    reason: z.enum(PAYMENT_RETURN_REASONS),
  }),
);
