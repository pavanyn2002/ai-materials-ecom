// Payouts (payments-ledger.md §4.3, F4, §10). A release creates a payout; the aggregator moves
// the money to the payee's linked account. vendor_payable stays owed until the transfer settles.
// Providers from the console (adaptability.md §8, R3-33): the transfer is made at the aggregator
// instance the hold's money was taken on (its intent's), to the payee's linked account there.
import { PayoutFailedV1, PayoutSettledV1 } from '@platform/contracts';
import { AppError, stateMachine, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, exists, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import {
  holds,
  paymentIntents,
  payouts,
  reconciliationBreaks,
  subMerchants,
  type PayoutStatus,
} from '../db/schema';
import { createEscrowGateway, legOf, placeOf, type EscrowGateway } from '../escrow/custody';
import { payoutSettledEntry } from '../holds/flows';
import { ParkedEventError } from '../holds/refunds';
import { topUpsOf } from '../holds/top-ups';
import {
  audit,
  instanceOfHold,
  lockHold,
  openBreak,
  updateHold,
  utrOf,
  type Actor,
} from '../holds/shared';
import { postEntry } from '../ledger/journal';
import { kindProviders, type KindProviders } from '../provider-instances';
import { ProviderUnavailableError, type PaymentProvider } from '../providers/types';
import { assertPayable, openSubMerchantOn, unpayable } from './submerchants';

export type Payout = typeof payouts.$inferSelect;

// Failed may still settle: the aggregator is the truth about where the money went.
export const payoutMachine = stateMachine<PayoutStatus>('payout', {
  pending: ['instructed', 'settled', 'failed'],
  instructed: ['settled', 'failed'],
  failed: ['pending', 'settled'],
  settled: [],
});

/** Failed attempts to instruct a transfer before the payout fails and Finance takes over. */
export const MAX_PAYOUT_ATTEMPTS = 3;
const INSTRUCT_BATCH = 50;

const aggregate = (id: string) => ({ type: 'payout', id });
const retryNotRequested = () =>
  new AppError('RETRY_NOT_REQUESTED', 409, 'No retry of this payout is waiting for approval.');

type WebhookRef = {
  payoutId?: string | undefined;
  providerTransferRef: string;
  /** The bank's UTR of the credit to the payee, where reported (M3). */
  utr?: string | undefined;
  /** When the bank says the money left (an escrow release, bank-escrow.md §5). */
  occurredAt?: string | undefined;
};

/**
 * The aggregator's idempotency key: the payout id, then `:retryN` after each manual retry. A new
 * key never pays twice: the aggregator first looks for a live transfer of the same payout.
 */
export const attemptKey = (p: Payout) => (p.retries === 0 ? p.id : `${p.id}:retry${p.retries}`);

export function createPayoutService(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  /** The escrow bank, which pays escrow holds' payouts (bank-escrow.md EB4). */
  escrow?: EscrowGateway | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  const escrow = deps.escrow ?? createEscrowGateway(undefined);

  async function lockPayout(tx: Tx, where: SQL): Promise<Payout | undefined> {
    const [row] = await tx.select().from(payouts).where(where).for('update');
    return row;
  }

  /** A failed payout under its lock: only a failed one is retried. */
  async function lockFailed(tx: Tx, payoutId: string): Promise<Payout> {
    const payout = await lockPayout(tx, eq(payouts.id, payoutId));
    if (!payout) throw new AppError('NOT_FOUND', 404, 'Payout not found.');
    if (payout.status !== 'failed') {
      throw new AppError('PAYOUT_NOT_FAILED', 409, `This payout is ${payout.status}.`);
    }
    return payout;
  }

  /** A retry goes nowhere while the payee waits for its new account or activation (SVC-17). */
  async function assertPayeePayable(tx: Tx, payout: Payout): Promise<void> {
    const instance = await instanceOfHold(tx, payout.holdId);
    const [payee] = await tx
      .select()
      .from(subMerchants)
      .where(openSubMerchantOn(payout.payeeRef, instance));
    assertPayable(payee);
  }

  async function patchPayout(tx: Tx, id: string, patch: Partial<Payout>): Promise<Payout> {
    const [row] = await tx
      .update(payouts)
      .set({ ...patch, updatedAt: clock.now() })
      .where(eq(payouts.id, id))
      .returning();
    return row as Payout;
  }

  async function moveTo(tx: Tx, payout: Payout, status: PayoutStatus, patch: Partial<Payout>) {
    payoutMachine.assert(payout.status, status);
    return patchPayout(tx, payout.id, { ...patch, status });
  }

  async function markFailed(tx: Tx, payout: Payout, failureCode: string, patch: Partial<Payout>) {
    const failed = await moveTo(tx, payout, 'failed', { ...patch, failureCode });
    await enqueueEvent(
      tx,
      PayoutFailedV1,
      {
        data: {
          payoutId: payout.id,
          holdId: payout.holdId,
          payeeRef: payout.payeeRef,
          amountPaise: payout.amountPaise.toString(),
          failureCode,
        },
        producer: 'payments',
      },
      clock,
    );
    // The alarm; Finance retries by hand (R1 adds the work queue).
    if (deps.logger) deps.logger.error({ payoutId: payout.id, failureCode }, 'payout failed');
    return failed;
  }

  async function findForWebhook(tx: Tx, ref: WebhookRef): Promise<Payout> {
    const payout =
      (ref.payoutId ? await lockPayout(tx, eq(payouts.id, ref.payoutId)) : undefined) ??
      (await lockPayout(tx, eq(payouts.providerTransferRef, ref.providerTransferRef)));
    if (!payout) throw new ParkedEventError(`No payout for ${ref.providerTransferRef} yet.`);
    return payout;
  }

  /**
   * Opens a break for Finance (payments-ledger.md §9), once per transfer: the same kind and ref the
   * daily reconciliation would raise when the transfer shows in the settlement report.
   */
  async function flagDuplicateTransfer(tx: Tx, payout: Payout, providerTransferRef: string) {
    const [known] = await tx
      .select({ id: reconciliationBreaks.id })
      .from(reconciliationBreaks)
      .where(
        and(
          eq(reconciliationBreaks.kind, 'MISSING_IN_LEDGER'),
          eq(reconciliationBreaks.providerRef, providerTransferRef),
        ),
      );
    if (known) return;
    await openBreak(
      tx,
      {
        kind: 'MISSING_IN_LEDGER',
        amountPaise: payout.amountPaise,
        holdId: payout.holdId,
        providerRef: providerTransferRef,
        note: `transfer ${providerTransferRef} settled for payout ${payout.id}, already settled by ${payout.providerTransferRef ?? 'another transfer'}.`,
      },
      clock,
    );
    if (deps.logger) {
      deps.logger.error({ payoutId: payout.id, providerTransferRef }, 'second transfer settled');
    }
  }

  /** After a payout settles: the hold is `released` once every payout has settled. */
  async function settleHold(tx: Tx, holdId: string): Promise<void> {
    const hold = await lockHold(tx, holdId);
    const [unsettled] = await tx
      .select({ id: payouts.id })
      .from(payouts)
      .where(and(eq(payouts.holdId, holdId), ne(payouts.status, 'settled')));
    if (hold.status !== 'releasing' || unsettled) return;
    await updateHold(tx, hold, { status: 'released', releasedAt: clock.now() }, clock);
  }

  const service = {
    /**
     * Asks the aggregator for a transfer; failures stay `pending` for the sweep, up to a limit.
     * The row stays locked across the call, so a release and a sweep instructing at once make one
     * call: the second skips the locked row instead of asking again (R1-52).
     */
    async instruct(payoutId: string): Promise<Payout> {
      const claimed = await db.transaction(async (tx) => {
        const [payout] = await tx
          .select()
          .from(payouts)
          .where(eq(payouts.id, payoutId))
          .for('update', { skipLocked: true });
        if (!payout || payout.status !== 'pending') return payout ?? null;
        const [source] = await tx
          .select({
            paymentRef: paymentIntents.providerPaymentRef,
            contributionPaise: holds.contributionPaise,
            // §8: the instance the money was taken on, and the payee's account there.
            instance: paymentIntents.providerInstance,
          })
          .from(holds)
          .innerJoin(paymentIntents, eq(paymentIntents.id, holds.paymentIntentId))
          .where(eq(holds.id, payout.holdId));
        if (!source) throw new AppError('NOT_FOUND', 404, 'Payout not found.');
        // partial-payments.md D4: a topped-up hold rests on two payments, and a transfer out of
        // the first alone cannot carry what the second brought.
        const toppedUp = (await topUpsOf(tx, payout.holdId)).length > 0;
        // Only the payee's open account, activated and not outdated (SVC-17). Otherwise the
        // payout waits for it: no transfer is asked for and no attempt is counted.
        const [payee] = await tx
          .select()
          .from(subMerchants)
          .where(openSubMerchantOn(payout.payeeRef, source.instance));
        const refusal = unpayable(payee);
        if (refusal || !payee) {
          return patchPayout(tx, payoutId, { lastError: `${refusal?.code}: ${refusal?.message}` });
        }
        let providerTransferRef: string;
        try {
          // An escrow hold's payee is paid out of the project's account at the bank.
          const place = await placeOf(tx, payout.holdId);
          if (place.custody === 'escrow_bank') {
            providerTransferRef = await escrow.release(place, {
              holdId: payout.holdId,
              instructionId: attemptKey(payout),
              amountPaise: payout.amountPaise,
              payee: { kind: 'vendor', partyRef: payout.payeeRef },
            });
          } else {
            const at = providers.of(source.instance);
            // An instance no longer in force is an outage for its money, never another's.
            if (!at) throw new ProviderUnavailableError('createTransfer');
            ({ providerTransferRef } = await at.createTransfer({
              payoutId: payout.id,
              attemptKey: attemptKey(payout),
              // A releasing hold always has a captured payment to transfer from.
              providerPaymentRef: source.paymentRef ?? '',
              linkedAccountRef: payee.providerAccountRef,
              amountPaise: payout.amountPaise,
              // {Brand} paid into this hold for a promotion, or the hold was topped up: its payees
              // are paid from {Brand}'s balance, which Finance keeps funded (promotions.md §5).
              ...(source.contributionPaise > 0n || toppedUp
                ? { fromBalance: true, since: payout.createdAt }
                : {}),
            }));
          }
        } catch (error) {
          const lastError = error instanceof Error ? error.message : String(error);
          const attempts = payout.attempts + 1;
          if (attempts >= MAX_PAYOUT_ATTEMPTS) {
            return markFailed(tx, payout, 'instruct_failed', { attempts, lastError });
          }
          return patchPayout(tx, payoutId, { attempts, lastError });
        }
        return moveTo(tx, payout, 'instructed', {
          providerTransferRef,
          instructedAt: clock.now(),
          attempts: payout.attempts + 1,
          lastError: null,
        });
      });
      if (claimed) return claimed;
      // Missing, or another instruct holds it right now.
      const [current] = await db.select().from(payouts).where(eq(payouts.id, payoutId));
      if (!current) throw new AppError('NOT_FOUND', 404, 'Payout not found.');
      return current;
    },

    /**
     * Retries payouts the aggregator has not accepted yet; returns how many it instructed. Those
     * waiting for their payee's account are left out until it can be paid.
     */
    async instructPending(): Promise<number> {
      // The payee's account at the instance the payout's money was taken on (§8).
      const payable = db
        .select({ id: subMerchants.id })
        .from(subMerchants)
        .innerJoin(holds, eq(holds.id, payouts.holdId))
        .innerJoin(paymentIntents, eq(paymentIntents.id, holds.paymentIntentId))
        .where(
          and(
            eq(subMerchants.partyRef, payouts.payeeRef),
            isNull(subMerchants.closedAt),
            isNull(subMerchants.outdatedAt),
            eq(subMerchants.status, 'activated'),
            sql`${subMerchants.providerInstance} is not distinct from ${paymentIntents.providerInstance}`,
          ),
        );
      const pending = await db
        .select({ id: payouts.id })
        .from(payouts)
        .where(
          and(
            eq(payouts.status, 'pending'),
            lt(payouts.attempts, MAX_PAYOUT_ATTEMPTS),
            exists(payable),
          ),
        )
        .orderBy(asc(payouts.createdAt))
        .limit(INSTRUCT_BATCH);
      let instructed = 0;
      for (const { id } of pending) {
        if ((await service.instruct(id)).status === 'instructed') instructed += 1;
      }
      return instructed;
    },

    /** Webhook: the payee has the money (F4). */
    async settle(tx: Tx, ref: WebhookRef, actor: Actor): Promise<void> {
      const payout = await findForWebhook(tx, ref);
      if (payout.status === 'settled') {
        // A second transfer reached the payee for one payout: money the ledger never owed.
        if (payout.providerTransferRef !== ref.providerTransferRef) {
          await flagDuplicateTransfer(tx, payout, ref.providerTransferRef);
        }
        return;
      }
      const settled = await moveTo(tx, payout, 'settled', {
        providerTransferRef: ref.providerTransferRef,
        // FG-12 (money-edges.md M3): the bank's own reference, where the aggregator gave one.
        utr: utrOf(ref.utr),
        settledAt: clock.now(),
        // A failed payout that settled after all needs no retry.
        retryRequestedBy: null,
        retryRequestedAt: null,
      });
      const leg = await legOf(tx, payout.holdId, ref.occurredAt);
      await postEntry(tx, payoutSettledEntry(settled, actor.ref, leg), clock);
      await settleHold(tx, payout.holdId);
      await enqueueEvent(
        tx,
        PayoutSettledV1,
        {
          data: {
            payoutId: payout.id,
            holdId: payout.holdId,
            payeeRef: payout.payeeRef,
            amountPaise: payout.amountPaise.toString(),
          },
          producer: 'payments',
        },
        clock,
      );
    },

    /** Webhook: the transfer failed, a bank-side problem that retrying alone will not fix. */
    async fail(tx: Tx, ref: WebhookRef & { failureCode: string }): Promise<void> {
      const payout = await findForWebhook(tx, ref);
      if (payout.status === 'failed' || payout.status === 'settled') return;
      // A late failure for a transfer a manual retry has replaced changes nothing. Before the
      // first transfer is recorded, a failure can only be about that first transfer.
      const current =
        payout.providerTransferRef === ref.providerTransferRef ||
        (payout.providerTransferRef === null && payout.retries === 0);
      if (!current) return;
      await markFailed(tx, payout, ref.failureCode, {});
    },

    /**
     * Finance asks to retry a failed payout (SVC-8); a second Finance person approves. Asking
     * again is a no-op for the asker; another person approves instead of asking.
     */
    async requestRetry(payoutId: string, actor: Actor): Promise<Payout> {
      return db.transaction(async (tx) => {
        const payout = await lockFailed(tx, payoutId);
        if (payout.retryRequestedBy === actor.ref) return payout;
        if (payout.retryRequestedBy) {
          const message = 'A retry of this payout is already waiting for a second Finance person.';
          throw new AppError('RETRY_REQUESTED', 409, message);
        }
        await assertPayeePayable(tx, payout);
        const asked = await patchPayout(tx, payoutId, {
          retryRequestedBy: actor.ref,
          retryRequestedAt: clock.now(),
        });
        await audit(tx, actor, 'payout.retry_requested', aggregate(payoutId), null, clock);
        return asked;
      });
    },

    /**
     * The second person sends the payout again under a new aggregator key (`:retryN`). A transfer
     * that landed though its answer was lost is found by the payout id and reused, not repeated.
     */
    async approveRetry(payoutId: string, actor: Actor): Promise<Payout> {
      await db.transaction(async (tx) => {
        const payout = await lockFailed(tx, payoutId);
        const requestedBy = payout.retryRequestedBy;
        if (!requestedBy) throw retryNotRequested();
        if (requestedBy === actor.ref) {
          throw new AppError(
            'MAKER_CHECKER',
            409,
            'Someone other than the requester must approve.',
          );
        }
        await assertPayeePayable(tx, payout);
        await moveTo(tx, payout, 'pending', {
          retries: payout.retries + 1,
          attempts: 0,
          providerTransferRef: null,
          failureCode: null,
          lastError: null,
          retryRequestedBy: null,
          retryRequestedAt: null,
        });
        await audit(tx, actor, 'payout.retried', aggregate(payoutId), { requestedBy }, clock);
      });
      return service.instruct(payoutId);
    },

    /** Declines a retry request (anyone in Finance, the asker included); the payout stays failed. */
    async rejectRetry(payoutId: string, note: string, actor: Actor): Promise<Payout> {
      return db.transaction(async (tx) => {
        const payout = await lockFailed(tx, payoutId);
        const requestedBy = payout.retryRequestedBy;
        if (!requestedBy) throw retryNotRequested();
        const declined = await patchPayout(tx, payoutId, {
          retryRequestedBy: null,
          retryRequestedAt: null,
        });
        const after = { requestedBy, note };
        await audit(tx, actor, 'payout.retry_rejected', aggregate(payoutId), after, clock);
        return declined;
      });
    },

    /** Finance's payouts screen (ops-finance.md §3): by status or payee, newest first. */
    list(filter: { status?: PayoutStatus | undefined; payeeRef?: string | undefined }) {
      return db
        .select()
        .from(payouts)
        .where(
          and(
            filter.status ? eq(payouts.status, filter.status) : undefined,
            filter.payeeRef ? eq(payouts.payeeRef, filter.payeeRef) : undefined,
          ),
        )
        .orderBy(desc(payouts.createdAt))
        .limit(200);
    },

    listForHold(holdId: string): Promise<Payout[]> {
      return db
        .select()
        .from(payouts)
        .where(eq(payouts.holdId, holdId))
        .orderBy(asc(payouts.createdAt));
    },
  };
  return service;
}

export type PayoutService = ReturnType<typeof createPayoutService>;
