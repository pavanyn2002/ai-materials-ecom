// Capture (payments-ledger.md §4.2, F1, §10). The money is at the aggregator whatever the intent
// says, so a capture always posts F1. A payment against a captured or expired intent is refunded
// straight away and a break is opened; a captured amount that differs opens AMOUNT_MISMATCH.
import {
  HoldHeldV1,
  HoldToppedUpV1,
  IntentExpiredV1,
  PaymentCapturedV1,
} from '@platform/contracts';
import type { Clock } from '@platform/kernel';
import { enqueueEvent, type Tx } from '@platform/outbox';
import { and, eq } from 'drizzle-orm';
import { newId } from '@platform/kernel';
import { bankTransferCredits, paymentIntents, refunds } from '../db/schema';
import { postEntry } from '../ledger/journal';
import type { ProviderEvent } from '../providers/types';
import { captureEntry } from './flows';
import { holdsOfIntent, type Intent } from './intents';
import { ParkedEventError, type RefundService } from './refunds';
import { audit, intentMachine, lockHold, openBreak, updateHold, utrOf, type Actor } from './shared';

type Captured = Extract<ProviderEvent, { type: 'payment.captured' }>;
type Credited = Extract<ProviderEvent, { type: 'virtual_account.credited' }>;
type Failed = Extract<ProviderEvent, { type: 'payment.failed' }>;

/**
 * F3 (financing.md §4): a payment of an EMI-only intent is the plan's when the aggregator reports
 * that method, length and (where the plan names one) issuer; anything missing is not.
 */
export function paidByPlan(
  event: Pick<Captured, 'method' | 'emiTenureMonths' | 'emiIssuer'>,
  plan: { tenureMonths: number; issuer?: string | undefined },
): boolean {
  return (
    event.method === 'emi' &&
    event.emiTenureMonths === plan.tenureMonths &&
    (plan.issuer === undefined || event.emiIssuer === plan.issuer)
  );
}

export function createCaptureHandlers(deps: { clock: Clock; refunds: RefundService }) {
  const { clock } = deps;

  async function lockIntent(tx: Tx, providerOrderRef: string): Promise<Intent> {
    const [intent] = await tx
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.providerOrderRef, providerOrderRef))
      .for('update');
    if (!intent) throw new ParkedEventError(`No payment intent for order ${providerOrderRef} yet.`);
    return intent;
  }

  async function fundHold(
    tx: Tx,
    intent: Intent,
    event: Captured,
    amount: bigint,
    entryId: string,
  ) {
    await tx
      .update(paymentIntents)
      .set({
        status: 'captured',
        capturedPaise: amount,
        providerPaymentRef: event.providerPaymentRef,
        method: event.method ?? null,
        offerRef: event.offerRef ?? null,
        capturedAt: clock.now(),
        updatedAt: clock.now(),
      })
      .where(eq(paymentIntents.id, intent.id));
    const shares = await holdsOfIntent(tx, intent.id);
    // One hold takes what was captured; a split intent's shares keep what each was for (§4.5).
    const split = shares.length > 1;
    const primary = await lockHold(tx, intent.holdId);
    const diff = amount - intent.amountPaise;
    for (const share of shares) {
      const hold = share.id === primary.id ? primary : await lockHold(tx, share.id);
      await updateHold(
        tx,
        hold,
        // A single hold takes what was captured, plus any contribution {Brand} pays into it.
        {
          status: 'held',
          amountPaise: split ? hold.amountPaise : amount + hold.contributionPaise,
          heldAt: clock.now(),
        },
        clock,
      );
      // A capture of another amount blocks every share's release until Finance explains it.
      if (diff !== 0n) {
        await openBreak(
          tx,
          {
            kind: 'AMOUNT_MISMATCH',
            amountPaise: diff < 0n ? -diff : diff,
            holdId: hold.id,
            ledgerRef: entryId,
            providerRef: event.providerPaymentRef,
            note: `Intent was for ${intent.amountPaise} paise; the aggregator captured ${amount}.`,
          },
          clock,
        );
      }
    }
    await enqueueEvent(
      tx,
      PaymentCapturedV1,
      {
        data: {
          intentId: intent.id,
          holdId: primary.id,
          customerRef: primary.customerRef,
          purpose: primary.purpose,
          purposeRef: primary.purposeRef,
          amountPaise: amount.toString(),
        },
        producer: 'payments',
      },
      clock,
    );
    for (const share of shares) {
      await enqueueEvent(
        tx,
        HoldHeldV1,
        {
          data: {
            holdId: share.id,
            purpose: share.purpose,
            purposeRef: share.purposeRef,
            ...(share.contributionPaise > 0n
              ? { contributionPaise: share.contributionPaise.toString() }
              : {}),
          },
          producer: 'payments',
        },
        clock,
      );
    }
  }

  /**
   * F3: a payment off an EMI-only intent's plan. Its money is at the aggregator, so F1 posts for
   * it without {Brand}'s contribution; the intent expires as an unpaid one does (every hold void,
   * `payments.intent.expired.v1` for each) and the payment is refunded in full to its source.
   */
  async function refuseOffPlan(
    tx: Tx,
    intent: Intent,
    event: Captured,
    amount: bigint,
    actor: Actor,
  ): Promise<string[]> {
    await postEntry(
      tx,
      captureEntry({
        intentId: intent.id,
        customerRef: intent.customerRef,
        providerPaymentRef: event.providerPaymentRef,
        amountPaise: amount,
        createdBy: actor.ref,
      }),
      clock,
    );
    intentMachine.assert(intent.status, 'expired');
    await tx
      .update(paymentIntents)
      .set({ status: 'expired', lastFailureCode: 'emi_plan_mismatch', updatedAt: clock.now() })
      .where(eq(paymentIntents.id, intent.id));
    for (const share of await holdsOfIntent(tx, intent.id)) {
      const hold = await lockHold(tx, share.id);
      if (hold.status !== 'requested') continue;
      await updateHold(tx, hold, { status: 'void', voidedAt: clock.now() }, clock);
      await enqueueEvent(
        tx,
        IntentExpiredV1,
        {
          data: {
            intentId: intent.id,
            holdId: hold.id,
            purpose: hold.purpose,
            purposeRef: hold.purposeRef,
          },
          producer: 'payments',
        },
        clock,
      );
    }
    await audit(
      tx,
      actor,
      'payment_intent.refused_off_plan',
      { type: 'payment_intent', id: intent.id },
      {
        plan: intent.emiPlan,
        method: event.method ?? null,
        emiTenureMonths: event.emiTenureMonths ?? null,
        emiIssuer: event.emiIssuer ?? null,
      },
      clock,
    );
    const refund = await deps.refunds.refundExcess(
      tx,
      {
        holdId: intent.holdId,
        customerRef: intent.customerRef,
        providerPaymentRef: event.providerPaymentRef,
        amountPaise: amount,
        reason: 'emi_plan_mismatch',
      },
      actor,
    );
    return [refund.id];
  }

  /**
   * partial-payments.md D4, D5: a later payment into a held hold. F1 posts for it as for any
   * capture (the money is at the aggregator whatever follows). It funds the hold only while its
   * intent is open, the hold is held and the hold's amount is what it was when the top-up was
   * opened: then the hold grows by what was captured and its owner is told. Anything else (the
   * intent expired or given up, the hold refunded or released meanwhile, another top-up landed
   * first) funds nothing: the payment is returned in full with a break, as a second or late
   * payment of any intent is.
   */
  async function topUp(
    tx: Tx,
    intent: Intent,
    event: Captured,
    amount: bigint,
    actor: Actor,
  ): Promise<string[]> {
    const hold = await lockHold(tx, intent.topUpHoldId!);
    const entry = await postEntry(
      tx,
      captureEntry({
        intentId: intent.id,
        customerRef: intent.customerRef,
        providerPaymentRef: event.providerPaymentRef,
        amountPaise: amount,
        createdBy: actor.ref,
      }),
      clock,
    );
    const moved = hold.amountPaise !== intent.topUpBasePaise;
    if (intent.status === 'created' && hold.status === 'held' && !moved) {
      await tx
        .update(paymentIntents)
        .set({
          status: 'captured',
          capturedPaise: amount,
          providerPaymentRef: event.providerPaymentRef,
          method: event.method ?? null,
          offerRef: event.offerRef ?? null,
          capturedAt: clock.now(),
          updatedAt: clock.now(),
        })
        .where(eq(paymentIntents.id, intent.id));
      const grown = await updateHold(
        tx,
        hold,
        {
          amountPaise: hold.amountPaise + amount,
          // A scheduled release's breakdown was for the hold as it was; its owner schedules again.
          autoReleaseAt: null,
          scheduledBreakdown: null,
          autoReleaseError: null,
        },
        clock,
      );
      if (amount !== intent.amountPaise) {
        const diff = amount - intent.amountPaise;
        await openBreak(
          tx,
          {
            kind: 'AMOUNT_MISMATCH',
            amountPaise: diff < 0n ? -diff : diff,
            holdId: hold.id,
            ledgerRef: entry.id,
            providerRef: event.providerPaymentRef,
            note: `The top-up was for ${intent.amountPaise} paise; the aggregator captured ${amount}.`,
          },
          clock,
        );
      }
      await enqueueEvent(
        tx,
        HoldToppedUpV1,
        {
          data: {
            holdId: hold.id,
            purpose: hold.purpose,
            purposeRef: hold.purposeRef,
            intentId: intent.id,
            amountPaise: amount.toString(),
            heldPaise: (grown.amountPaise - grown.refundedPaise).toString(),
          },
          producer: 'payments',
        },
        clock,
      );
      await audit(
        tx,
        actor,
        'hold.topped_up',
        { type: 'hold', id: hold.id },
        {
          intentId: intent.id,
          amountPaise: amount.toString(),
          holdPaise: grown.amountPaise.toString(),
        },
        clock,
      );
      return [];
    }
    // A second payment of a paid top-up, or one beside another top-up that landed first, is a
    // duplicate; one after its time, or into a hold that has moved on, is late.
    const kind =
      intent.status === 'captured' || (intent.status === 'created' && moved)
        ? 'DUPLICATE_PAYMENT'
        : 'LATE_PAYMENT';
    if (intent.status === 'created') {
      // It can fund nothing any more: closed now, so nothing is asked of the customer again.
      await tx
        .update(paymentIntents)
        .set({ status: 'expired', lastFailureCode: 'top_up_unfunded', updatedAt: clock.now() })
        .where(eq(paymentIntents.id, intent.id));
    }
    await openBreak(
      tx,
      {
        kind,
        amountPaise: amount,
        holdId: hold.id,
        ledgerRef: entry.id,
        providerRef: event.providerPaymentRef,
        note: `A top-up payment that funds nothing (intent ${intent.status}, hold ${hold.status}); refunded automatically.`,
      },
      clock,
    );
    const refund = await deps.refunds.refundExcess(
      tx,
      {
        holdId: hold.id,
        customerRef: intent.customerRef,
        providerPaymentRef: event.providerPaymentRef,
        amountPaise: amount,
        reason: kind === 'DUPLICATE_PAYMENT' ? 'duplicate_payment' : 'late_payment',
      },
      actor,
    );
    return [refund.id];
  }

  return {
    /** Returns refunds to instruct once the transaction commits. */
    async onCaptured(tx: Tx, event: Captured, actor: Actor): Promise<string[]> {
      const intent = await lockIntent(tx, event.providerOrderRef);
      if (intent.providerPaymentRef === event.providerPaymentRef) return [];
      const [excess] = await tx
        .select({ id: refunds.id })
        .from(refunds)
        .where(
          and(
            eq(refunds.providerPaymentRef, event.providerPaymentRef),
            eq(refunds.kind, 'excess_payment'),
          ),
        );
      if (excess) return [];

      const amount = BigInt(event.amountPaise);
      // partial-payments.md D4: a top-up adds to the hold it names; it opens none of its own.
      if (intent.topUpHoldId) return topUp(tx, intent, event, amount, actor);
      // F3, server-side: the subvention is given only on its plan. Any other payment of an
      // EMI-only intent funds nothing; it is refunded in full and the intent lapses now, so the
      // checkout lapses too and its promotions' reservations go back.
      if (intent.status === 'created' && intent.emiPlan && !paidByPlan(event, intent.emiPlan)) {
        return refuseOffPlan(tx, intent, event, amount, actor);
      }
      // {Brand}'s promotion funds the holds of an intent being paid, never an excess payment.
      const contribution =
        intent.status === 'created'
          ? (await holdsOfIntent(tx, intent.id)).reduce((sum, h) => sum + h.contributionPaise, 0n)
          : 0n;
      const entry = await postEntry(
        tx,
        captureEntry({
          intentId: intent.id,
          customerRef: intent.customerRef,
          providerPaymentRef: event.providerPaymentRef,
          amountPaise: amount,
          contributionPaise: contribution,
          createdBy: actor.ref,
        }),
        clock,
      );
      if (intent.status === 'created') {
        await fundHold(tx, intent, event, amount, entry.id);
        return [];
      }

      const kind = intent.status === 'captured' ? 'DUPLICATE_PAYMENT' : 'LATE_PAYMENT';
      await openBreak(
        tx,
        {
          kind,
          amountPaise: amount,
          holdId: intent.holdId,
          ledgerRef: entry.id,
          providerRef: event.providerPaymentRef,
          note: `Payment against a ${intent.status} intent; refunded automatically.`,
        },
        clock,
      );
      const refund = await deps.refunds.refundExcess(
        tx,
        {
          holdId: intent.holdId,
          customerRef: intent.customerRef,
          providerPaymentRef: event.providerPaymentRef,
          amountPaise: amount,
          reason: kind === 'DUPLICATE_PAYMENT' ? 'duplicate_payment' : 'late_payment',
        },
        actor,
      );
      return [refund.id];
    },

    /**
     * A bank transfer reached the intent's virtual account (bank-transfers.md §3): F1 for the
     * credit; while the intent is open the credits add up, and the one that reaches the amount
     * funds the hold with exactly that, its excess refunded (B2); a lender-paid checkout's credit
     * funds every share's hold at its own amount, as one capture does (trade-credit.md TC4). A
     * credit to an intent no longer open is late and refunded in full with a break, as a card
     * payment would be (B3). Returns the refunds to instruct once the transaction commits.
     */
    async onCredited(tx: Tx, event: Credited, actor: Actor): Promise<string[]> {
      const intent = await lockIntent(tx, event.providerVaRef);
      const [seen] = await tx
        .select({ id: bankTransferCredits.id })
        .from(bankTransferCredits)
        .where(eq(bankTransferCredits.providerPaymentRef, event.providerPaymentRef));
      if (seen) return [];
      const amount = BigInt(event.amountPaise);
      // B2: one transfer funds the hold. A short one is refunded at once (the customer sends the
      // whole amount again), so every hold rests on one payment its payouts and refunds draw on.
      const open = intent.status === 'created';
      const funds = open && amount >= intent.amountPaise;
      // {Brand}'s promotion funds a lender-paid checkout's shares (trade-credit.md TC4) with the
      // credit that funds them, as a capture does; a single customer transfer carries none.
      const contribution = funds
        ? (await holdsOfIntent(tx, intent.id)).reduce((sum, h) => sum + h.contributionPaise, 0n)
        : 0n;
      const entry = await postEntry(
        tx,
        captureEntry({
          intentId: intent.id,
          customerRef: intent.customerRef,
          providerPaymentRef: event.providerPaymentRef,
          amountPaise: amount,
          contributionPaise: contribution,
          createdBy: actor.ref,
        }),
        clock,
      );
      const applied = funds ? intent.amountPaise : 0n;
      await tx.insert(bankTransferCredits).values({
        id: newId('btc'),
        intentId: intent.id,
        providerPaymentRef: event.providerPaymentRef,
        amountPaise: amount,
        appliedPaise: applied,
        entryId: entry.id,
        utr: utrOf(event.utr),
        receivedAt: clock.now(),
      });
      if (open && !funds) {
        const refund = await deps.refunds.refundExcess(
          tx,
          {
            holdId: intent.holdId,
            customerRef: intent.customerRef,
            providerPaymentRef: event.providerPaymentRef,
            amountPaise: amount,
            reason: 'bank_transfer_short',
          },
          actor,
        );
        await tx
          .update(paymentIntents)
          .set({ lastFailureCode: 'bank_transfer_short', updatedAt: clock.now() })
          .where(eq(paymentIntents.id, intent.id));
        return [refund.id];
      }
      if (!open) {
        const kind = intent.status === 'captured' ? 'DUPLICATE_PAYMENT' : 'LATE_PAYMENT';
        await openBreak(
          tx,
          {
            kind,
            amountPaise: amount,
            holdId: intent.holdId,
            ledgerRef: entry.id,
            providerRef: event.providerPaymentRef,
            note: `A bank transfer to a ${intent.status} intent's account; refunded automatically.`,
          },
          clock,
        );
        const refund = await deps.refunds.refundExcess(
          tx,
          {
            holdId: intent.holdId,
            customerRef: intent.customerRef,
            providerPaymentRef: event.providerPaymentRef,
            amountPaise: amount,
            reason: kind === 'DUPLICATE_PAYMENT' ? 'duplicate_payment' : 'late_payment',
          },
          actor,
        );
        return [refund.id];
      }
      await tx
        .update(paymentIntents)
        .set({ paidPaise: applied, method: 'bank_transfer', updatedAt: clock.now() })
        .where(eq(paymentIntents.id, intent.id));
      const followUps: string[] = [];
      if (applied < amount) {
        const refund = await deps.refunds.refundExcess(
          tx,
          {
            holdId: intent.holdId,
            customerRef: intent.customerRef,
            providerPaymentRef: event.providerPaymentRef,
            amountPaise: amount - applied,
            reason: 'bank_transfer_excess',
          },
          actor,
        );
        followUps.push(refund.id);
      }
      {
        await fundHold(
          tx,
          intent,
          {
            type: 'payment.captured',
            providerOrderRef: event.providerVaRef,
            providerPaymentRef: event.providerPaymentRef,
            amountPaise: intent.amountPaise.toString(),
            method: 'bank_transfer',
          },
          intent.amountPaise,
          entry.id,
        );
      }
      return followUps;
    },

    /** A failed attempt: the customer can retry on the same order until the intent expires. */
    async onPaymentFailed(tx: Tx, event: Failed): Promise<void> {
      const intent = await lockIntent(tx, event.providerOrderRef);
      if (intent.status !== 'created') return;
      await tx
        .update(paymentIntents)
        .set({ lastFailureCode: event.failureCode, updatedAt: clock.now() })
        .where(eq(paymentIntents.id, intent.id));
    },
  };
}

export type CaptureHandlers = ReturnType<typeof createCaptureHandlers>;
