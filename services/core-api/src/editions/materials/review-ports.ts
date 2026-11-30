// Materials' side of reviews (reviews.md §6, R1; src/reviews-wiring.ts puts the sides together):
// an order's customer, seller, and whether it was delivered.
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { materialsOrders } from '../../modules/commerce';
import type { MaterialsReaders } from '../readers';

export function materialsReviews(db: Db): MaterialsReaders['reviews'] {
  return {
    async subject(_kind, id) {
      const [order] = await db.select().from(materialsOrders).where(eq(materialsOrders.id, id));
      return (
        order && {
          customerId: order.customerId,
          orgId: order.sellerOrgId,
          finished: order.deliveredAt !== null,
        }
      );
    },
  };
}
