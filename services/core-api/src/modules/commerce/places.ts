// Where an order, a checkout, an RFQ or a return is (docs/design/cities.md C7): its site's city
// and PIN code by id, for the city guard; null when there is no such row. Read from this module's
// own tables.
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { materialsOrders } from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { commerceRfqs } from './schema-rfqs';

export interface SitePlace {
  city: string;
  pincode: string;
}

export function commercePlaces(db: Db) {
  return {
    async order(id: string): Promise<SitePlace | null> {
      const [row] = await db
        .select({ city: materialsOrders.city, pincode: materialsOrders.pincode })
        .from(materialsOrders)
        .where(eq(materialsOrders.id, id));
      return row ?? null;
    },
    async checkout(id: string): Promise<SitePlace | null> {
      const [row] = await db
        .select({ city: commerceCheckouts.city, pincode: commerceCheckouts.pincode })
        .from(commerceCheckouts)
        .where(eq(commerceCheckouts.id, id));
      return row ?? null;
    },
    /** A return (or warranty pickup) is where the order it returns goods of is. */
    async returned(id: string): Promise<SitePlace | null> {
      const [row] = await db
        .select({ city: materialsOrders.city, pincode: materialsOrders.pincode })
        .from(commerceReturns)
        .innerJoin(materialsOrders, eq(materialsOrders.id, commerceReturns.orderId))
        .where(eq(commerceReturns.id, id));
      return row ?? null;
    },
    async rfq(id: string): Promise<SitePlace | null> {
      const [row] = await db
        .select({ city: commerceRfqs.city, pincode: commerceRfqs.pincode })
        .from(commerceRfqs)
        .where(eq(commerceRfqs.id, id));
      return row ?? null;
    },
  };
}
