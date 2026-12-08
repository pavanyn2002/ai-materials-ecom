// Refunds (payments-ledger.md §4.4, F6, F7). Refunds always go back to source through the
// aggregator. A refund of a disputed hold needs Finance and a second person's approval (§11).
// Providers from the console (adaptability.md §8, R3-33): a refund goes to the aggregator instance
// its hold's money was taken on (the intent's), never another; one no longer in force is retried.
import {
  HoldPlatformRefundedV1,
  HoldRefundedV1,
  PAYMENT_RETURN_REASONS,
  PaymentReturnedV1,
  RefundFailedV1,
} from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import {
  holdDisputes,
  holds,
  paymentIntents,
  reconciliationBreaks,
  refunds,
  type RefundStatus,
} from '../db/schema';
import { createEscrowGateway, legOf, placeOf, type EscrowGateway } from '../escrow/custody';
import { postEntry } from '../ledger/journal';
import { collapseRequests, presentRequest } from './refund-requests';
import { createPlatformRefunds, type PlatformRefunds } from './platform-refunds';
import { paymentsOfHold, routeRefund, topUpsOf, type RefundPart } from './top-ups';
import { kindProviders, type KindProviders } from '../provider-instances';
import { ProviderUnavailableError, type PaymentProvider } from '../providers/types';
import {
  platformRefundFailedEntry,
  refundCompletedEntry,
  refundFailedEntry,
  refundInstructedEntry,
} from './flows';
import { summarise } from './holds';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  instanceOfHold,
  isUniqueViolation,
  lockHold,
  openBreak,
  refundMachine,
  scopedKey,
  SYSTEM,
  updateHold,
  type Actor,
  type Hold,
} from './shared';

export type Refund = typeof refunds.$inferSelect;

const OPEN: RefundStatus[] = ['awaiting_approval', 'requested', 'instructed'];
const INSTRUCT_BATCH = 50;
/** The sweep stops retrying a refund after this many attempts; Finance sees it as stuck. */
export const MAX_INSTRUCT_ATTEMPTS = 10;
/** The failure code of a refund the aggregator never accepted (a payout's `instruct_failed`). */
export const INSTRUCT_FAILED = 'instruct_failed';

/** Raised while processing a webhook that refers to something not recorded yet; retried later. */
export class ParkedEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParkedEventError';
  }
}

type WebhookRef = {
  refundId?: string | undefined;
  providerRefundRef: string;
  /** When the bank says the money left (an escrow refund, bank-escrow.md §5). */
  occurredAt?: string | undefined;
};

/** Undisputed holds: `payments:hold:refund`. Disputed: Finance staff, then a second approver. */
function needsApproval(hold: Hold, actor: Actor): boolean {
  if (hold.disputed) {
    if (actor.type !== 'staff' || !actor.permissions.includes('finance:hold:refund_disputed')) {
      throw new AppError(
        'HOLD_DISPUTED',
        409,
        'This hold is disputed; only Finance can refund it.',
      );
    }
    return true;
  }
  if (!actor.permissions.includes('payments:hold:refund')) {
    throw new AppError('FORBIDDEN', 403, 'You do not have access to this.');
  }
  return false;
}

/**
 * What a refund may take: in all, what is left of the hold; to source, what the customer paid
 * that has not gone back; to {Brand}, what is left of its contribution (promotions.md P5).
 */
function assertRefundable(
  hold: Hold,
  amountPaise: bigint,
  contributionPaise: bigint,
  /** What {Brand} already refunded of this hold's payment itself (samples.md S6). */
  platformPaise = 0n,
): void {
  if (hold.status !== 'held') {
    throw new AppError('HOLD_INVALID_TRANSITION', 409, `A ${hold.status} hold cannot be refunded.`);
  }
  // FG-12 (money-edges.md M1): what part releases paid out is no longer the hold's to refund.
  const remaining = hold.amountPaise - hold.refundedPaise - hold.releasedInPartsPaise;
  if (amountPaise + contributionPaise > remaining) {
    throw new AppError('REFUND_EXCEEDS_HOLD', 422, `Only ${remaining} paise can be refunded.`);
  }
  const paidLeft =
    hold.amountPaise -
    hold.contributionPaise -
    (hold.refundedPaise - hold.contributionReturnedPaise) -
    platformPaise;
  const contributionLeft = hold.contributionPaise - hold.contributionReturnedPaise;
  if (contributionPaise < 0n || contributionPaise > contributionLeft) {
    throw new AppError(
      'CONTRIBUTION_EXCEEDS_HOLD',
      422,
      `Only ${contributionLeft} paise of the platform's contribution is left to return.`,
    );
  }
  if (amountPaise > paidLeft) {
    throw new AppError(
      'REFUND_EXCEEDS_PAID',
      422,
      `Only ${paidLeft} paise the customer paid is left to refund; the rest was the platform's.`,
    );
  }
}

/** A hold with a refund's whole reduction taken back (rejected or failed). */
const undo = (hold: Hold, refund: Refund) => ({
  refundedPaise: hold.refundedPaise - refund.amountPaise - refund.contributionPaise,
  contributionReturnedPaise: hold.contributionReturnedPaise - refund.contributionPaise,
});

export function createRefundService(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  /** The escrow bank, which refunds escrow holds (bank-escrow.md EB1); none means none exist. */
  escrow?: EscrowGateway | undefined;
  /**
   * FG-12 (money-edges.md M2): told in the failure's transaction when one of {Brand}'s own refunds
   * fails, so a set-off resting on it is cancelled. Set once the set-offs exist (they ask for
   * these refunds), hence a holder.
   */
  hooks?: { platformRefundFailed?: (tx: Tx, refundId: string, actor: Actor) => Promise<void> };
  /** The alarm when a refund runs out of attempts; the daily error check reads the line. */
  logger?: Pick<Logger, 'error'> | false | undefined;
}) {
  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  const escrow = deps.escrow ?? createEscrowGateway(undefined);

  /** §8: the aggregator instance the hold's money was taken on; not in force is an outage. */
  async function aggregatorOf(tx: Tx, holdId: string): Promise<PaymentProvider> {
    const at = providers.of(await instanceOfHold(tx, holdId));
    if (!at) throw new ProviderUnavailableError('refund');
    return at;
  }

  /** What {Brand}'s own refunds of a hold's payment took, unless they failed or were refused. */
  async function platformTaken(tx: Tx, holdId: string): Promise<bigint> {
    const rows = await tx
      .select({ amountPaise: refunds.amountPaise, status: refunds.status })
      .from(refunds)
      .where(and(eq(refunds.holdId, holdId), eq(refunds.kind, 'platform')));
    return rows
      .filter((r) => r.status !== 'failed' && r.status !== 'rejected')
      .reduce((sum, r) => sum + r.amountPaise, 0n);
  }

  async function lockRefund(tx: Tx, where: SQL): Promise<Refund | undefined> {
    const [row] = await tx.select().from(refunds).where(where).for('update');
    return row;
  }

  async function patchRefund(tx: Tx, id: string, patch: Partial<Refund>): Promise<Refund> {
    const [row] = await tx
      .update(refunds)
      .set({ ...patch, updatedAt: clock.now() })
      .where(eq(refunds.id, id))
      .returning();
    return row as Refund;
  }

  async function moveTo(tx: Tx, refund: Refund, status: RefundStatus, patch: Partial<Refund>) {
    refundMachine.assert(refund.status, status);
    return patchRefund(tx, refund.id, { ...patch, status });
  }

  /** supplier-credit.md D1, SC1: a supplier-credit hold's money never moved, so nothing is posted. */
  const isCredit = async (tx: Tx, holdId: string): Promise<boolean> =>
    (await placeOf(tx, holdId)).custody === 'supplier_credit';

  /** Posts F6, records it on the refund, and moves the hold to `refunding` once fully covered. */
  async function postInstructed(tx: Tx, refund: Refund, hold: Hold | null, actor: Actor) {
    const credit = await isCredit(tx, refund.holdId);
    const entry = credit
      ? null
      : await postEntry(tx, refundInstructedEntry(refund, actor.ref), clock);
    // M1: a hold released in parts is refunding once refunds take all the parts left.
    if (hold && hold.refundedPaise + hold.releasedInPartsPaise === hold.amountPaise) {
      const [awaiting] = await tx
        .select({ id: refunds.id })
        .from(refunds)
        .where(and(eq(refunds.holdId, hold.id), eq(refunds.status, 'awaiting_approval')));
      if (!awaiting) await updateHold(tx, hold, { status: 'refunding' }, clock);
    }
    return entry ? patchRefund(tx, refund.id, { entryId: entry.id }) : refund;
  }

  /**
   * supplier-credit.md D1: a credit hold's refund is complete at once, with no aggregator call and
   * no posting: instructed, then completed through the webhook's own path under the refund's lock.
   */
  async function completeCredit(tx: Tx, refund: Refund): Promise<Refund> {
    const providerRefundRef = `credit:${refund.id}`;
    await moveTo(tx, refund, 'instructed', {
      providerRefundRef,
      instructedAt: clock.now(),
      attempts: refund.attempts + 1,
      lastError: null,
    });
    await service.complete(tx, { refundId: refund.id, providerRefundRef }, SYSTEM);
    const [done] = await tx.select().from(refunds).where(eq(refunds.id, refund.id));
    return done as Refund;
  }

  /** The caller's own open dispute `disputeRef` cleared, under the hold's lock (§4.1). */
  async function clearOwnDispute(tx: Tx, hold: Hold, disputeRef: string, actor: Actor) {
    const cleared = await tx
      .update(holdDisputes)
      .set({ clearedAt: clock.now(), clearedBy: actor.ref })
      .where(
        and(
          eq(holdDisputes.holdId, hold.id),
          eq(holdDisputes.disputeRef, disputeRef),
          eq(holdDisputes.openedBy, actor.ref),
          isNull(holdDisputes.clearedAt),
        ),
      )
      .returning({ id: holdDisputes.id });
    if (cleared.length === 0) return hold;
    const updated = await summarise(tx, hold, clock);
    await audit(
      tx,
      actor,
      'hold.dispute_cleared',
      { type: 'hold', id: hold.id },
      { disputeRef, openedBy: [actor.ref], disputed: updated.disputed, withRefund: true },
      clock,
    );
    return updated;
  }

  async function byKey(key: string, hash: string): Promise<Refund | null> {
    const [row] = await db.select().from(refunds).where(eq(refunds.idempotencyKey, key));
    if (row && row.requestHash !== hash) throw idempotencyMismatch();
    return row ?? null;
  }

  /** Every row of the refund's request (D9), the first first; itself alone when it is one row. */
  async function rowsOf(exec: Db | Tx, refund: Refund, lock = false): Promise<Refund[]> {
    if (!refund.requestId) return [refund];
    const query = exec
      .select()
      .from(refunds)
      .where(eq(refunds.requestId, refund.requestId))
      .orderBy(asc(refunds.createdAt), asc(refunds.id));
    const rows = await (lock ? query.for('update') : query);
    return [...rows].sort(
      (a, b) => Number(b.id === refund.requestId) - Number(a.id === refund.requestId),
    );
  }

  /** The refund as its caller knows it: a split request's rows as one (D9). */
  const presented = async (refund: Refund): Promise<Refund> =>
    refund.requestId ? presentRequest(await rowsOf(db, refund)) : refund;

  async function pendingApproval(tx: Tx, refundId: string): Promise<Refund> {
    const refund = await lockRefund(tx, eq(refunds.id, refundId));
    if (!refund) throw new AppError('NOT_FOUND', 404, 'Refund not found.');
    if (refund.status !== 'awaiting_approval') {
      throw new AppError('NOT_PENDING', 409, `This refund is already ${refund.status}.`);
    }
    return refund;
  }

  async function findForWebhook(tx: Tx, ref: WebhookRef): Promise<Refund> {
    const refund =
      (ref.refundId ? await lockRefund(tx, eq(refunds.id, ref.refundId)) : undefined) ??
      (await lockRefund(tx, eq(refunds.providerRefundRef, ref.providerRefundRef)));
    if (!refund) throw new ParkedEventError(`No refund for ${ref.providerRefundRef} yet.`);
    return refund;
  }

  async function insertForHold(
    tx: Tx,
    hold: Hold,
    input: { amountPaise: bigint; contributionPaise: bigint; reason: string },
    meta: { actor: Actor; key: string; hash: string; awaiting: boolean },
    /** partial-payments.md D9: one part of a topped-up hold's refund, to the payment it names. */
    part?: { id: string; paymentRef: string; requestId: string | null },
  ): Promise<Refund> {
    const [intent] = part
      ? []
      : await tx
          .select({ paymentRef: paymentIntents.providerPaymentRef })
          .from(paymentIntents)
          .where(eq(paymentIntents.id, hold.paymentIntentId));
    const now = clock.now();
    const [row] = await tx
      .insert(refunds)
      .values({
        id: part?.id ?? newId('rf'),
        kind: 'hold',
        customerRef: hold.customerRef,
        holdId: hold.id,
        // A held hold always has a captured payment: that is where the money goes back to.
        providerPaymentRef: part?.paymentRef ?? intent?.paymentRef ?? '',
        requestId: part?.requestId ?? null,
        amountPaise: input.amountPaise,
        contributionPaise: input.contributionPaise,
        status: meta.awaiting ? 'awaiting_approval' : 'requested',
        reason: input.reason,
        requestedBy: meta.actor.ref,
        idempotencyKey: meta.key,
        requestHash: meta.hash,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row as Refund;
  }

  const service = {
    /**
     * A refund to source. With `disputeRef`, the caller's own open dispute of that reference is
     * cleared in the same transaction (a marketplace return the caller froze the hold for,
     * marketplace-orders.md §6): the refund is recorded before the hold is undisputed, and any
     * other party's dispute still refuses it as before.
     */
    async request(
      holdId: string,
      input: {
        amountPaise: bigint;
        reason: string;
        disputeRef?: string | undefined;
        /** {Brand}'s contribution on the refunded part, back to {Brand} (promotions.md P5). */
        contributionPaise?: bigint | undefined;
      },
      actor: Actor,
      idempotencyKey: string,
    ): Promise<Refund> {
      const key = scopedKey(actor, idempotencyKey);
      const contributionPaise = input.contributionPaise ?? 0n;
      // A contribution hashes only when there is one, so earlier keys still replay.
      const hash = hashOf([
        holdId,
        input.amountPaise,
        input.reason,
        ...(input.disputeRef ? [input.disputeRef] : []),
        ...(contributionPaise > 0n ? [`contribution:${contributionPaise}`] : []),
      ]);
      const replay = await byKey(key, hash);
      if (replay) return presented(replay);

      let created: Refund[];
      try {
        created = await db.transaction(async (tx) => {
          let hold = await lockHold(tx, holdId);
          if (input.disputeRef) hold = await clearOwnDispute(tx, hold, input.disputeRef, actor);
          const awaiting = needsApproval(hold, actor);
          assertRefundable(
            hold,
            input.amountPaise,
            contributionPaise,
            await platformTaken(tx, hold.id),
          );
          const refundedPaise = hold.refundedPaise + input.amountPaise + contributionPaise;
          // Any refund ends the auto-release: its breakdown was for the whole hold, which no
          // longer matches, and if the aggregator then refuses the refund, the money waits held
          // for a decision rather than going to the payee in full (dispute-settlement.md P4).
          const reserved = await updateHold(
            tx,
            hold,
            {
              refundedPaise,
              contributionReturnedPaise: hold.contributionReturnedPaise + contributionPaise,
              autoReleaseAt: null,
              scheduledBreakdown: null,
              autoReleaseError: null,
            },
            clock,
          );
          // D9: a topped-up hold rests on several payments; each part goes back to its own. A
          // hold never topped up keeps its one row to its one payment, as before.
          const parts =
            (await topUpsOf(tx, hold.id)).length > 0
              ? routeRefund(await paymentsOfHold(tx, hold), input.amountPaise)
              : null;
          if (parts && parts.reduce((sum, p) => sum + p.amountPaise, 0n) !== input.amountPaise) {
            throw new AppError(
              'REFUND_EXCEEDS_PAID',
              422,
              "The hold's payments have no room left for this refund.",
            );
          }
          const firstId = newId('rf');
          const requestId = parts && parts.length > 1 ? firstId : null;
          const rows: Refund[] = [];
          const planned: (RefundPart | null)[] = parts ?? [null];
          for (const [i, part] of planned.entries()) {
            const last = i === planned.length - 1;
            let row = await insertForHold(
              tx,
              hold,
              {
                reason: input.reason,
                amountPaise: part?.amountPaise ?? input.amountPaise,
                // {Brand}'s contribution goes back with the first part.
                contributionPaise: i === 0 ? contributionPaise : 0n,
              },
              { actor, key: i === 0 ? key : `${key}:part-${i + 1}`, hash, awaiting },
              part
                ? { id: i === 0 ? firstId : newId('rf'), paymentRef: part.paymentRef, requestId }
                : undefined,
            );
            // The hold moves to `refunding` with the part that completes its reservation.
            if (!awaiting) row = await postInstructed(tx, row, last ? reserved : null, actor);
            rows.push(row);
          }
          const refund = rows[0]!;
          await audit(
            tx,
            actor,
            'refund.requested',
            { type: 'refund', id: refund.id },
            {
              holdId,
              amountPaise: input.amountPaise.toString(),
              ...(contributionPaise > 0n
                ? { contributionPaise: contributionPaise.toString() }
                : {}),
              status: refund.status,
              // D9: split across the hold's payments, each part its own row.
              ...(requestId
                ? { parts: rows.map((r) => ({ id: r.id, amountPaise: r.amountPaise.toString() })) }
                : {}),
            },
            clock,
          );
          return rows;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await byKey(key, hash);
        if (!winner) throw error;
        return presented(winner);
      }
      const asked: Refund[] = [];
      for (const row of created) {
        asked.push(row.status === 'requested' ? await service.instruct(row.id) : row);
      }
      return presentRequest(asked);
    },

    /** samples.md S6: {Brand}'s own refund of the hold's payment (platform-refunds.ts). */
    requestPlatform: (...args: Parameters<PlatformRefunds['request']>): Promise<Refund> =>
      platform.request(...args),

    /** The second person on a disputed-hold refund (maker-checker). */
    async approve(refundId: string, actor: Actor): Promise<Refund> {
      const approved = await db.transaction(async (tx) => {
        const refund = await pendingApproval(tx, refundId);
        if (refund.requestedBy === actor.ref) {
          throw new AppError(
            'MAKER_CHECKER',
            409,
            'Someone other than the requester must approve.',
          );
        }
        const hold = await lockHold(tx, refund.holdId);
        // D9: a split request is approved whole, every part at once.
        const rows = await rowsOf(tx, refund, true);
        const posted: Refund[] = [];
        for (const [i, row] of rows.entries()) {
          const moved = await moveTo(tx, row, 'requested', { approvedBy: actor.ref });
          posted.push(await postInstructed(tx, moved, i === rows.length - 1 ? hold : null, actor));
        }
        await audit(tx, actor, 'refund.approved', { type: 'refund', id: refundId }, null, clock);
        return posted;
      });
      const asked: Refund[] = [];
      for (const row of approved) asked.push(await service.instruct(row.id));
      return presentRequest(asked);
    },

    async reject(refundId: string, note: string, actor: Actor): Promise<Refund> {
      return db.transaction(async (tx) => {
        const refund = await pendingApproval(tx, refundId);
        let hold = await lockHold(tx, refund.holdId);
        // D9: a split request is rejected whole.
        const updated: Refund[] = [];
        for (const row of await rowsOf(tx, refund, true)) {
          hold = await updateHold(tx, hold, undo(hold, row), clock);
          updated.push(await moveTo(tx, row, 'rejected', { lastError: note }));
        }
        await audit(
          tx,
          actor,
          'refund.rejected',
          { type: 'refund', id: refundId },
          { note },
          clock,
        );
        return presentRequest(updated);
      });
    },

    /**
     * Asks the aggregator to refund; on failure the refund stays `requested` for the sweep. The
     * row stays locked across the call, so a request and a sweep instructing at once make one
     * call: the second skips the locked row instead of asking again (R1-52).
     */
    async instruct(refundId: string): Promise<Refund> {
      const claimed = await db.transaction(async (tx) => {
        const [refund] = await tx
          .select()
          .from(refunds)
          .where(eq(refunds.id, refundId))
          .for('update', { skipLocked: true });
        if (!refund || refund.status !== 'requested') return refund ?? null;
        // D1: a supplier-credit hold has no money to send back; it is complete here.
        if (await isCredit(tx, refund.holdId)) return completeCredit(tx, refund);
        let providerRefundRef: string;
        try {
          // An escrow hold's money goes back from the bank, never from the aggregator.
          const place = await placeOf(tx, refund.holdId);
          providerRefundRef =
            place.custody === 'escrow_bank'
              ? await escrow.refund(place, {
                  holdId: refund.holdId,
                  refundId: refund.id,
                  providerCreditRef: refund.providerPaymentRef,
                  amountPaise: refund.amountPaise,
                })
              : (
                  await (
                    await aggregatorOf(tx, refund.holdId)
                  ).createRefund({
                    refundId: refund.id,
                    providerPaymentRef: refund.providerPaymentRef,
                    amountPaise: refund.amountPaise,
                  })
                ).providerRefundRef;
        } catch (error) {
          const attempts = refund.attempts + 1;
          const lastError = error instanceof Error ? error.message : String(error);
          const tried = await patchRefund(tx, refundId, { attempts, lastError });
          if (attempts < MAX_INSTRUCT_ATTEMPTS) return tried;
          // The sweep asks no more: the refund fails as if the aggregator had refused it, so the
          // money is held again, its owner is told and Finance sees it failed, never `requested`
          // for good (as a payout after MAX_PAYOUT_ATTEMPTS).
          await service.fail(
            tx,
            { refundId, providerRefundRef: '', failureCode: INSTRUCT_FAILED },
            SYSTEM,
          );
          if (deps.logger) deps.logger.error({ refundId, attempts, lastError }, 'refund failed');
          const [failed] = await tx.select().from(refunds).where(eq(refunds.id, refundId));
          return failed as Refund;
        }
        return moveTo(tx, refund, 'instructed', {
          providerRefundRef,
          instructedAt: clock.now(),
          attempts: refund.attempts + 1,
          lastError: null,
        });
      });
      if (claimed) return claimed;
      // Missing, or another instruct holds it right now.
      const [current] = await db.select().from(refunds).where(eq(refunds.id, refundId));
      if (!current) throw new AppError('NOT_FOUND', 404, 'Refund not found.');
      return current;
    },

    /**
     * Retries refunds the aggregator has not accepted yet; returns how many it instructed. One
     * already past its attempts (left `requested` before they ended in `failed`) gets a last try.
     */
    async instructPending(): Promise<number> {
      const pending = await db
        .select({ id: refunds.id })
        .from(refunds)
        .where(eq(refunds.status, 'requested'))
        .orderBy(asc(refunds.createdAt))
        .limit(INSTRUCT_BATCH);
      let instructed = 0;
      for (const { id } of pending) {
        const { status } = await service.instruct(id);
        if (status === 'instructed' || status === 'completed') instructed += 1;
      }
      return instructed;
    },

    /** Webhook: the aggregator paid the customer (F7). */
    async complete(tx: Tx, ref: WebhookRef, actor: Actor): Promise<void> {
      const refund = await findForWebhook(tx, ref);
      if (refund.status === 'completed') return;
      const updated = await moveTo(tx, refund, 'completed', {
        providerRefundRef: ref.providerRefundRef,
        completedAt: clock.now(),
      });
      if (!(await isCredit(tx, refund.holdId))) {
        const leg = await legOf(tx, refund.holdId, ref.occurredAt);
        await postEntry(tx, refundCompletedEntry(updated, actor.ref, leg), clock);
      }
      const holdStatus = refund.kind === 'hold' ? await settleHold(tx, refund.holdId) : 'n/a';
      const [hold] = await tx
        .select({ purpose: holds.purpose, purposeRef: holds.purposeRef })
        .from(holds)
        .where(eq(holds.id, refund.holdId));
      if (refund.kind === 'platform') {
        // The hold never moved, so its own refund event would mislead its owner (samples.md S6).
        await enqueueEvent(
          tx,
          HoldPlatformRefundedV1,
          {
            data: {
              holdId: refund.holdId,
              refundId: refund.id,
              customerRef: refund.customerRef,
              purpose: hold?.purpose ?? 'order',
              purposeRef: hold?.purposeRef ?? '',
              amountPaise: refund.amountPaise.toString(),
              reason: refund.reason,
            },
            producer: 'payments',
          },
          clock,
        );
        return;
      }
      // D9: a split request is one refund to its owner, told once, when every part is back with
      // the customer. The hold's lock (settleHold) makes the last part to complete see the rest.
      let whole = updated;
      if (refund.requestId) {
        const rows = await rowsOf(tx, updated);
        if (rows.some((r) => r.status !== 'completed')) {
          await audit(
            tx,
            actor,
            'refund.part_completed',
            { type: 'refund', id: refund.id },
            { requestId: refund.requestId, amountPaise: refund.amountPaise.toString() },
            clock,
          );
          return;
        }
        whole = presentRequest(rows);
      }
      await enqueueEvent(
        tx,
        HoldRefundedV1,
        {
          data: {
            holdId: refund.holdId,
            refundId: whole.id,
            customerRef: refund.customerRef,
            purpose: hold?.purpose ?? 'order',
            purposeRef: hold?.purposeRef ?? '',
            amountPaise: whole.amountPaise.toString(),
            holdStatus,
            ...(whole.contributionPaise > 0n
              ? { contributionPaise: whole.contributionPaise.toString() }
              : {}),
          },
          producer: 'payments',
        },
        clock,
      );
    },

    /** Webhook: the aggregator could not refund; F6 is reversed and the money is held again. */
    async fail(tx: Tx, ref: WebhookRef & { failureCode: string }, actor: Actor): Promise<void> {
      const refund = await findForWebhook(tx, ref);
      if (refund.status === 'failed') return;
      const failedRow = await moveTo(tx, refund, 'failed', { failureCode: ref.failureCode });
      if (refund.entryId) {
        const failed = refund.kind === 'platform' ? platformRefundFailedEntry : refundFailedEntry;
        await postEntry(tx, failed({ ...refund, entryId: refund.entryId }, actor.ref), clock);
      }
      if (refund.kind === 'platform')
        await deps.hooks?.platformRefundFailed?.(tx, refund.id, actor);
      if (refund.kind === 'hold') {
        const hold = await lockHold(tx, refund.holdId);
        await updateHold(
          tx,
          hold,
          {
            ...undo(hold, refund),
            ...(hold.status === 'refunding' ? { status: 'held' as const } : {}),
          },
          clock,
        );
      }
      // D9: one part of a split request failed. Its owner is told the request failed only when
      // every part did (nothing went back, so asking again is safe). While another part is back
      // with the customer or on its way, saying "failed" would have the whole amount asked again
      // and that part returned twice: this part's money is in the hold again, Finance gets a
      // break, and the request stays unsettled.
      let whole = failedRow;
      if (refund.requestId) {
        const rows = await rowsOf(tx, failedRow);
        if (rows.some((r) => r.status !== 'failed')) {
          await openBreak(
            tx,
            {
              kind: 'REFUND_PART_FAILED',
              amountPaise: refund.amountPaise,
              holdId: refund.holdId,
              ...(refund.entryId ? { ledgerRef: refund.entryId } : {}),
              providerRef: ref.providerRefundRef,
              note: `Part ${refund.id} of refund ${refund.requestId} failed (${ref.failureCode}); its money is held again and the rest of the refund stands.`,
            },
            clock,
          );
          await audit(
            tx,
            actor,
            'refund.part_failed',
            { type: 'refund', id: refund.id },
            {
              requestId: refund.requestId,
              amountPaise: refund.amountPaise.toString(),
              failureCode: ref.failureCode,
            },
            clock,
          );
          return;
        }
        // Every part failed: nothing went back, so an earlier part's break has nothing left to
        // settle (and would keep the hold from its release for no reason).
        const entries = rows.flatMap((r) => (r.entryId ? [r.entryId] : []));
        if (entries.length > 0) {
          await tx
            .update(reconciliationBreaks)
            .set({ status: 'explained', resolvedBy: actor.ref, resolvedAt: clock.now() })
            .where(
              and(
                eq(reconciliationBreaks.holdId, refund.holdId),
                eq(reconciliationBreaks.kind, 'REFUND_PART_FAILED'),
                eq(reconciliationBreaks.status, 'open'),
                inArray(reconciliationBreaks.ledgerRef, entries),
              ),
            );
        }
        whole = presentRequest(rows);
      }
      await enqueueEvent(
        tx,
        RefundFailedV1,
        {
          data: {
            refundId: whole.id,
            holdId: refund.holdId,
            customerRef: refund.customerRef,
            amountPaise: whole.amountPaise.toString(),
            failureCode: ref.failureCode,
          },
          producer: 'payments',
        },
        clock,
      );
    },

    /** A payment the customer should not have made (duplicate or late) goes straight back. */
    async refundExcess(
      tx: Tx,
      input: {
        holdId: string;
        customerRef: string;
        providerPaymentRef: string;
        amountPaise: bigint;
        reason: string;
      },
      actor: Actor,
    ): Promise<Refund> {
      const now = clock.now();
      const key = `excess:${input.providerPaymentRef}`;
      const [row] = await tx
        .insert(refunds)
        .values({
          id: newId('rf'),
          kind: 'excess_payment',
          ...input,
          status: 'requested',
          requestedBy: actor.ref,
          idempotencyKey: key,
          requestHash: hashOf([key]),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      // FG-10 H8: the customer hears that the money goes back, and why. Never the account.
      const [hold] = await tx
        .select({ purpose: holds.purpose, purposeRef: holds.purposeRef })
        .from(holds)
        .where(eq(holds.id, input.holdId));
      if (hold) {
        const reason = (PAYMENT_RETURN_REASONS as readonly string[]).includes(input.reason)
          ? (input.reason as (typeof PAYMENT_RETURN_REASONS)[number])
          : 'other';
        await enqueueEvent(
          tx,
          PaymentReturnedV1,
          {
            data: {
              refundId: row!.id,
              holdId: input.holdId,
              customerRef: input.customerRef,
              purpose: hold.purpose,
              purposeRef: hold.purposeRef,
              amountPaise: input.amountPaise.toString(),
              reason,
            },
            producer: 'payments',
          },
          clock,
        );
      }
      return postInstructed(tx, row as Refund, null, actor);
    },

    /** Finance's queues (ops-finance.md §3): e.g. refunds awaiting a second person's approval. */
    async list(filter: { status?: RefundStatus | undefined }): Promise<Refund[]> {
      const rows = await db
        .select()
        .from(refunds)
        .where(filter.status ? eq(refunds.status, filter.status) : undefined)
        .orderBy(desc(refunds.createdAt))
        .limit(200);
      // D9: a split request is listed once, in its own state (never `failed` or `completed` on
      // the strength of one part).
      const requestIds = [...new Set(rows.flatMap((r) => (r.requestId ? [r.requestId] : [])))];
      const siblings =
        requestIds.length > 0
          ? await db.select().from(refunds).where(inArray(refunds.requestId, requestIds))
          : [];
      return collapseRequests(rows, siblings).filter(
        (r) => !filter.status || r.status === filter.status,
      );
    },

    /** One refund, as the service that asked for it checks on it (samples.md: a lost answer). */
    async get(refundId: string): Promise<Refund> {
      const [row] = await db.select().from(refunds).where(eq(refunds.id, refundId));
      if (!row) throw new AppError('NOT_FOUND', 404, 'Refund not found.');
      return presented(row);
    },

    /** The hold's refunds, oldest first; a split request as one (D9). */
    async listForHold(holdId: string): Promise<Refund[]> {
      const rows = await db
        .select()
        .from(refunds)
        .where(eq(refunds.holdId, holdId))
        .orderBy(asc(refunds.createdAt), asc(refunds.id));
      return collapseRequests(rows);
    },
  };

  const platform = createPlatformRefunds({
    db,
    clock,
    byKey,
    platformTaken,
    patchRefund,
    instruct: (refundId) => service.instruct(refundId),
  });

  /** After a hold refund completes: `refunded` once nothing more is in flight. */
  async function settleHold(tx: Tx, holdId: string): Promise<string> {
    const hold = await lockHold(tx, holdId);
    const [open] = await tx
      .select({ id: refunds.id })
      .from(refunds)
      .where(and(eq(refunds.holdId, hold.id), inArray(refunds.status, OPEN)));
    if (hold.status !== 'refunding' || open) return hold.status;
    const done = await updateHold(tx, hold, { status: 'refunded', refundedAt: clock.now() }, clock);
    return done.status;
  }

  return service;
}

export type RefundService = ReturnType<typeof createRefundService>;
