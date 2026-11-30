// A call-off's moves with its checkout and its orders (docs/design/rate-agreements.md A6, A7),
// used in the paying, lapsing and cancelling transactions: paid, it is placed; lapsed unpaid, it
// is a draft again and uses nothing of the agreement; an order of it cancelled gives its lines'
// quantities back to the agreement, once. Apart from the service so checkouts and seller orders
// need not depend on it.
import type { Clock } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { istDate } from '@platform/kernel';
import { and, eq, inArray } from 'drizzle-orm';
import {
  agreementStanding,
  CALL_OFF,
  releaseClosed,
  releaseOrder,
  type CallOffStatus,
} from './rate-agreement-rules';
import type { MaterialsOrder } from './schema';
import type { Checkout } from './schema-marketplace';
import {
  commerceCallOffs,
  commerceRateAgreements,
  commerceRateAgreementVersions,
  type CallOff,
} from './schema-rate-agreements';
import type { Actor, OrderStore } from './store';

const c = commerceCallOffs;
export const callOffTarget = (id: string) => ({ type: 'call_off', id });

export function callOffCheckoutHooks(deps: { clock: Clock; store: Pick<OrderStore, 'audit'> }) {
  const { clock, store } = deps;

  async function lockCallOff(tx: Tx, id: string): Promise<CallOff | undefined> {
    const [row] = await tx.select().from(c).where(eq(c.id, id)).for('update');
    return row;
  }

  async function moveCallOff(
    tx: Tx,
    current: CallOff,
    to: CallOffStatus,
    actor: Actor | null,
    set: Partial<CallOff> = {},
    after: Record<string, unknown> = {},
  ): Promise<CallOff> {
    CALL_OFF.assert(current.status, to);
    const [row] = await tx
      .update(c)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(c.id, current.id))
      .returning();
    await store.audit(tx, actor, `commerce.call_off.${to}`, callOffTarget(current.id), {
      from: current.status,
      agreementId: current.agreementId,
      ...after,
    });
    return row!;
  }

  /** Whether the agreement is in force today at the version that priced the call-off. */
  async function stillInForce(tx: Tx, callOff: CallOff): Promise<boolean> {
    const [agreement] = await tx
      .select()
      .from(commerceRateAgreements)
      .where(eq(commerceRateAgreements.id, callOff.agreementId));
    if (!agreement || agreement.versionInForce !== callOff.agreementVersion) return false;
    const [version] = await tx
      .select({ terms: commerceRateAgreementVersions.terms })
      .from(commerceRateAgreementVersions)
      .where(
        and(
          eq(commerceRateAgreementVersions.agreementId, callOff.agreementId),
          eq(commerceRateAgreementVersions.version, callOff.agreementVersion),
        ),
      );
    const standing = agreementStanding(
      agreement.status,
      version?.terms ?? null,
      istDate(clock.now()),
    );
    return standing === 'active';
  }

  return {
    lockCallOff,
    moveCallOff,

    /** A6: the call-off's checkout is paid: it is placed. */
    async onPaid(tx: Tx, checkout: Checkout): Promise<void> {
      if (!checkout.callOffId) return;
      const row = await lockCallOff(tx, checkout.callOffId);
      if (row?.status !== 'placing' || row.checkoutId !== checkout.id) return;
      await moveCallOff(tx, row, 'placed', null, {}, { checkoutId: checkout.id });
    },

    /**
     * A7: its checkout lapsed unpaid: a draft again, using nothing of the agreement; cancelled
     * instead when its agreement, at the version that priced it, is no longer in force (batch 10
     * review L1): a draft nobody could place.
     */
    async onLapsed(tx: Tx, checkout: Checkout): Promise<void> {
      if (!checkout.callOffId) return;
      const row = await lockCallOff(tx, checkout.callOffId);
      if (row?.status !== 'placing' || row.checkoutId !== checkout.id) return;
      const draft = await moveCallOff(
        tx,
        row,
        'draft',
        null,
        { checkoutId: null, lines: row.lines.map((l) => ({ ...l, orderId: null })) },
        { checkoutId: checkout.id },
      );
      if (!(await stillInForce(tx, row))) {
        await moveCallOff(tx, draft, 'cancelled', null, {}, { reason: 'agreement_not_in_force' });
      }
    },

    /**
     * Batch 10 review M1: an order of a call-off whose seller closed the rest (goods-receiving.md
     * R2): exactly the closed units go back to the agreement, once.
     */
    async restClosed(
      tx: Tx,
      order: MaterialsOrder,
      closed: readonly { lineNo: number; quantity: number }[],
    ): Promise<void> {
      if (!order.checkoutId) return;
      const [row] = await tx
        .select()
        .from(c)
        .where(and(eq(c.checkoutId, order.checkoutId), inArray(c.status, ['placing', 'placed'])))
        .for('update');
      if (!row) return;
      const variantOf = new Map(order.lines.map((l) => [l.lineNo, l.variantId]));
      const units = closed.flatMap((l) => {
        const variantId = variantOf.get(l.lineNo);
        return variantId ? [{ variantId, quantity: l.quantity }] : [];
      });
      const { lines, released } = releaseClosed(row.lines, order.id, units);
      if (released === 0) return;
      await tx
        .update(c)
        .set({ lines, version: row.version + 1, updatedAt: clock.now() })
        .where(eq(c.id, row.id));
      await store.audit(tx, null, 'commerce.call_off.rest_released', callOffTarget(row.id), {
        agreementId: row.agreementId,
        orderId: order.id,
        units: released,
      });
    },

    /**
     * A7: an order of a call-off was cancelled (by the buyer, the supplier, Ops or the system):
     * the lines it carried give their quantities back to the agreement. A repeat gives nothing.
     */
    async orderCancelled(tx: Tx, order: MaterialsOrder): Promise<void> {
      if (!order.checkoutId) return;
      const [row] = await tx
        .select()
        .from(c)
        .where(and(eq(c.checkoutId, order.checkoutId), inArray(c.status, ['placing', 'placed'])))
        .for('update');
      if (!row) return;
      const { lines, released } = releaseOrder(row.lines, order.id);
      if (released === 0) return;
      await tx
        .update(c)
        .set({ lines, version: row.version + 1, updatedAt: clock.now() })
        .where(eq(c.id, row.id));
      await store.audit(tx, null, 'commerce.call_off.released', callOffTarget(row.id), {
        agreementId: row.agreementId,
        orderId: order.id,
        lines: released,
      });
    },
  };
}

export type CallOffCheckoutHooks = ReturnType<typeof callOffCheckoutHooks>;
