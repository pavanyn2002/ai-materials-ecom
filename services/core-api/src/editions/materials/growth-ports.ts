// Materials' side of Growth (style-quiz.md, recommendations.md, supplier-invites.md §6;
// src/growth-wiring.ts puts the sides together): a person's boards and delivered orders for their
// style, delivered baskets and buy-box facts for recommendations, a seller's paid orders from the
// businesses it invited.
import { and, count, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { commerceCheckouts, materialsOrders } from '../../modules/commerce';
import type { Wiring } from '../../module-bag';
import type { MaterialsReaders } from '../readers';
import { recommendPorts } from './recommend-ports';
import { stylePorts } from './style-ports';

export function materialsGrowth({ deps, m }: Wiring): MaterialsReaders['growth'] {
  const { db } = deps;
  return {
    style: stylePorts({ db, media: m.media }),
    recommendations: recommendPorts({ db, catalogue: m.catalogue, buyBox: m.commerce.buyBox }),
    async ordersFrom(sellerOrgId, buyerOrgIds) {
      if (buyerOrgIds.length === 0) return new Map();
      const rows = await db
        .select({
          buyerOrgId: commerceCheckouts.buyerOrgId,
          orders: count(),
          goodsPaise: sql<string>`coalesce(sum(${materialsOrders.amountPaise}), 0)`,
        })
        .from(materialsOrders)
        .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
        .where(
          and(
            eq(materialsOrders.sellerOrgId, sellerOrgId),
            inArray(commerceCheckouts.buyerOrgId, [...buyerOrgIds]),
            eq(commerceCheckouts.status, 'paid'),
            // Orders that stand: not cancelled or refunded in full.
            notInArray(materialsOrders.status, ['cancelled', 'refunding', 'refunded']),
          ),
        )
        .groupBy(commerceCheckouts.buyerOrgId);
      return new Map(
        rows.map((r) => [r.buyerOrgId!, { orders: r.orders, goodsPaise: BigInt(r.goodsPaise) }]),
      );
    },
  };
}
