// Hold reads and disputes (payments-ledger.md §4.1, §6). The customer summary is the read-only
// "wallet" view (D12): open holds and refunds on their way, never a spendable balance.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, isNull, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import { holdDisputes, holds, refunds, type HoldStatus, type RefundStatus } from '../db/schema';
import { audit, lockHold, updateHold, type Actor, type Hold } from './shared';

const OPEN_HOLDS: HoldStatus[] = ['requested', 'held', 'releasing', 'refunding'];
/** Open holds whose money arrived: what the customer has held now. */
const HELD_HOLDS: HoldStatus[] = ['held', 'releasing', 'refunding'];
/** Refunds asked for and not yet completed: money on its way back. */
const PENDING_REFUNDS: RefundStatus[] = ['awaiting_approval', 'requested', 'instructed'];
/** Holds no money reached: an intent not paid yet, or given up. Never on a statement. */
const UNPAID_HOLDS: HoldStatus[] = ['requested', 'void'];
/** Refunds that moved no money: refused by Finance, or failed at the aggregator. */
const UNMADE_REFUNDS: RefundStatus[] = ['rejected', 'failed'];
const LIST_LIMIT = 200;
/**
 * supplier-credit.md D1, SC1: a supplier-credit hold holds no money, so it is never part of what
 * a customer has held or been refunded; its orders are read from Commerce.
 */
const OWN_MONEY = ne(holds.custody, 'supplier_credit');
const REFUND_OF_OWN_MONEY = sql`not exists (select 1 from ${holds} h where h.id = ${refunds.holdId} and h.custody = 'supplier_credit')`;
/** Finance clears any party's dispute; everyone else only the ones they opened (R1-52). */
export const CLEAR_ANY_DISPUTE = 'finance:hold:clear_dispute';

export type HoldDispute = typeof holdDisputes.$inferSelect;

export interface HoldFilter {
  customerRef?: string | undefined;
  purposeRef?: string | undefined;
  status?: HoldStatus | undefined;
  /** Finance's queue of disputed holds (ops-finance.md §3). */
  disputed?: boolean | undefined;
}

/** A hold's open disputes, newest first: while there is one, nothing releases the hold. */
export function openDisputes(exec: Db | Tx, holdId: string): Promise<HoldDispute[]> {
  return exec
    .select()
    .from(holdDisputes)
    .where(and(eq(holdDisputes.holdId, holdId), isNull(holdDisputes.clearedAt)))
    .orderBy(desc(holdDisputes.openedAt), desc(holdDisputes.id));
}

/** Rewrites the hold's dispute summary from its open rows, under the hold's lock. */
export async function summarise(tx: Tx, hold: Hold, clock: Clock): Promise<Hold> {
  const [newest] = await openDisputes(tx, hold.id);
  return updateHold(
    tx,
    hold,
    { disputed: newest !== undefined, disputeRef: newest?.disputeRef ?? null },
    clock,
  );
}

const mayClearAny = (actor: Actor) =>
  actor.type === 'staff' && actor.permissions.includes(CLEAR_ANY_DISPUTE);

export function createHoldService({ db, clock }: { db: Db; clock: Clock }) {
  /** The "wallet" view (D12): open holds, refunds on their way, and what they come to. */
  async function customerSummary(customerRef: string) {
    const open = await db
      .select()
      .from(holds)
      .where(and(eq(holds.customerRef, customerRef), inArray(holds.status, OPEN_HOLDS), OWN_MONEY))
      .orderBy(desc(holds.createdAt))
      .limit(LIST_LIMIT);
    const pending = await db
      .select()
      .from(refunds)
      .where(and(eq(refunds.customerRef, customerRef), inArray(refunds.status, PENDING_REFUNDS)))
      .orderBy(desc(refunds.createdAt))
      .limit(LIST_LIMIT);
    // The customer's own money held: {Brand}'s promotion contributions are not theirs.
    const heldPaise = open
      .filter((h) => h.status !== 'requested')
      .reduce(
        (sum, h) =>
          sum +
          h.amountPaise -
          h.refundedPaise -
          (h.contributionPaise - h.contributionReturnedPaise),
        0n,
      );
    const refundingPaise = pending.reduce((sum, r) => sum + r.amountPaise, 0n);
    return { holds: open, refunds: pending, heldPaise, refundingPaise };
  }

  /**
   * The summary's two totals over every row, not a page of them: the customer's own money held
   * (less {Brand}'s promotion contributions), and refunds on their way.
   */
  async function customerTotals(customerRef: string) {
    const ownHeld = sql`${holds.amountPaise} - ${holds.refundedPaise} - (${holds.contributionPaise} - ${holds.contributionReturnedPaise})`;
    const [[held], [refunding]] = await Promise.all([
      db
        .select({ paise: sql<string>`coalesce(sum(${ownHeld}), 0)::text` })
        .from(holds)
        .where(
          and(eq(holds.customerRef, customerRef), inArray(holds.status, HELD_HOLDS), OWN_MONEY),
        ),
      db
        .select({ paise: sql<string>`coalesce(sum(${refunds.amountPaise}), 0)::text` })
        .from(refunds)
        .where(and(eq(refunds.customerRef, customerRef), inArray(refunds.status, PENDING_REFUNDS))),
    ]);
    return {
      heldPaise: BigInt(held?.paise ?? '0'),
      refundingPaise: BigInt(refunding?.paise ?? '0'),
    };
  }

  return {
    async get(id: string): Promise<Hold> {
      const [hold] = await db.select().from(holds).where(eq(holds.id, id));
      if (!hold) throw new AppError('NOT_FOUND', 404, 'Hold not found.');
      return hold;
    },

    disputes: (holdId: string) => openDisputes(db, holdId),

    list(filter: HoldFilter): Promise<Hold[]> {
      const where: SQL[] = [];
      if (filter.customerRef) where.push(eq(holds.customerRef, filter.customerRef));
      if (filter.purposeRef) where.push(eq(holds.purposeRef, filter.purposeRef));
      if (filter.status) where.push(eq(holds.status, filter.status));
      if (filter.disputed !== undefined) where.push(eq(holds.disputed, filter.disputed));
      return db
        .select()
        .from(holds)
        .where(and(...where))
        .orderBy(desc(holds.createdAt))
        .limit(LIST_LIMIT);
    },

    customerSummary,

    /**
     * The customer's statement (TF-UI-11), for core-api: every hold money reached, whatever became
     * of it since, and every refund made or on its way, newest first, at most LIST_LIMIT of each
     * (`truncated` when either was cut), with the summary's totals over every row. Unpaid intents,
     * and refunds that moved nothing, are left out; the hold each refund returns is always there,
     * whatever its state or age (an excess payment's void hold), so each refund can be named.
     */
    async customerStatement(customerRef: string) {
      const [paidRows, madeRows, totals] = await Promise.all([
        db
          .select()
          .from(holds)
          .where(
            and(
              eq(holds.customerRef, customerRef),
              notInArray(holds.status, UNPAID_HOLDS),
              OWN_MONEY,
            ),
          )
          .orderBy(desc(holds.createdAt), desc(holds.id))
          .limit(LIST_LIMIT + 1),
        db
          .select()
          .from(refunds)
          .where(
            and(
              eq(refunds.customerRef, customerRef),
              notInArray(refunds.status, UNMADE_REFUNDS),
              REFUND_OF_OWN_MONEY,
            ),
          )
          .orderBy(desc(refunds.createdAt), desc(refunds.id))
          .limit(LIST_LIMIT + 1),
        customerTotals(customerRef),
      ]);
      const paid = paidRows.slice(0, LIST_LIMIT);
      const made = madeRows.slice(0, LIST_LIMIT);
      const listed = new Set(paid.map((h) => h.id));
      const missing = [...new Set(made.map((r) => r.holdId))].filter((id) => !listed.has(id));
      const refunded =
        missing.length > 0
          ? await db
              .select()
              .from(holds)
              .where(and(inArray(holds.id, missing), eq(holds.customerRef, customerRef)))
          : [];
      return {
        holds: [...paid, ...refunded],
        refunds: made,
        heldPaise: totals.heldPaise,
        refundingPaise: totals.refundingPaise,
        truncated: paidRows.length > LIST_LIMIT || madeRows.length > LIST_LIMIT,
      };
    },

    /**
     * Opens the caller's dispute `disputeRef` on a held hold; the same one again changes nothing.
     * While any dispute is open, release and auto-release are refused and refunds need Finance.
     */
    async dispute(id: string, disputeRef: string, actor: Actor): Promise<Hold> {
      return db.transaction(async (tx) => {
        const hold = await lockHold(tx, id);
        const [mine] = await tx
          .select({ id: holdDisputes.id })
          .from(holdDisputes)
          .where(
            and(
              eq(holdDisputes.holdId, id),
              eq(holdDisputes.openedBy, actor.ref),
              eq(holdDisputes.disputeRef, disputeRef),
              isNull(holdDisputes.clearedAt),
            ),
          );
        if (mine) return hold;
        if (hold.status !== 'held') {
          throw new AppError(
            'HOLD_INVALID_TRANSITION',
            409,
            `A ${hold.status} hold cannot be disputed.`,
          );
        }
        await tx
          .insert(holdDisputes)
          .values({ holdId: id, disputeRef, openedBy: actor.ref, openedAt: clock.now() });
        const updated = await summarise(tx, hold, clock);
        await audit(tx, actor, 'hold.disputed', { type: 'hold', id }, { disputeRef }, clock);
        return updated;
      });
    },

    /**
     * Clears the caller's own open dispute `disputeRef`; Finance (`finance:hold:clear_dispute`)
     * clears it whoever opened it. Nothing of the caller's to clear (a repeat, or someone else's
     * dispute) changes nothing: the hold stays disputed while any dispute is open.
     */
    async clearDispute(id: string, disputeRef: string, actor: Actor): Promise<Hold> {
      if (actor.type !== 'service' && !mayClearAny(actor)) {
        throw new AppError('FORBIDDEN', 403, 'Only Finance can clear a dispute.', {
          permission: CLEAR_ANY_DISPUTE,
        });
      }
      return db.transaction(async (tx) => {
        const hold = await lockHold(tx, id);
        const cleared = await tx
          .update(holdDisputes)
          .set({ clearedAt: clock.now(), clearedBy: actor.ref })
          .where(
            and(
              eq(holdDisputes.holdId, id),
              eq(holdDisputes.disputeRef, disputeRef),
              isNull(holdDisputes.clearedAt),
              mayClearAny(actor) ? undefined : eq(holdDisputes.openedBy, actor.ref),
            ),
          )
          .returning({ openedBy: holdDisputes.openedBy });
        if (cleared.length === 0) return hold;
        const updated = await summarise(tx, hold, clock);
        await audit(
          tx,
          actor,
          'hold.dispute_cleared',
          { type: 'hold', id },
          { disputeRef, openedBy: cleared.map((c) => c.openedBy), disputed: updated.disputed },
          clock,
        );
        return updated;
      });
    },
  };
}

export type HoldService = ReturnType<typeof createHoldService>;
