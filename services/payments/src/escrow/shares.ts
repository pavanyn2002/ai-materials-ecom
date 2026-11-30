// {Brand}'s share of a released escrow hold (docs/design/bank-escrow.md EB4): commission, fees
// and their GST, the TDS and TCS it remits, paid out of the escrow account to {Brand}'s bank (F5
// on the escrow account). A share the bank fails, or that cannot reach it, is a break for Finance,
// and is sent again only when two Finance people agree, as payouts are (SVC-8): one asks, another
// approves, and the bank gets it under a new key (`eps_…:retryN`).
import { AppError, newId, stateMachine, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { escrowPlatformShares, reconciliationBreaks, type PlatformShareStatus } from '../db/schema';
import { ParkedEventError } from '../holds/refunds';
import { audit, openBreak, type Actor, type Hold } from '../holds/shared';
import { postEntry } from '../ledger/journal';
import type { EscrowEvent } from '../providers/escrow-bank';
import { placeOf, type EscrowGateway } from './custody';
import { platformShareSettledEntry } from './flows';

export type PlatformShare = typeof escrowPlatformShares.$inferSelect;

/**
 * Asked of the bank, then paid out. The bank is the truth (a failed share may still settle), and a
 * failed one goes back to pending only through a two-person retry.
 */
export const shareMachine = stateMachine<PlatformShareStatus>('platform share', {
  pending: ['instructed', 'failed', 'settled'],
  instructed: ['settled', 'failed'],
  failed: ['pending', 'settled'],
  settled: [],
});

/** Attempts to instruct a share before it fails and Finance sees it. */
export const MAX_SHARE_ATTEMPTS = 10;
const BATCH = 50;
export const SHARE_PREFIX = 'eps_';

/** The bank's key for a share: its id, then `:retryN` after each approved retry. */
export const shareKey = (s: PlatformShare) =>
  s.retries === 0 ? s.id : `${s.id}:retry${s.retries}`;
/** The share an instruction id names, without its retry suffix. */
const shareIdOf = (instructionId: string) => instructionId.split(':')[0]!;

const aggregate = (id: string) => ({ type: 'escrow_platform_share', id });
const retryNotRequested = () =>
  new AppError('RETRY_NOT_REQUESTED', 409, 'No retry of this share is waiting for approval.');

type Settled = Extract<EscrowEvent, { type: 'escrow.release.settled' }>;
type Failed = Extract<EscrowEvent, { type: 'escrow.release.failed' }>;

export function createPlatformShares(deps: {
  db: Db;
  clock: Clock;
  gateway: EscrowGateway;
  logger?: Logger | false | undefined;
}) {
  const { db, clock } = deps;

  async function lockShare(tx: Tx, id: string): Promise<PlatformShare | undefined> {
    const [row] = await tx
      .select()
      .from(escrowPlatformShares)
      .where(eq(escrowPlatformShares.id, id))
      .for('update');
    return row;
  }

  async function moveShare(
    tx: Tx,
    share: PlatformShare,
    to: PlatformShareStatus,
    patch: Partial<PlatformShare>,
  ): Promise<PlatformShare> {
    shareMachine.assert(share.status, to);
    const [row] = await tx
      .update(escrowPlatformShares)
      .set({ ...patch, status: to, updatedAt: clock.now() })
      .where(eq(escrowPlatformShares.id, share.id))
      .returning();
    return row as PlatformShare;
  }

  /**
   * A failed share: its break for Finance, once per attempt (its ledger ref names the key), and
   * the alarm line.
   */
  async function markFailed(
    tx: Tx,
    share: PlatformShare,
    failureCode: string,
    patch: Partial<PlatformShare>,
  ): Promise<PlatformShare> {
    const failed = await moveShare(tx, share, 'failed', { ...patch, failureCode });
    const ref = shareKey(share);
    const [known] = await tx
      .select({ id: reconciliationBreaks.id })
      .from(reconciliationBreaks)
      .where(
        and(
          eq(reconciliationBreaks.kind, 'ESCROW_SHARE_FAILED'),
          eq(reconciliationBreaks.ledgerRef, ref),
        ),
      );
    if (!known) {
      await openBreak(
        tx,
        {
          kind: 'ESCROW_SHARE_FAILED',
          amountPaise: share.amountPaise,
          holdId: share.holdId,
          ledgerRef: ref,
          note: `Escrow bank: our share ${share.id} of hold ${share.holdId} failed (${failureCode}); retry it on the bank escrow screen.`,
        },
        clock,
      );
    }
    if (deps.logger) deps.logger.error({ shareId: share.id, failureCode }, 'escrow share failed');
    return failed;
  }

  /** A failed share under its lock: only a failed one is retried. */
  async function lockFailed(tx: Tx, id: string): Promise<PlatformShare> {
    const share = await lockShare(tx, id);
    if (!share) throw new AppError('NOT_FOUND', 404, 'Share not found.');
    if (share.status !== 'failed') {
      throw new AppError('SHARE_NOT_FAILED', 409, `This share is ${share.status}.`);
    }
    return share;
  }

  const service = {
    /** EB4: recorded in the release's transaction, paid out after its commit. */
    async recordShare(tx: Tx, hold: Hold, amountPaise: bigint, actor: Actor): Promise<void> {
      if (amountPaise <= 0n) return;
      const place = await placeOf(tx, hold.id);
      if (!place.accountId) {
        throw new AppError('NOT_FOUND', 404, 'No escrow account for this hold.');
      }
      const now = clock.now();
      const id = newId('eps');
      await tx.insert(escrowPlatformShares).values({
        id,
        holdId: hold.id,
        accountId: place.accountId,
        amountPaise,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
      await audit(
        tx,
        actor,
        'escrow_share.recorded',
        aggregate(id),
        { holdId: hold.id, amountPaise: amountPaise.toString() },
        clock,
      );
    },

    /**
     * Asks the bank to pay a share out, under its current key. A failure stays pending for the
     * sweep; after MAX_SHARE_ATTEMPTS the share fails with a break. The row stays locked across
     * the call, so two instructs at once make one call.
     */
    async instructShare(id: string): Promise<PlatformShare | null> {
      return db.transaction(async (tx) => {
        const [share] = await tx
          .select()
          .from(escrowPlatformShares)
          .where(eq(escrowPlatformShares.id, id))
          .for('update', { skipLocked: true });
        if (!share || share.status !== 'pending') return share ?? null;
        const place = await placeOf(tx, share.holdId);
        let providerRef: string;
        try {
          providerRef = await deps.gateway.release(place, {
            holdId: share.holdId,
            instructionId: shareKey(share),
            amountPaise: share.amountPaise,
            payee: { kind: 'platform' },
          });
        } catch (error) {
          const lastError = error instanceof Error ? error.message : String(error);
          const attempts = share.attempts + 1;
          if (attempts >= MAX_SHARE_ATTEMPTS) {
            return markFailed(tx, share, 'instruct_failed', { attempts, lastError });
          }
          const [row] = await tx
            .update(escrowPlatformShares)
            .set({ attempts, lastError, updatedAt: clock.now() })
            .where(eq(escrowPlatformShares.id, share.id))
            .returning();
          return row as PlatformShare;
        }
        return moveShare(tx, share, 'instructed', {
          providerRef,
          attempts: share.attempts + 1,
          lastError: null,
          instructedAt: clock.now(),
        });
      });
    },

    /** The release's shares, after its commit. */
    async instructSharesOf(holdId: string): Promise<void> {
      const rows = await db
        .select({ id: escrowPlatformShares.id })
        .from(escrowPlatformShares)
        .where(
          and(eq(escrowPlatformShares.holdId, holdId), eq(escrowPlatformShares.status, 'pending')),
        );
      for (const { id } of rows) await service.instructShare(id);
    },

    /** The sweep: shares the bank has not accepted yet. */
    async instructPendingShares(): Promise<number> {
      const rows = await db
        .select({ id: escrowPlatformShares.id })
        .from(escrowPlatformShares)
        .where(
          and(
            eq(escrowPlatformShares.status, 'pending'),
            lt(escrowPlatformShares.attempts, MAX_SHARE_ATTEMPTS),
          ),
        )
        .orderBy(asc(escrowPlatformShares.updatedAt))
        .limit(BATCH);
      let done = 0;
      for (const { id } of rows) {
        if ((await service.instructShare(id))?.status === 'instructed') done += 1;
      }
      return done;
    },

    /** The bank paid {Brand}'s share to its bank (F5 on the escrow account), under any key. */
    async settleShare(tx: Tx, event: Settled, actor: Actor): Promise<void> {
      const share = await lockShare(tx, shareIdOf(event.instructionId));
      if (!share) throw new ParkedEventError(`No platform share ${event.instructionId} yet.`);
      if (share.status === 'settled') return;
      const at = event.occurredAt ? new Date(event.occurredAt) : clock.now();
      const settledAt = Number.isNaN(at.getTime()) ? clock.now() : at;
      const entry = await postEntry(
        tx,
        platformShareSettledEntry(share, settledAt, actor.ref),
        clock,
      );
      await moveShare(tx, share, 'settled', {
        providerRef: event.providerRef,
        settledAt,
        entryId: entry.id,
        retryRequestedBy: null,
        retryRequestedAt: null,
      });
      await audit(
        tx,
        actor,
        'escrow_share.settled',
        aggregate(share.id),
        { entryId: entry.id },
        clock,
      );
    },

    /**
     * The bank could not pay a share out. A late failure for an instruction a retry has replaced
     * changes nothing.
     */
    async failShare(tx: Tx, event: Failed): Promise<void> {
      const share = await lockShare(tx, shareIdOf(event.instructionId));
      if (!share) throw new ParkedEventError(`No platform share ${event.instructionId} yet.`);
      if (share.status !== 'pending' && share.status !== 'instructed') return;
      const current =
        share.providerRef === event.providerRef ||
        (share.providerRef === null && event.instructionId === shareKey(share));
      if (!current) return;
      await markFailed(tx, share, event.failureCode, {});
    },

    /** One Finance person asks to send a failed share again; another approves. */
    async requestRetry(id: string, actor: Actor): Promise<PlatformShare> {
      return db.transaction(async (tx) => {
        const share = await lockFailed(tx, id);
        if (share.retryRequestedBy === actor.ref) return share;
        if (share.retryRequestedBy) {
          throw new AppError(
            'RETRY_REQUESTED',
            409,
            'A retry of this share is already waiting for a second Finance person.',
          );
        }
        const [asked] = await tx
          .update(escrowPlatformShares)
          .set({
            retryRequestedBy: actor.ref,
            retryRequestedAt: clock.now(),
            updatedAt: clock.now(),
          })
          .where(eq(escrowPlatformShares.id, id))
          .returning();
        await audit(tx, actor, 'escrow_share.retry_requested', aggregate(id), null, clock);
        return asked as PlatformShare;
      });
    },

    /** The second person sends the share again under its next key. */
    async approveRetry(id: string, actor: Actor): Promise<PlatformShare> {
      await db.transaction(async (tx) => {
        const share = await lockFailed(tx, id);
        const requestedBy = share.retryRequestedBy;
        if (!requestedBy) throw retryNotRequested();
        if (requestedBy === actor.ref) {
          throw new AppError(
            'MAKER_CHECKER',
            409,
            'Someone other than the requester must approve.',
          );
        }
        await moveShare(tx, share, 'pending', {
          retries: share.retries + 1,
          attempts: 0,
          providerRef: null,
          failureCode: null,
          lastError: null,
          retryRequestedBy: null,
          retryRequestedAt: null,
        });
        await audit(tx, actor, 'escrow_share.retried', aggregate(id), { requestedBy }, clock);
      });
      return (await service.instructShare(id)) as PlatformShare;
    },

    /** Declines a retry request (anyone in Finance, the asker included); the share stays failed. */
    async rejectRetry(id: string, note: string, actor: Actor): Promise<PlatformShare> {
      return db.transaction(async (tx) => {
        const share = await lockFailed(tx, id);
        const requestedBy = share.retryRequestedBy;
        if (!requestedBy) throw retryNotRequested();
        const [declined] = await tx
          .update(escrowPlatformShares)
          .set({ retryRequestedBy: null, retryRequestedAt: null, updatedAt: clock.now() })
          .where(eq(escrowPlatformShares.id, id))
          .returning();
        const after = { requestedBy, note };
        await audit(tx, actor, 'escrow_share.retry_rejected', aggregate(id), after, clock);
        return declined as PlatformShare;
      });
    },

    /** {Brand}'s shares by status, newest first (failed ones need Finance). */
    list(filter: { status?: PlatformShareStatus | undefined }) {
      return db
        .select()
        .from(escrowPlatformShares)
        .where(filter.status ? eq(escrowPlatformShares.status, filter.status) : undefined)
        .orderBy(desc(escrowPlatformShares.createdAt))
        .limit(200);
    },
  };
  return service;
}

export type PlatformShares = ReturnType<typeof createPlatformShares>;
