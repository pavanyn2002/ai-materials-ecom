// What the style profile reads from other modules (docs/design/style-quiz.md §6): a person's board
// items, their delivered marketplace orders' products, the published collections holding those
// products, and Media's catalogue images. Wired in app.ts, so Growth imports no other module.
import type { Db } from '@platform/outbox';
import { and, desc, eq, gte, inArray, max, sql } from 'drizzle-orm';
import { moodboardItems, moodboards } from '../../modules/boards';
import { catalogueVariants } from '../../modules/catalogue';
import { materialsOrders } from '../../modules/commerce';
import { LEARNT_MAX_PRODUCTS, type StylePorts } from '../../modules/growth';
import type { createMediaService } from '../../modules/media';
import { answersOnlyStylePorts } from '../../style-answers';

/** An order that reached the customer and stayed theirs (§6). */
const DELIVERED = ['delivered', 'claimed', 'released'] as const;

export function stylePorts(deps: {
  db: Db;
  media: ReturnType<typeof createMediaService>;
  /** L10: with Materials off there are no boards or orders, and the profile learns from answers. */
  materials?: boolean | undefined;
}): StylePorts {
  const { db, media } = deps;
  const ports = portsOver(db, media);
  return deps.materials === false ? answersOnlyStylePorts(db, media) : ports;
}

function portsOver(db: Db, media: ReturnType<typeof createMediaService>): StylePorts {
  return {
    ...answersOnlyStylePorts(db, media),
    /** Each product once, newest save first, at most LEARNT_MAX_PRODUCTS. */
    async boardProducts(userId, since) {
      const at = max(moodboardItems.addedAt);
      const rows = await db
        .select({ productId: moodboardItems.productId, at })
        .from(moodboardItems)
        .innerJoin(moodboards, eq(moodboards.id, moodboardItems.boardId))
        .where(and(eq(moodboards.ownerId, userId), gte(moodboardItems.addedAt, since)))
        .groupBy(moodboardItems.productId)
        .orderBy(desc(at))
        .limit(LEARNT_MAX_PRODUCTS);
      return rows.flatMap((r) => (r.at ? [{ productId: r.productId, at: r.at }] : []));
    },

    /** Each product once, newest delivery first, at most LEARNT_MAX_PRODUCTS. */
    async orderProducts(userId, since) {
      const at = max(materialsOrders.deliveredAt);
      const rows = await db
        .select({ productId: catalogueVariants.productId, at })
        .from(materialsOrders)
        .innerJoin(sql`jsonb_array_elements(${materialsOrders.lines}) as line`, sql`true`)
        .innerJoin(catalogueVariants, eq(catalogueVariants.id, sql`line->>'variantId'`))
        .where(
          and(
            eq(materialsOrders.customerId, userId),
            eq(materialsOrders.kind, 'marketplace'),
            inArray(materialsOrders.status, [...DELIVERED]),
            gte(materialsOrders.deliveredAt, since),
          ),
        )
        .groupBy(catalogueVariants.productId)
        .orderBy(desc(at))
        .limit(LEARNT_MAX_PRODUCTS);
      return rows.flatMap((r) => (r.at ? [{ productId: r.productId, at: r.at }] : []));
    },
  };
}
