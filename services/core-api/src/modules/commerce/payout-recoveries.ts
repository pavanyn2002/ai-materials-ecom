// What a supplier owes back (docs/design/payment-visibility.md Y8; plan TD-12): a return's
// refund Payments refused because the order's hold was already paid out to the supplier. Recorded
// once per return, in the transaction that marks it paid out (or by the check, for one marked
// before); shown to the supplier; decided by Ops once: recovered (with a reference) or waived.
// FG-12 (money-edges.md M2) answers Q-R1 by default: the buyer is refunded from the platform's
// money and the supplier's debt is set off against its next payouts at Payments (a set-off, by
// key per attempt); Ops' manual decision stays for a supplier switched off or a set-off refused.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';
import { paymentsKey } from '../payments-client';
import type { SettingsReader } from '../settings';
import type { CheckoutPayments } from './ports';
import { SET_OFF_AFTER_PAYOUT } from './receiving-settings';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commercePayoutRecoveries, type PayoutRecovery } from './schema-payments';
import type { Actor, OrderStore } from './store';

const SET_OFF_BATCH = 25;
/** A set-off Payments refused or could not take is tried again after this long. */
const SET_OFF_RETRY_MS = 15 * 60_000;

const r = commercePayoutRecoveries;

export const RECOVERY_DECISIONS = ['recovered', 'waived'] as const;
export type RecoveryDecision = (typeof RECOVERY_DECISIONS)[number];

const target = (id: string) => ({ type: 'payout_recovery', id });

export function createPayoutRecoveries(deps: {
  db: Db;
  clock: Clock;
  store: OrderStore;
  settings?: SettingsReader | undefined;
  /** Payments' set-offs (M2); absent where Payments is not wired: Ops decide by hand. */
  checkout?: Pick<CheckoutPayments, 'openSetOff'> | undefined;
  /** The return is now being refunded by the set-off's platform refund (returns.ts). */
  onSetOff?: ((tx: Tx, returnId: string, refundId: string) => Promise<boolean>) | undefined;
}) {
  const { db, clock, store } = deps;

  /** M2: one recovery's set-off asked at Payments under its attempt's key; true once opened. */
  async function openSetOff(row: PayoutRecovery): Promise<boolean> {
    if (!deps.checkout?.openSetOff) return false;
    const [order] = await db
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.id, row.orderId));
    if (!order) return false;
    const now = clock.now();
    if (deps.settings && !deps.settings.at(SET_OFF_AFTER_PAYOUT, now, `party:${row.sellerOrgId}`)) {
      return false;
    }
    let opened: { setOffId: string; refundId: string };
    try {
      opened = await deps.checkout.openSetOff(
        {
          holdId: order.holdId,
          payeeRef: row.sellerOrgId,
          amountPaise: row.amountPaise,
          reason: `Return ${row.returnId} refunded after the supplier was paid`,
          sourceRef: row.id,
        },
        paymentsKey(row.id, 'set-off', String(row.setOffAttempt)),
      );
    } catch (error) {
      const code = error instanceof AppError ? error.code : 'UNEXPECTED';
      // Review M1: the buyer's refund failed before the set-off was recorded: the next attempt
      // asks a new refund under a new key, never the failed one again.
      const next = code === 'REFUND_FAILED' ? row.setOffAttempt + 1 : row.setOffAttempt;
      await db
        .update(r)
        .set({
          setOffError: code.slice(0, 100),
          setOffAttempt: next,
          setOffTriedAt: now,
          updatedAt: now,
        })
        .where(and(eq(r.id, row.id), isNull(r.setOffId)));
      return false;
    }
    return db.transaction(async (tx) => {
      const [locked] = await tx.select().from(r).where(eq(r.id, row.id)).for('update');
      if (!locked || locked.setOffId) return false;
      await tx
        .update(r)
        .set({
          setOffId: opened.setOffId,
          setOffRefundId: opened.refundId,
          setOffError: null,
          setOffTriedAt: now,
          version: locked.version + 1,
          updatedAt: now,
        })
        .where(eq(r.id, row.id));
      await store.audit(tx, null, 'commerce.payout_recovery.set_off', target(row.id), {
        orderId: row.orderId,
        returnId: row.returnId,
        setOffId: opened.setOffId,
        refundId: opened.refundId,
        amountPaise: String(row.amountPaise),
      });
      await deps.onSetOff?.(tx, row.returnId, opened.refundId);
      return true;
    });
  }

  return {
    /** Y8: once per return (its unique index): a second call, or a second server, adds nothing. */
    async open(
      tx: Tx,
      order: Pick<MaterialsOrder, 'id' | 'sellerOrgId'>,
      ret: { id: string; refundPaise: bigint },
    ): Promise<boolean> {
      if (ret.refundPaise <= 0n) return false;
      const now = clock.now();
      const [row] = await tx
        .insert(r)
        .values({
          id: newId('prc'),
          orderId: order.id,
          sellerOrgId: order.sellerOrgId,
          returnId: ret.id,
          amountPaise: ret.refundPaise,
          status: 'open',
          openedAt: now,
          version: 1,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) return false;
      await store.audit(tx, null, 'commerce.payout_recovery.opened', target(row.id), {
        orderId: order.id,
        returnId: ret.id,
        amountPaise: String(ret.refundPaise),
      });
      return true;
    },

    /** An order's recoveries, oldest first. */
    ofOrder: (orderId: string, exec: Db | Tx = db): Promise<PayoutRecovery[]> =>
      exec.select().from(r).where(eq(r.orderId, orderId)).orderBy(asc(r.openedAt), asc(r.id)),

    /** Y8: Ops decide an open recovery once; a reference is needed to call it recovered. */
    async decide(
      orderId: string,
      id: string,
      input: { decision: RecoveryDecision; reference?: string | null | undefined; note: string },
      actor: Actor,
    ): Promise<PayoutRecovery> {
      const reference = input.reference?.trim() || null;
      if (input.decision === 'recovered' && !reference) {
        throw new AppError('REFERENCE_REQUIRED', 422, 'Say how it was recovered: its reference.');
      }
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(r).where(eq(r.id, id)).for('update');
        if (!row || row.orderId !== orderId) {
          throw new AppError('NOT_FOUND', 404, 'No such recovery.');
        }
        if (row.status !== 'open') {
          throw new AppError('RECOVERY_DECIDED', 409, 'This recovery was already decided.');
        }
        // M2: Payments recovers it from the supplier's payouts; Finance writes it off there.
        if (row.setOffId) {
          throw new AppError(
            'SET_OFF_OPEN',
            409,
            "This is set off against the supplier's payouts; Finance writes it off if needed.",
          );
        }
        const now = clock.now();
        const [next] = await tx
          .update(r)
          .set({
            status: input.decision,
            reference,
            note: input.note.trim(),
            decidedBy: actor.id,
            decidedAt: now,
            version: row.version + 1,
            updatedAt: now,
          })
          .where(eq(r.id, id))
          .returning();
        await store.audit(tx, actor, `commerce.payout_recovery.${input.decision}`, target(id), {
          orderId,
          returnId: row.returnId,
          amountPaise: String(row.amountPaise),
        });
        return next!;
      });
    },

    /**
     * M2: the buyer's refund behind a set-off failed (Payments cancelled the set-off): the next
     * attempt asks a new one under a new key.
     */
    async refundFailed(tx: Tx, refundId: string): Promise<void> {
      const [row] = await tx.select().from(r).where(eq(r.setOffRefundId, refundId)).for('update');
      if (!row) return;
      await tx
        .update(r)
        .set({
          setOffId: null,
          setOffRefundId: null,
          setOffAttempt: row.setOffAttempt + 1,
          setOffError: 'REFUND_FAILED',
          version: row.version + 1,
          updatedAt: clock.now(),
        })
        .where(eq(r.id, row.id));
      await store.audit(tx, null, 'commerce.payout_recovery.set_off_failed', target(row.id), {
        refundId,
      });
    },

    openSetOff,

    /** M2: open recoveries without a set-off, never tried or tried long enough ago, asked now. */
    async sweep(): Promise<number> {
      if (!deps.checkout?.openSetOff) return 0;
      const due = new Date(clock.now().getTime() - SET_OFF_RETRY_MS);
      const rows = await db
        .select()
        .from(r)
        .where(
          and(
            eq(r.status, 'open'),
            isNull(r.setOffId),
            or(isNull(r.setOffTriedAt), lte(r.setOffTriedAt, due)),
          ),
        )
        .orderBy(asc(r.openedAt))
        .limit(SET_OFF_BATCH);
      let opened = 0;
      for (const row of rows) if (await openSetOff(row)) opened += 1;
      return opened;
    },
  };
}

export type PayoutRecoveries = ReturnType<typeof createPayoutRecoveries>;
