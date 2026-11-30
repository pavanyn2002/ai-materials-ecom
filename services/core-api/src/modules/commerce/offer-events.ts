// What search lists of a product changed (docs/design/storefront-gaps.md §3): offers saved, taken
// down or restored, and stock that reached zero or left it. Search reads the facts anew on
// `commerce.offer.changed.v1`, so a spare event costs a read and nothing more.
import { OfferChangedV1 } from '@platform/contracts';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import type { CommercePorts } from './ports';
import { orderStore } from './store';

/** Tells the listing checks of committed offer changes; their failure never reaches the caller (L4). */
export async function offersChecked(ports: CommercePorts, offerIds: readonly string[]) {
  if (offerIds.length === 0 || !ports.offersChanged) return;
  await ports.offersChanged([...new Set(offerIds)]).catch(() => undefined);
}

export type OfferChanges = (tx: Tx, variantIds: readonly string[]) => Promise<void>;

export function offerChanges(deps: { db: Db; clock: Clock; ports: CommercePorts }): OfferChanges {
  const { publish } = orderStore(deps.db, deps.clock);
  return async (tx, variantIds) => {
    if (variantIds.length === 0) return;
    // On the caller's own connection: a second one while it holds row locks could wait on a busy
    // pool (storefront-gaps.md §5).
    for (const productId of await deps.ports.productIdsOf([...new Set(variantIds)], tx)) {
      await publish(tx, OfferChangedV1, { productId });
    }
  };
}

/**
 * Whether an offer can sell its minimum from stock: untracked stock always can (offers.md O2);
 * search lists the product as in stock on the same rule (storefront-gaps.md G1).
 */
export const hasStock = (offer: {
  stockTracked: boolean;
  stockOnHand: number;
  stockReserved: number;
  minQuantity: number;
}): boolean => !offer.stockTracked || offer.stockOnHand - offer.stockReserved >= offer.minQuantity;
