// Materials' side of the support desk (support.md §6, S2; src/support-wiring.ts puts the sides
// together): whose an order is, and where.
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { commercePlaces, materialsOrders } from '../../modules/commerce';
import type { MaterialsLinks } from '../links';

export function materialsSupportPorts(db: Db): MaterialsLinks['support'] {
  const orderPlaces = commercePlaces(db);
  return {
    placeOfOrder: (orderId) => orderPlaces.order(orderId),
    orderCustomer: async (id) =>
      (
        await db
          .select({ c: materialsOrders.customerId })
          .from(materialsOrders)
          .where(eq(materialsOrders.id, id))
      )[0]?.c,
  };
}
