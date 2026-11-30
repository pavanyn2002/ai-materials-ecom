// What recommendations read from other modules (docs/design/recommendations.md §6): delivered
// baskets from Commerce's seller orders (RC2), Catalogue's products, curated collections and
// cards, and Commerce's buy-box facts (RC1). Wired in app.ts, so Growth imports neither.
import type { Db } from '@platform/outbox';
import { and, arrayOverlaps, desc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import {
  cardOut,
  catalogueCollections,
  catalogueProducts,
  catalogueVariants,
  type CatalogueService,
} from '../../modules/catalogue';
import { materialsOrders, type BuyBoxService } from '../../modules/commerce';
import type { Basket, RecommendPorts } from '../../modules/growth';

/** RC2: an order that reached the customer and stayed theirs. */
const DELIVERED = ['delivered', 'claimed', 'released'] as const;

/** A product's `room` attribute as a list (an enum or a multi-select). */
const roomsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : typeof value === 'string'
      ? [value]
      : [];

export function recommendPorts(deps: {
  db: Db;
  catalogue: CatalogueService;
  buyBox: Pick<BuyBoxService, 'facts'>;
}): RecommendPorts {
  const { db, catalogue, buyBox } = deps;

  async function categoriesOf(ids: readonly string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await db
      .select({ id: catalogueProducts.id, categoryId: catalogueProducts.categoryId })
      .from(catalogueProducts)
      .where(inArray(catalogueProducts.id, [...ids]));
    return new Map(rows.map((r) => [r.id, r.categoryId]));
  }

  return {
    // shortcut: the window's (checkout, product) pairs are grouped in memory; move the grouping
    // into SQL if a window's deliveries outgrow a few hundred thousand lines.
    async baskets(from, to) {
      const rows = await db
        .selectDistinct({
          checkoutId: materialsOrders.checkoutId,
          productId: catalogueVariants.productId,
        })
        .from(materialsOrders)
        .innerJoin(sql`jsonb_array_elements(${materialsOrders.lines}) as line`, sql`true`)
        .innerJoin(catalogueVariants, eq(catalogueVariants.id, sql`line->>'variantId'`))
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(materialsOrders.sample, false),
            inArray(materialsOrders.status, [...DELIVERED]),
            gte(materialsOrders.deliveredAt, from),
            lt(materialsOrders.deliveredAt, to),
          ),
        );
      const byCheckout = new Map<string, string[]>();
      for (const row of rows) {
        if (!row.checkoutId) continue;
        byCheckout.set(row.checkoutId, [...(byCheckout.get(row.checkoutId) ?? []), row.productId]);
      }
      return [...byCheckout].map(([checkoutId, productIds]): Basket => ({
        checkoutId,
        productIds,
      }));
    },

    async products(ids) {
      const rows = await db
        .select({
          id: catalogueProducts.id,
          categoryId: catalogueProducts.categoryId,
          attributes: catalogueProducts.attributes,
        })
        .from(catalogueProducts)
        .where(inArray(catalogueProducts.id, [...ids]));
      return rows.map((r) => ({
        id: r.id,
        categoryId: r.categoryId,
        rooms: roomsOf(r.attributes['room']),
      }));
    },

    async collectionsHolding(ids) {
      const rows = await db
        .select({
          productIds: catalogueCollections.productIds,
          publishedAt: catalogueCollections.publishedAt,
        })
        .from(catalogueCollections)
        .where(
          and(
            eq(catalogueCollections.status, 'published'),
            isNull(catalogueCollections.rule),
            arrayOverlaps(catalogueCollections.productIds, [...ids]),
          ),
        );
      const categories = await categoriesOf([...new Set(rows.flatMap((r) => r.productIds))]);
      return rows.map((r) => ({
        publishedAt: r.publishedAt ?? new Date(0),
        products: r.productIds.flatMap((id) => {
          const categoryId = categories.get(id);
          return categoryId ? [{ id, categoryId }] : [];
        }),
      }));
    },

    async roomMatches(rooms, notCategoryId, limit) {
      const asked = sql.join(
        rooms.map((room) => sql`${room}`),
        sql`, `,
      );
      const rows = await db
        .select({
          id: catalogueProducts.id,
          categoryId: catalogueProducts.categoryId,
          attributes: catalogueProducts.attributes,
        })
        .from(catalogueProducts)
        .where(
          and(
            eq(catalogueProducts.status, 'active'),
            notCategoryId === null ? undefined : ne(catalogueProducts.categoryId, notCategoryId),
            sql`(${catalogueProducts.attributes} -> 'room') ?| array[${asked}]::text[]`,
          ),
        )
        .orderBy(sql`${catalogueProducts.publishedAt} desc nulls last`, desc(catalogueProducts.id))
        .limit(limit);
      return rows.map((r) => ({
        id: r.id,
        categoryId: r.categoryId,
        rooms: roomsOf(r.attributes['room']),
      }));
    },

    async cards(ids) {
      const live = await catalogue.publicCards(ids);
      if (live.length === 0) return [];
      const facts = await buyBox.facts(live.map((item) => item.product.id));
      const sellable = new Set(facts.filter((f) => f.offered && f.inStock).map((f) => f.productId));
      return live.filter((item) => sellable.has(item.product.id)).map(cardOut);
    },
  };
}
