// {Brand}'s own refund of a hold's payment (samples.md S6), apart from the hold's refunds
// (refunds.ts): the hold is untouched and the money comes from {Brand}'s balance. On a topped-up
// hold it goes to one payment with room for it (docs/design/partial-payments.md D9).
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { paymentIntents, refunds } from '../db/schema';
import { postEntry } from '../ledger/journal';
import { platformRefundInstructedEntry } from './flows';
import { audit, hashOf, isUniqueViolation, lockHold, scopedKey, type Actor } from './shared';
import { paymentsOfHold, roomiest, routeRefund } from './top-ups';

type Refund = typeof refunds.$inferSelect;

/** A hold whose payment was captured: a platform-funded refund may go to its source. */
const CAPTURED = new Set(['held', 'releasing', 'released']);
/** A hold refunded in full, or on its way to it: what the customer paid went back already. */
const SETTLING = new Set(['refunding', 'refunded']);

export function createPlatformRefunds(deps: {
  db: Db;
  clock: Clock;
  /** The refund already made under this key, if any (refunds.ts). */
  byKey(key: string, hash: string): Promise<Refund | null>;
  /** What {Brand}'s own refunds of the hold's payment took so far. */
  platformTaken(tx: Tx, holdId: string): Promise<bigint>;
  patchRefund(tx: Tx, id: string, patch: Partial<Refund>): Promise<Refund>;
  instruct(refundId: string): Promise<Refund>;
}) {
  const { db, clock } = deps;
  return {
    /**
     * samples.md S6: {Brand} refunds part of what the customer paid for a hold to its source, from
     * its own balance, whatever the hold's state since the capture (a sample fee after the seller
     * was paid). The hold is untouched; what the customer gets back from the hold and from
     * {Brand} together never exceeds what they paid into it. Services only.
     */
    async request(
      holdId: string,
      input: {
        amountPaise: bigint;
        reason: string;
        /**
         * Refund at most `amountPaise`: what is left of what the customer paid when that is less
         * (a claim or the hold's own refund came first); nothing left is `REFUND_NOTHING_LEFT`.
         */
        upToPaid?: boolean | undefined;
      },
      actor: Actor,
      idempotencyKey: string,
    ): Promise<Refund> {
      const key = scopedKey(actor, idempotencyKey);
      const upToPaid = input.upToPaid === true;
      // The flag hashes only when set, so earlier keys still replay.
      const hash = hashOf([
        'platform',
        holdId,
        input.amountPaise,
        input.reason,
        ...(upToPaid ? ['up-to-paid'] : []),
      ]);
      const replay = await deps.byKey(key, hash);
      if (replay) return replay;
      let created: Refund;
      try {
        created = await db.transaction(async (tx) => {
          // The hold's lock serialises platform refunds of the same payment.
          const hold = await lockHold(tx, holdId);
          // {Brand}'s own balance is at the aggregator; an escrow hold's payment came to the bank.
          if (hold.custody === 'escrow_bank') {
            throw new AppError(
              'CUSTODY_UNSUPPORTED',
              409,
              'A platform-funded refund cannot go to a payment made into bank escrow.',
            );
          }
          // supplier-credit.md SC1: nothing was paid into a supplier-credit hold to go back.
          if (hold.custody === 'supplier_credit') {
            throw new AppError(
              'CUSTODY_UNSUPPORTED',
              409,
              'A platform-funded refund cannot go to an order on the supplier’s credit.',
            );
          }
          const taken = await deps.platformTaken(tx, hold.id);
          const paidLeft =
            hold.amountPaise -
            hold.contributionPaise -
            (hold.refundedPaise - hold.contributionReturnedPaise) -
            taken;
          // A hold refunded in full (or on its way) has nothing the customer paid left in it.
          const paidOnce = CAPTURED.has(hold.status) || SETTLING.has(hold.status);
          if (upToPaid && paidOnce && paidLeft <= 0n) {
            throw new AppError(
              'REFUND_NOTHING_LEFT',
              422,
              'Everything the customer paid into this hold has gone back to them already.',
            );
          }
          if (!CAPTURED.has(hold.status)) {
            throw new AppError(
              'HOLD_INVALID_TRANSITION',
              409,
              `A ${hold.status} hold has no payment to refund to.`,
            );
          }
          let amountPaise = upToPaid && input.amountPaise > paidLeft ? paidLeft : input.amountPaise;
          if (amountPaise <= 0n || amountPaise > paidLeft) {
            throw new AppError(
              'REFUND_EXCEEDS_PAID',
              422,
              `Only ${paidLeft > 0n ? paidLeft : 0n} paise the customer paid is left to refund.`,
            );
          }
          const [intent] = await tx
            .select({ paymentRef: paymentIntents.providerPaymentRef })
            .from(paymentIntents)
            .where(eq(paymentIntents.id, hold.paymentIntentId));
          let paymentRef = intent?.paymentRef ?? '';
          // D9: on a topped-up hold it goes to one payment with room for it, the latest first;
          // never split. When none has room for all of it, the most one payment can take
          // (`upToPaid`), else it is refused.
          const payments = await paymentsOfHold(tx, hold);
          if (payments.some((p) => p.kind === 'top_up')) {
            const parts = routeRefund(payments, amountPaise);
            const most = roomiest(payments);
            if (parts.length === 1 && parts[0]!.amountPaise === amountPaise) {
              paymentRef = parts[0]!.paymentRef;
            } else if (upToPaid && most) {
              amountPaise = most.amountPaise;
              paymentRef = most.paymentRef;
            } else {
              throw new AppError(
                'REFUND_EXCEEDS_PAID',
                422,
                `Only ${most?.amountPaise ?? 0n} paise can go back to one of this hold's payments.`,
              );
            }
          }
          const now = clock.now();
          const [row] = await tx
            .insert(refunds)
            .values({
              id: newId('rf'),
              kind: 'platform',
              customerRef: hold.customerRef,
              holdId: hold.id,
              providerPaymentRef: paymentRef,
              amountPaise,
              status: 'requested',
              reason: input.reason,
              requestedBy: actor.ref,
              idempotencyKey: key,
              requestHash: hash,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          const entry = await postEntry(
            tx,
            platformRefundInstructedEntry(row as Refund, actor.ref),
            clock,
          );
          const refund = await deps.patchRefund(tx, (row as Refund).id, { entryId: entry.id });
          await audit(
            tx,
            actor,
            'refund.requested',
            { type: 'refund', id: refund.id },
            {
              holdId,
              amountPaise: amountPaise.toString(),
              kind: 'platform',
              ...(amountPaise < input.amountPaise
                ? { askedPaise: input.amountPaise.toString() }
                : {}),
            },
            clock,
          );
          return refund;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await deps.byKey(key, hash);
        if (!winner) throw error;
        return winner;
      }
      return deps.instruct(created.id);
    },
  };
}

export type PlatformRefunds = ReturnType<typeof createPlatformRefunds>;
