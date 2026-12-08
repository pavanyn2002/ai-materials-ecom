// Set-offs (docs/design/money-edges.md M2, FG-12): a refund owed to a buyer after the hold was paid
// out to its payee. {Brand} refunds the buyer from its own money (a platform refund, samples.md S6)
// and the payee owes it back: a receivable recovered from the payee's next releases, oldest first,
// never more than a release pays it, or written off by two Finance people. A failed refund
// cancels the set-off before anything is recovered (recovery waits for the refund to complete).
import { AppError, Money, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import {
  holds,
  refunds,
  releaseBreakdowns,
  setOffRecoveries,
  setOffs,
  type SetOffStatus,
} from '../db/schema';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  isUniqueViolation,
  scopedKey,
  type Actor,
} from '../holds/shared';
import { postEntry, type EntryLine } from '../ledger/journal';
import { setOffTake } from './set-off-rules';

export type SetOff = typeof setOffs.$inferSelect;
export type SetOffRecovery = typeof setOffRecoveries.$inferSelect;
type Refund = typeof refunds.$inferSelect;

export const SET_OFF_STATUSES = ['open', 'recovered', 'written_off', 'cancelled'] as const;
/** Finance's second person on a write-off (maker-checker), as a payout retry (SVC-8). */
export const SET_OFF_WRITE_OFF = 'finance:set_off:write_off';

const line = (account: string, paise: bigint, role: string, partyRef?: string): EntryLine => ({
  account,
  partyRef,
  amount: Money.ofPaise(paise),
  role,
});
const target = (id: string) => ({ type: 'set_off', id });
const notFound = () => new AppError('NOT_FOUND', 404, 'No such set-off.');

export interface OpenSetOffInput {
  holdId: string;
  payeeRef: string;
  amountPaise: bigint;
  reason: string;
  /** The caller's own reference for the debt (core-api's payout recovery). */
  sourceRef: string;
}

export function createSetOffs(deps: {
  db: Db;
  clock: Clock;
  /** {Brand}'s own refund of the hold's payment to the buyer (platform-refunds.ts). */
  platformRefund(
    holdId: string,
    input: { amountPaise: bigint; reason: string },
    actor: Actor,
    idempotencyKey: string,
  ): Promise<Refund>;
  /** The alarm when two asks for one source raced and both refunded the buyer. */
  logger?: Pick<Logger, 'error'> | false | undefined;
}) {
  const { db, clock } = deps;

  async function byKey(key: string, hash: string): Promise<SetOff | null> {
    const [row] = await db.select().from(setOffs).where(eq(setOffs.requestKey, key));
    if (row && row.requestHash !== hash) throw idempotencyMismatch();
    return row ?? null;
  }

  async function lock(tx: Tx, id: string): Promise<SetOff> {
    const [row] = await tx.select().from(setOffs).where(eq(setOffs.id, id)).for('update');
    if (!row) throw notFound();
    return row;
  }

  async function patch(tx: Tx, row: SetOff, set: Partial<SetOff>): Promise<SetOff> {
    const [next] = await tx
      .update(setOffs)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(setOffs.id, row.id))
      .returning();
    return next!;
  }

  /** The payee was released something from this hold (a part or the whole), as which kind. */
  async function payeeOf(
    holdId: string,
    payeeRef: string,
    amountPaise: bigint,
  ): Promise<'vendor' | 'seller'> {
    const [hold] = await db.select().from(holds).where(eq(holds.id, holdId));
    if (!hold) throw new AppError('NOT_FOUND', 404, 'Hold not found.');
    // The buyer's refund comes from {Brand}'s balance at the aggregator: only a hold paid there.
    if (hold.custody !== 'pa') {
      throw new AppError(
        'CUSTODY_UNSUPPORTED',
        409,
        'Only a hold paid at the aggregator can be refunded and set off.',
      );
    }
    const released = await db
      .select({ lines: releaseBreakdowns.lines })
      .from(releaseBreakdowns)
      .where(and(eq(releaseBreakdowns.holdId, holdId), eq(releaseBreakdowns.payeeRef, payeeRef)));
    const kind = released[0]?.lines.payeeKind;
    if (kind !== 'vendor' && kind !== 'seller') {
      throw new AppError(
        'SET_OFF_NOT_PAID_OUT',
        409,
        'Nothing of this hold was released to that payee: refund the hold itself.',
      );
    }
    // Review L2: never more than the payee's releases of this hold supplied.
    const supplied = released.reduce((sum, r) => sum + BigInt(r.lines.supplyPaise ?? '0'), 0n);
    if (amountPaise > supplied) {
      throw new AppError(
        'SET_OFF_EXCEEDS_RELEASED',
        422,
        `Only ${supplied} paise of this hold was released to that payee.`,
      );
    }
    return kind;
  }

  const service = {
    /**
     * M2: the buyer refunded from {Brand}'s money and the payee's debt opened, by the caller's key.
     * The refund is asked first under a key derived from this one (a replay finds it); the set-off
     * is recorded under the refund's lock, refused if the refund failed meanwhile.
     */
    async open(input: OpenSetOffInput, actor: Actor, idempotencyKey: string): Promise<SetOff> {
      const key = scopedKey(actor, idempotencyKey);
      const hash = hashOf([
        'set_off',
        input.holdId,
        input.payeeRef,
        input.amountPaise,
        input.reason,
        input.sourceRef,
      ]);
      const replay = await byKey(key, hash);
      if (replay) return replay;
      const payeeKind = await payeeOf(input.holdId, input.payeeRef, input.amountPaise);
      // Review H1: a live set-off for this source is the answer; never a second refund for it.
      const [live] = await db
        .select()
        .from(setOffs)
        .where(
          and(
            eq(setOffs.openedBy, actor.ref),
            eq(setOffs.sourceRef, input.sourceRef),
            ne(setOffs.status, 'cancelled'),
          ),
        );
      if (live) {
        throw new AppError(
          'SET_OFF_EXISTS',
          409,
          `This source already has set-off ${live.id}; nothing more is refunded.`,
          { setOffId: live.id },
        );
      }
      const refund = await deps.platformRefund(
        input.holdId,
        { amountPaise: input.amountPaise, reason: input.reason.slice(0, 200) },
        actor,
        `${idempotencyKey}:refund`,
      );
      try {
        return await db.transaction(async (tx) => {
          const [locked] = await tx
            .select()
            .from(refunds)
            .where(eq(refunds.id, refund.id))
            .for('update');
          if (!locked || locked.status === 'failed' || locked.status === 'rejected') {
            throw new AppError(
              'REFUND_FAILED',
              409,
              "The buyer's refund failed; nothing is owed back. Ask again with a new key.",
            );
          }
          const id = newId('sof');
          const entry = await postEntry(
            tx,
            {
              idempotencyKey: `set-off:${id}`,
              kind: 'set_off_opened',
              source: { type: 'set_off', id },
              description: "Refund after payout: the payee's to bear, set off against its payouts",
              lines: [
                line('payee_set_off_receivable', locked.amountPaise, 'set_off', input.payeeRef),
                line('promotion_expense', -locked.amountPaise, 'set_off'),
              ],
              createdBy: actor.ref,
              requestId: actor.requestId,
            },
            clock,
          );
          const now = clock.now();
          const [row] = await tx
            .insert(setOffs)
            .values({
              id,
              payeeRef: input.payeeRef,
              payeeKind,
              holdId: input.holdId,
              refundId: locked.id,
              sourceRef: input.sourceRef,
              reason: input.reason,
              // What the refund took (at most what the buyer paid and has not had back).
              amountPaise: locked.amountPaise,
              status: 'open',
              entryId: entry.id,
              openedBy: actor.ref,
              requestKey: key,
              requestHash: hash,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'set_off.opened',
            target(id),
            {
              holdId: input.holdId,
              payeeRef: input.payeeRef,
              refundId: locked.id,
              amountPaise: locked.amountPaise.toString(),
              sourceRef: input.sourceRef,
            },
            clock,
          );
          return row!;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await byKey(key, hash);
        if (winner) return winner;
        // Another ask for this source, under another key, recorded its set-off first: the
        // answer the check above gives when it comes later, never a 500. This ask's own refund
        // was made too; it shows in Finance's refunds with no set-off and is logged.
        const [other] = await db
          .select()
          .from(setOffs)
          .where(
            and(
              eq(setOffs.openedBy, actor.ref),
              eq(setOffs.sourceRef, input.sourceRef),
              ne(setOffs.status, 'cancelled'),
            ),
          );
        if (!other) throw error;
        if (deps.logger) {
          deps.logger.error(
            { setOffId: other.id, refundId: refund.id, sourceRef: input.sourceRef },
            'set-off raced: a second platform refund has no set-off',
          );
        }
        throw new AppError(
          'SET_OFF_EXISTS',
          409,
          `This source already has set-off ${other.id}; nothing more is refunded.`,
          { setOffId: other.id },
        );
      }
    },

    /**
     * M2: inside a release to the payee (whole or a part), its open set-offs whose refund reached
     * the buyer, oldest first, each take what is left of the payout up to what it still owes. Never
     * more than `availablePaise` in all, so a payout never goes below zero. Answers what it took.
     */
    async recover(
      tx: Tx,
      release: {
        holdId: string;
        releaseId: string;
        payeeRef: string;
        availablePaise: bigint;
        actor: Actor;
      },
    ): Promise<bigint> {
      if (release.availablePaise <= 0n) return 0n;
      const open = await tx
        .select({ setOff: setOffs })
        .from(setOffs)
        .innerJoin(refunds, eq(refunds.id, setOffs.refundId))
        .where(
          and(
            eq(setOffs.payeeRef, release.payeeRef),
            eq(setOffs.status, 'open'),
            eq(refunds.status, 'completed'),
          ),
        )
        .orderBy(asc(setOffs.createdAt), asc(setOffs.id))
        .for('update', { of: setOffs });
      const takes = setOffTake(
        open.map(({ setOff }) => ({
          id: setOff.id,
          outstandingPaise: setOff.amountPaise - setOff.recoveredPaise - setOff.writtenOffPaise,
        })),
        release.availablePaise,
      );
      let taken = 0n;
      for (const take of takes) {
        const owed = open.find((o) => o.setOff.id === take.id)!.setOff;
        const entry = await postEntry(
          tx,
          {
            idempotencyKey: `set-off-recovery:${owed.id}:${release.releaseId}`,
            kind: 'set_off_recovered',
            source: { type: 'set_off', id: owed.id },
            description: 'Refund after payout recovered from the payout',
            lines: [
              line('vendor_payable', take.amountPaise, 'set_off', release.payeeRef),
              line('payee_set_off_receivable', -take.amountPaise, 'set_off', release.payeeRef),
            ],
            createdBy: release.actor.ref,
            requestId: release.actor.requestId,
          },
          clock,
        );
        await tx.insert(setOffRecoveries).values({
          id: newId('sor'),
          setOffId: owed.id,
          releaseId: release.releaseId,
          holdId: release.holdId,
          payeeRef: release.payeeRef,
          amountPaise: take.amountPaise,
          entryId: entry.id,
          createdAt: clock.now(),
        });
        const recovered = owed.recoveredPaise + take.amountPaise;
        await patch(tx, owed, {
          recoveredPaise: recovered,
          status: recovered === owed.amountPaise ? 'recovered' : 'open',
          // A write-off waiting for its second person is moot once the debt is paid.
          ...(recovered === owed.amountPaise
            ? { writeOffRequestedBy: null, writeOffRequestedAt: null, writeOffNote: null }
            : {}),
        });
        await audit(
          tx,
          release.actor,
          'set_off.recovered',
          target(owed.id),
          { holdId: release.holdId, amountPaise: take.amountPaise.toString() },
          clock,
        );
        taken += take.amountPaise;
      }
      return taken;
    },

    /**
     * The buyer's refund failed (its F6 reversed): nothing reached the buyer, so the payee owes
     * nothing. Recovery waits for the refund to complete, so nothing was recovered yet.
     */
    async cancelForRefund(tx: Tx, refundId: string, actor: Actor): Promise<void> {
      const [row] = await tx
        .select()
        .from(setOffs)
        .where(eq(setOffs.refundId, refundId))
        .for('update');
      if (!row || row.status !== 'open' || row.recoveredPaise > 0n) return;
      await postEntry(
        tx,
        {
          idempotencyKey: `set-off-cancelled:${row.id}`,
          kind: 'set_off_cancelled',
          source: { type: 'set_off', id: row.id },
          description: "The buyer's refund failed: nothing is owed back",
          lines: [
            line('promotion_expense', row.amountPaise, 'reverse:set_off'),
            line('payee_set_off_receivable', -row.amountPaise, 'reverse:set_off', row.payeeRef),
          ],
          createdBy: actor.ref,
        },
        clock,
      );
      await patch(tx, row, { status: 'cancelled', cancelledAt: clock.now() });
      await audit(tx, actor, 'set_off.cancelled', target(row.id), { refundId }, clock);
    },

    async get(id: string): Promise<{ setOff: SetOff; recoveries: SetOffRecovery[] }> {
      const [row] = await db.select().from(setOffs).where(eq(setOffs.id, id));
      if (!row) throw notFound();
      return { setOff: row, recoveries: await service.recoveriesOf([row.id]) };
    },

    /** Finance's list and a payee's own: newest first, at most 200. */
    list(filter: {
      payeeRef?: string | undefined;
      status?: SetOffStatus | undefined;
      holdId?: string | undefined;
    }): Promise<SetOff[]> {
      return db
        .select()
        .from(setOffs)
        .where(
          and(
            filter.payeeRef ? eq(setOffs.payeeRef, filter.payeeRef) : undefined,
            filter.status ? eq(setOffs.status, filter.status) : undefined,
            filter.holdId ? eq(setOffs.holdId, filter.holdId) : undefined,
          ),
        )
        .orderBy(desc(setOffs.createdAt), desc(setOffs.id))
        .limit(200);
    },

    async recoveriesOf(ids: readonly string[]): Promise<SetOffRecovery[]> {
      if (ids.length === 0) return [];
      return db
        .select()
        .from(setOffRecoveries)
        .where(inArray(setOffRecoveries.setOffId, [...ids]))
        .orderBy(asc(setOffRecoveries.createdAt));
    },

    /** A payee's recoveries in a window: its statement's set-off lines. */
    recoveriesFor(payeeRef: string, from: Date, until: Date) {
      return db
        .select({ recovery: setOffRecoveries, reason: setOffs.reason, refundId: setOffs.refundId })
        .from(setOffRecoveries)
        .innerJoin(setOffs, eq(setOffs.id, setOffRecoveries.setOffId))
        .where(
          and(
            eq(setOffRecoveries.payeeRef, payeeRef),
            gte(setOffRecoveries.createdAt, from),
            lt(setOffRecoveries.createdAt, until),
          ),
        )
        .orderBy(asc(setOffRecoveries.createdAt));
    },

    /** Finance asks to write off what is left; a second Finance person approves. */
    async requestWriteOff(id: string, note: string, actor: Actor): Promise<SetOff> {
      return db.transaction(async (tx) => {
        const row = await lock(tx, id);
        assertOpen(row);
        await assertRefundDone(tx, row);
        if (row.writeOffRequestedBy === actor.ref) return row;
        if (row.writeOffRequestedBy) {
          throw new AppError(
            'WRITE_OFF_REQUESTED',
            409,
            'A write-off of this set-off is already waiting for a second Finance person.',
          );
        }
        const asked = await patch(tx, row, {
          writeOffRequestedBy: actor.ref,
          writeOffRequestedAt: clock.now(),
          writeOffNote: note,
        });
        await audit(tx, actor, 'set_off.write_off_requested', target(id), { note }, clock);
        return asked;
      });
    },

    /** The second person: what is left is written off (F11), Dr write_offs. */
    async approveWriteOff(id: string, actor: Actor): Promise<SetOff> {
      return db.transaction(async (tx) => {
        const row = await lock(tx, id);
        assertOpen(row);
        await assertRefundDone(tx, row);
        const requestedBy = row.writeOffRequestedBy;
        if (!requestedBy) throw writeOffNotRequested();
        if (requestedBy === actor.ref) {
          throw new AppError(
            'MAKER_CHECKER',
            409,
            'Someone other than the requester must approve.',
          );
        }
        const left = row.amountPaise - row.recoveredPaise - row.writtenOffPaise;
        const entry = await postEntry(
          tx,
          {
            idempotencyKey: `set-off-write-off:${row.id}`,
            kind: 'set_off_written_off',
            source: { type: 'set_off', id: row.id },
            description: 'Refund after payout written off (two Finance people)',
            lines: [
              line('write_offs', left, 'set_off'),
              line('payee_set_off_receivable', -left, 'set_off', row.payeeRef),
            ],
            createdBy: actor.ref,
            requestId: actor.requestId,
          },
          clock,
        );
        const done = await patch(tx, row, {
          status: 'written_off',
          writtenOffPaise: left,
          writtenOffBy: actor.ref,
          writtenOffAt: clock.now(),
          writeOffEntryId: entry.id,
        });
        await audit(
          tx,
          actor,
          'set_off.written_off',
          target(id),
          { requestedBy, amountPaise: left.toString(), note: row.writeOffNote },
          clock,
        );
        return done;
      });
    },

    /** Declines a write-off request (anyone in Finance, the asker included). */
    async rejectWriteOff(id: string, note: string, actor: Actor): Promise<SetOff> {
      return db.transaction(async (tx) => {
        const row = await lock(tx, id);
        assertOpen(row);
        const requestedBy = row.writeOffRequestedBy;
        if (!requestedBy) throw writeOffNotRequested();
        const declined = await patch(tx, row, {
          writeOffRequestedBy: null,
          writeOffRequestedAt: null,
          writeOffNote: null,
        });
        await audit(
          tx,
          actor,
          'set_off.write_off_rejected',
          target(id),
          { requestedBy, note },
          clock,
        );
        return declined;
      });
    },

    /** What the payee still owes across its open set-offs. */
    async outstandingFor(payeeRef: string): Promise<bigint> {
      const [row] = await db
        .select({
          left: sql<string>`coalesce(sum(${setOffs.amountPaise} - ${setOffs.recoveredPaise} - ${setOffs.writtenOffPaise}), 0)`,
        })
        .from(setOffs)
        .where(and(eq(setOffs.payeeRef, payeeRef), eq(setOffs.status, 'open')));
      return BigInt(row?.left ?? '0');
    },
  };
  return service;
}

/**
 * Review M2: only a debt that exists is written off: the buyer's refund reached them. One still on
 * its way may fail, which cancels the set-off instead.
 */
async function assertRefundDone(tx: Tx, row: SetOff): Promise<void> {
  const [refund] = await tx
    .select({ status: refunds.status })
    .from(refunds)
    .where(eq(refunds.id, row.refundId));
  if (refund?.status !== 'completed') {
    throw new AppError(
      'SET_OFF_REFUND_PENDING',
      409,
      "The buyer's refund has not reached them yet; write it off once it has.",
    );
  }
}

function assertOpen(row: SetOff): void {
  if (row.status !== 'open') {
    throw new AppError('SET_OFF_CLOSED', 409, `This set-off is ${row.status.replace('_', ' ')}.`);
  }
}

const writeOffNotRequested = () =>
  new AppError('WRITE_OFF_NOT_REQUESTED', 409, 'No write-off of this set-off is waiting.');

export type SetOffService = ReturnType<typeof createSetOffs>;
