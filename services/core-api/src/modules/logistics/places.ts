// What a shipment carries and where its site is (docs/design/cities.md C7), for the city guard:
// its reference (the order, or for a return and its replacement the return, it carries) and the
// PIN code of the customer's site at its end; null when there is no such shipment.
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { ReferenceKind } from './rules';
import { logisticsShipments } from './schema';

/**
 * Whether the shipment starts at the customer's site: a return's pickup goes from the site back
 * to the seller's location, so its delivery PIN code is the seller's, not the site's.
 */
export const startsAtSite = (kind: ReferenceKind): boolean => kind === 'seller_order_return';

export function shipmentPlaces(db: Db) {
  return {
    async shipment(id: string): Promise<{
      referenceKind: ReferenceKind;
      referenceId: string;
      /** The PIN code of the customer's site, at whichever end it is. */
      sitePincode: string;
    } | null> {
      const [row] = await db
        .select({
          referenceKind: logisticsShipments.referenceKind,
          referenceId: logisticsShipments.referenceId,
          pickupPincode: logisticsShipments.pickupPincode,
          deliveryPincode: logisticsShipments.deliveryPincode,
        })
        .from(logisticsShipments)
        .where(eq(logisticsShipments.id, id));
      if (!row) return null;
      return {
        referenceKind: row.referenceKind,
        referenceId: row.referenceId,
        sitePincode: startsAtSite(row.referenceKind) ? row.pickupPincode : row.deliveryPincode,
      };
    },
  };
}
