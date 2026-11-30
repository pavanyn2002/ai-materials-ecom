// A checkout's labels (docs/design/trade-extras.md E1): the client and project it was bought for,
// in the buyer's own words, set at checkout or changed later by the buyer. They never touch money,
// invoices or the frozen buyer (T3); audit rows say only whether each is set, never the text.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { label, type CheckoutLabels } from './checkouts';
import { commerceCheckouts, type Checkout } from './schema-marketplace';
import type { Actor, OrderStore } from './store';

export function createCheckoutLabels(deps: { db: Db; clock: Clock; store: OrderStore }) {
  const { db, clock, store } = deps;
  return {
    /** E1: the buyer's own checkout's labels; null clears one. Another's looks absent. */
    async set(
      customerId: string,
      id: string,
      input: CheckoutLabels,
      actor: Actor,
    ): Promise<Checkout> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(commerceCheckouts)
          .where(eq(commerceCheckouts.id, id))
          .for('update');
        if (!row || row.customerId !== customerId) {
          throw new AppError('NOT_FOUND', 404, 'No such order.');
        }
        const clientLabel = label(input.clientLabel);
        const projectLabel = label(input.projectLabel);
        const [updated] = await tx
          .update(commerceCheckouts)
          .set({ clientLabel, projectLabel, version: row.version + 1, updatedAt: clock.now() })
          .where(eq(commerceCheckouts.id, id))
          .returning();
        await store.audit(
          tx,
          actor,
          'commerce.checkout.labels_changed',
          { type: 'checkout', id },
          { client: clientLabel !== null, project: projectLabel !== null },
        );
        return updated!;
      });
    },
  };
}

export type CheckoutLabelsService = ReturnType<typeof createCheckoutLabels>;
