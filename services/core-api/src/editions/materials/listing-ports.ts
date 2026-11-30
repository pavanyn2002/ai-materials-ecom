// What the listings module reads of other modules (docs/design/listing-extraction.md §6):
// Catalogue's categories and proposals, Commerce's offers with their variants' values, and Media's
// brochures and photos. Wired in app.ts, so the listings module names no other module's table.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  ancestry,
  catalogueProducts,
  catalogueProposals,
  catalogueVariants,
  type CatalogueService,
} from '../../modules/catalogue';
import { commercePriceItems } from '../../modules/commerce';
import type { ListingPorts } from '../../modules/listings';
import type { MediaService } from '../../modules/media';

/** Sellers read at most for one sample (§6): one lowest offer each. */
const MAX_COMPARABLE = 5_000;

const absent = (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND';

export function listingPorts(deps: {
  db: Db;
  catalogue: CatalogueService;
  media: MediaService;
}): ListingPorts {
  const { db, catalogue, media } = deps;

  /** An offer with its variant's and product's facts; live when all three are on sale (O4). */
  const offerRows = (where: ReturnType<typeof and>, limit?: number) => {
    const query = db
      .select({
        offer: commercePriceItems,
        sku: catalogueVariants.sku,
        variantStatus: catalogueVariants.status,
        variantAttributes: catalogueVariants.attributes,
        productId: catalogueProducts.id,
        title: catalogueProducts.title,
        categoryId: catalogueProducts.categoryId,
        productStatus: catalogueProducts.status,
        productAttributes: catalogueProducts.attributes,
      })
      .from(commercePriceItems)
      .innerJoin(catalogueVariants, eq(catalogueVariants.id, commercePriceItems.variantId))
      .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
      .where(where);
    return limit ? query.limit(limit) : query;
  };

  return {
    async category(id) {
      const schema = await catalogue.uploadSchema(id).catch((error: unknown) => {
        if (absent(error)) return undefined;
        throw error;
      });
      if (!schema) return undefined;
      const tree = await catalogue.categories.list();
      let path: string[];
      try {
        path = ancestry(tree.byId, id)
          .map((node) => node.id)
          .reverse();
      } catch {
        path = [id];
      }
      return {
        id,
        name: schema.category.name,
        path,
        leaf: schema.leaf,
        active: schema.effective.active,
        attributes: schema.effective.attributes,
      };
    },

    async offers(ids) {
      if (ids.length === 0) return [];
      const rows = await offerRows(inArray(commercePriceItems.id, [...ids]));
      return rows.map((r) => ({
        id: r.offer.id,
        sellerOrgId: r.offer.sellerOrgId,
        productId: r.productId,
        categoryId: r.categoryId,
        title: r.title,
        sku: r.sku,
        unit: r.offer.unit,
        pricePaise: r.offer.pricePaise,
        live:
          r.offer.status === 'active' &&
          r.offer.blockedAt === null &&
          r.variantStatus === 'active' &&
          r.productStatus === 'active',
        attributes: { ...r.productAttributes, ...r.variantAttributes },
      }));
    },

    async comparableOffers(categoryId, unit, { excludeSellerOrgId, match }) {
      // A comparison axis's value as `comparableMatch` writes it: the variant's, else the
      // product's, lower case, only letters, digits and dots.
      const axis = (key: string) =>
        sql`regexp_replace(lower(coalesce(${catalogueVariants.attributes} ->> ${key}, ${catalogueProducts.attributes} ->> ${key}, '')), '[^a-z0-9.]', '', 'g')`;
      // Each other seller's lowest comparable offer (ties by id): deterministic, one row a seller.
      const rows = await db
        .selectDistinctOn([commercePriceItems.sellerOrgId], {
          sellerOrgId: commercePriceItems.sellerOrgId,
          pricePaise: commercePriceItems.pricePaise,
          variantAttributes: catalogueVariants.attributes,
          productAttributes: catalogueProducts.attributes,
        })
        .from(commercePriceItems)
        .innerJoin(catalogueVariants, eq(catalogueVariants.id, commercePriceItems.variantId))
        .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
        .where(
          and(
            eq(catalogueProducts.categoryId, categoryId),
            eq(catalogueProducts.status, 'active'),
            eq(catalogueVariants.status, 'active'),
            eq(commercePriceItems.unit, unit as typeof commercePriceItems.$inferSelect.unit),
            eq(commercePriceItems.status, 'active'),
            isNull(commercePriceItems.blockedAt),
            ne(commercePriceItems.sellerOrgId, excludeSellerOrgId),
            ...Object.entries(match).map(([key, value]) => sql`${axis(key)} = ${value}`),
          ),
        )
        .orderBy(
          asc(commercePriceItems.sellerOrgId),
          asc(commercePriceItems.pricePaise),
          asc(commercePriceItems.id),
        )
        .limit(MAX_COMPARABLE);
      return rows.map((r) => ({
        sellerOrgId: r.sellerOrgId,
        pricePaise: r.pricePaise,
        attributes: { ...r.productAttributes, ...r.variantAttributes },
      }));
    },

    async proposal(id) {
      const [row] = await db
        .select({
          id: catalogueProposals.id,
          sellerOrgId: catalogueProposals.sellerOrgId,
          status: catalogueProposals.status,
          title: catalogueProposals.title,
          photoIds: catalogueProposals.photoIds,
        })
        .from(catalogueProposals)
        .where(eq(catalogueProposals.id, id));
      return row;
    },

    async openProposalsWithPhoto(mediaId) {
      const rows = await db
        .select({ id: catalogueProposals.id })
        .from(catalogueProposals)
        .where(
          and(
            eq(catalogueProposals.status, 'open'),
            sql`${catalogueProposals.photoIds} @> array[${mediaId}]::text[]`,
          ),
        );
      return rows.map((r) => r.id);
    },

    brochure: (orgId, id) => media.brochureOf(orgId, id),
    photos: (orgId, ids) => media.extractionPhotos(orgId, ids),
    photoQualities: (ids) => media.photoQualities(ids),
  };
}
