// The style profile's reads that need no product (docs/design/style-quiz.md §6): the published
// collections holding products, and Media's catalogue images. With Materials off (L10) there are no
// boards or orders, and the profile learns from the quiz's answers alone; Materials' builder adds
// those two reads (editions/materials/style-ports.ts).
import type { Db } from '@platform/outbox';
import { and, arrayOverlaps, eq } from 'drizzle-orm';
import { catalogueCollections } from './modules/catalogue';
import type { StylePorts } from './modules/growth';
import type { createMediaService } from './modules/media';

export function answersOnlyStylePorts(
  db: Db,
  media: ReturnType<typeof createMediaService>,
): StylePorts {
  return {
    boardProducts: async () => [],
    orderProducts: async () => [],
    async collectionStyles(productIds) {
      const rows = await db
        .select({
          productIds: catalogueCollections.productIds,
          styles: catalogueCollections.styles,
        })
        .from(catalogueCollections)
        .where(
          and(
            eq(catalogueCollections.status, 'published'),
            arrayOverlaps(catalogueCollections.productIds, [...productIds]),
          ),
        );
      const wanted = new Set(productIds);
      const out = new Map<string, string[]>();
      for (const row of rows) {
        for (const id of row.productIds) {
          if (wanted.has(id)) out.set(id, [...(out.get(id) ?? []), ...row.styles]);
        }
      }
      return out;
    },

    // The medium variant (EXIF-free, sized for the deck); Ops' list shows the same URL.
    publicImages: async (ids) =>
      (await media.publicImages(ids)).map((i) => {
        const url = i.variants['medium'] ?? null;
        return { id: i.id, ready: i.ready && url !== null, url };
      }),
  };
}
