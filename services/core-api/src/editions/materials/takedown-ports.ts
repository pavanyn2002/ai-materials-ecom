// Materials' side of takedown orders (intermediary-takedowns.md §5; src/takedowns-wiring.ts puts
// the sides together): a seller's offer, taken down by Ops (M2).
import { AppError } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { commercePriceItems } from '../../modules/commerce';
import { REMOVAL_NOTE, type RemovalResult } from '../../modules/takedowns';
import type { Wiring } from '../../module-bag';
import type { MaterialsReaders } from '../readers';

const NOTHING: RemovalResult = { outcome: 'not_found', evidence: null };

export function materialsTakedowns({ deps, m }: Wiring): MaterialsReaders['takedowns'] {
  const db = deps.db;
  return {
    async removeListing(ref, actor) {
      const [offer] = await db
        .select()
        .from(commercePriceItems)
        .where(eq(commercePriceItems.id, ref));
      if (!offer || offer.blockedAt !== null) return NOTHING;
      try {
        // M2: Ops' take-down of the offer; the seller sees the reason.
        await m.commerce.offers.block(offer.id, REMOVAL_NOTE, actor);
      } catch (error) {
        // Taken down by someone else meanwhile.
        if (error instanceof AppError && error.status === 409) return NOTHING;
        throw error;
      }
      return {
        outcome: 'removed',
        evidence: {
          sellerOrgId: offer.sellerOrgId,
          variantId: offer.variantId,
          pricePaise: String(offer.pricePaise),
          status: offer.status,
        },
      };
    },
  };
}
