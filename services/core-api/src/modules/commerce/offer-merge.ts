// Offers in a catalogue merge (docs/design/buyer-extras.md DL13; FG-13): when a duplicate's
// variant is a twin of the kept product's, its offers move to the twin in the merge's transaction,
// except one that would collide with the seller's own offer of the twin at the same place (the
// unique offer per seller, variant and location or city) or that holds reserved stock (a payment
// may be in flight on it). Those stay with the discontinued variant, off sale, and are counted.
import type { Tx } from '@platform/outbox';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { commercePriceItems } from './schema';

export async function moveOffersForMerge(
  tx: Tx,
  pairs: readonly { from: string; to: string }[],
  now: Date,
): Promise<{ moved: number; left: number }> {
  let moved = 0;
  let left = 0;
  for (const pair of pairs) {
    const offers = await tx
      .select()
      .from(commercePriceItems)
      .where(eq(commercePriceItems.variantId, pair.from))
      .for('update');
    for (const offer of offers) {
      const place =
        offer.locationId === null
          ? and(
              isNull(commercePriceItems.locationId),
              sql`lower(${commercePriceItems.city}) = lower(${offer.city})`,
            )
          : eq(commercePriceItems.locationId, offer.locationId);
      const [clash] = await tx
        .select({ id: commercePriceItems.id })
        .from(commercePriceItems)
        .where(
          and(
            eq(commercePriceItems.sellerOrgId, offer.sellerOrgId),
            eq(commercePriceItems.variantId, pair.to),
            place,
          ),
        );
      if (clash || offer.stockReserved > 0) {
        left += 1;
        continue;
      }
      await tx
        .update(commercePriceItems)
        .set({ variantId: pair.to, updatedAt: now })
        .where(eq(commercePriceItems.id, offer.id));
      moved += 1;
    }
  }
  return { moved, left };
}
