// The RFQ's moves with its checkout (docs/design/rfqs.md R6), used by checkouts in the paying or
// lapsing transaction: paid, the RFQ is ordered and its bids won or lost; lapsed, it is open
// again. Apart from the RFQ service so checkouts need not depend on it.
import type { Clock } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { RFQ, RFQ_BID, type RfqBidStatus, type RfqStatus } from './rfq-rules';
import type { Checkout } from './schema-marketplace';
import { commerceRfqBids, commerceRfqs, type Rfq, type RfqBid } from './schema-rfqs';
import type { Actor, OrderStore } from './store';

/**
 * The RFQ's moves with its checkout, used by checkouts in the paying or lapsing transaction
 * (R6); apart from the service so checkouts need not depend on it.
 */
export function rfqCheckoutHooks(deps: { clock: Clock; store: OrderStore }) {
  const { clock, store } = deps;

  async function lockRfq(tx: Tx, id: string): Promise<Rfq | undefined> {
    const [row] = await tx.select().from(commerceRfqs).where(eq(commerceRfqs.id, id)).for('update');
    return row;
  }

  async function moveRfq(
    tx: Tx,
    rfq: Rfq,
    to: RfqStatus,
    actor: Actor | null,
    set: Partial<Rfq> = {},
  ): Promise<Rfq> {
    RFQ.assert(rfq.status, to);
    const [row] = await tx
      .update(commerceRfqs)
      .set({ ...set, status: to, version: rfq.version + 1, updatedAt: clock.now() })
      .where(eq(commerceRfqs.id, rfq.id))
      .returning();
    await store.audit(
      tx,
      actor,
      `commerce.rfq.${to}`,
      { type: 'rfq', id: rfq.id },
      {
        from: rfq.status,
      },
    );
    return row!;
  }

  /** Each bid of the RFQ to the state `to` gives it, where its machine allows. */
  async function moveBids(
    tx: Tx,
    rfqId: string,
    to: (bid: RfqBid) => RfqBidStatus | null,
  ): Promise<void> {
    const bids = await tx
      .select()
      .from(commerceRfqBids)
      .where(eq(commerceRfqBids.rfqId, rfqId))
      .for('update');
    for (const bid of bids) {
      const next = to(bid);
      if (!next || next === bid.status || !RFQ_BID.can(bid.status, next)) continue;
      await tx
        .update(commerceRfqBids)
        .set({ status: next, version: bid.version + 1, updatedAt: clock.now() })
        .where(eq(commerceRfqBids.id, bid.id));
      await store.audit(
        tx,
        null,
        `commerce.rfq_bid.${next}`,
        { type: 'rfq_bid', id: bid.id },
        {
          from: bid.status,
        },
      );
    }
  }

  return {
    lockRfq,
    moveRfq,
    moveBids,

    /** The RFQ's checkout is paid: it is ordered; the chosen bids won, the others lost. */
    async onPaid(tx: Tx, checkout: Checkout): Promise<void> {
      if (!checkout.rfqId) return;
      const rfq = await lockRfq(tx, checkout.rfqId);
      if (rfq?.status !== 'ordering' || rfq.checkoutId !== checkout.id) return;
      await moveRfq(tx, rfq, 'ordered', null);
      const won = new Set((rfq.choices ?? []).map((c) => c.bidId));
      await moveBids(tx, rfq.id, (bid) =>
        bid.status !== 'submitted' ? null : won.has(bid.id) ? 'accepted' : 'lost',
      );
    },

    /** The RFQ's checkout lapsed unpaid: the RFQ takes bids and orders again. */
    async onLapsed(tx: Tx, checkout: Checkout): Promise<void> {
      if (!checkout.rfqId) return;
      const rfq = await lockRfq(tx, checkout.rfqId);
      if (rfq?.status !== 'ordering' || rfq.checkoutId !== checkout.id) return;
      await moveRfq(tx, rfq, 'open', null, { checkoutId: null, choices: null });
    },
  };
}

export type RfqCheckoutHooks = ReturnType<typeof rfqCheckoutHooks>;
