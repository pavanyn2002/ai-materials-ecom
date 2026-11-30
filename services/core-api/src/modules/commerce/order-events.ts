// The events of R1-11's order core, by the order's kind (docs/design/marketplace-orders.md §5):
// project orders publish `commerce.materials_order.*`, marketplace seller orders
// `commerce.seller_order.*` with their checkout, so project messages and the KPIs' attach rate stay
// project-only while the code that moves an order is shared.
import {
  MaterialsOrderClaimRaisedV1,
  MaterialsOrderClaimResolvedV1,
  MaterialsOrderDeliveredV1,
  MaterialsOrderDispatchedV1,
  MaterialsOrderReleasedV1,
  SellerOrderClaimRaisedV1,
  SellerOrderClaimResolvedV1,
  SellerOrderDeliveredV1,
  SellerOrderDispatchedV1,
  SellerOrderReleasedV1,
} from '@platform/contracts';
import type { Tx } from '@platform/outbox';
import { returnDeadline } from './checkout-rules';
import type { MaterialsOrder } from './schema';
import type { OrderStore } from './store';

const base = (row: MaterialsOrder) => ({
  orderId: row.id,
  customerId: row.customerId,
  sellerOrgId: row.sellerOrgId,
});

/** A marketplace order's event data: R1-11's with the checkout. */
const sellerBase = (row: MaterialsOrder) => ({ ...base(row), checkoutId: row.checkoutId! });

export function orderEvents(publish: OrderStore['publish']) {
  return {
    dispatched: (tx: Tx, row: MaterialsOrder) =>
      row.kind === 'marketplace'
        ? publish(tx, SellerOrderDispatchedV1, sellerBase(row))
        : publish(tx, MaterialsOrderDispatchedV1, base(row)),

    /** C5, D14: `claimBy` as R1-11 sets it; a marketplace order adds its return window (Q8). */
    delivered: (tx: Tx, row: MaterialsOrder, dates: { releaseAt: string; claimBy: string }) =>
      row.kind === 'marketplace'
        ? publish(tx, SellerOrderDeliveredV1, {
            ...sellerBase(row),
            ...dates,
            returnBy: returnDeadline(row)!.toISOString(),
          })
        : publish(tx, MaterialsOrderDeliveredV1, { ...base(row), ...dates }),

    claimRaised: (tx: Tx, row: MaterialsOrder) =>
      row.kind === 'marketplace'
        ? publish(tx, SellerOrderClaimRaisedV1, sellerBase(row))
        : publish(tx, MaterialsOrderClaimRaisedV1, base(row)),

    claimResolved: (
      tx: Tx,
      row: MaterialsOrder,
      decision: { outcome: 'reject' | 'refund'; refundPaise: string | null },
    ) =>
      row.kind === 'marketplace'
        ? publish(tx, SellerOrderClaimResolvedV1, { ...sellerBase(row), ...decision })
        : publish(tx, MaterialsOrderClaimResolvedV1, { ...base(row), ...decision }),

    released: (tx: Tx, row: MaterialsOrder, payoutIds: string[]) =>
      row.kind === 'marketplace'
        ? publish(tx, SellerOrderReleasedV1, { ...sellerBase(row), payoutIds })
        : publish(tx, MaterialsOrderReleasedV1, { ...base(row), payoutIds }),
  };
}

export type OrderEvents = ReturnType<typeof orderEvents>;
