// What Seller Hub's half of the network module reads and asks of other modules
// (docs/design/seller-hub.md §6): Catalogue's categories, variants and product facts, Commerce's
// offers, locations and file sync, Pricing's GST rates and Media's images. Wired in app.ts, so the
// network module imports no other module's internals.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq, inArray, or, sql } from 'drizzle-orm';
import {
  ancestry,
  catalogueProducts,
  catalogueVariants,
  type CatalogueService,
} from '../../modules/catalogue';
import {
  onSale,
  stockFreshness,
  stockFreshnessLimits,
  type Commerce,
  type Offer,
  type StockFreshness,
} from '../../modules/commerce';
import type { createMediaService } from '../../modules/media';
import type { ListingFacts, OriginStock, SellerHubPorts } from '../../modules/network';
import type { PricingService } from '../../modules/pricing';
import type { SettingsReader } from '../../modules/settings';

/** More candidates than any 500-row file needs: a brand's whole range, bounded. */
const MAX_CANDIDATES = 5_000;
/** Product reads in flight at once for listing facts. */
const PARALLEL_READS = 8;

const absent = (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND';

const noStock = (): OriginStock => ({ confirmed: 0, stale: 0, unconfirmed: 0, untracked: 0 });

/**
 * The seller's offers on sale counted per pickup address by their stock's freshness now
 * (offers.md §3.1); a city-wide offer has no address and is left out.
 */
function stockByLocation(
  offers: readonly Offer[],
  freshnessOf: (offer: Offer) => StockFreshness,
): Map<string, OriginStock> {
  const counts = new Map<string, OriginStock>();
  for (const offer of offers) {
    if (!offer.locationId || !onSale(offer)) continue;
    const before = counts.get(offer.locationId) ?? noStock();
    const freshness = freshnessOf(offer);
    counts.set(offer.locationId, { ...before, [freshness]: before[freshness] + 1 });
  }
  return counts;
}

/** The `model` attribute a product or its variant carries, when its category has one. */
function modelOf(...attributes: Record<string, unknown>[]): string | null {
  const value = attributes.map((a) => a['model']).find((v) => typeof v === 'string' && v.trim());
  return typeof value === 'string' ? value : null;
}

export function sellerHubPorts(deps: {
  db: Db;
  clock: Clock;
  /** The stock freshness limits in force (`commerce.stock.fresh_hours.*`). */
  settings: SettingsReader;
  catalogue: CatalogueService;
  commerce: Commerce;
  pricing: PricingService;
  media: ReturnType<typeof createMediaService>;
}): SellerHubPorts {
  const { db, clock, catalogue, commerce, pricing, media } = deps;

  /** A category and its ancestors, nearest first; just itself if the tree lost it. */
  const pathIn = (
    tree: Awaited<ReturnType<CatalogueService['categories']['list']>>,
    id: string,
  ) => {
    try {
      return ancestry(tree.byId, id)
        .map((node) => node.id)
        .reverse();
    } catch {
      return [id];
    }
  };

  return {
    async category(id) {
      const schema = await catalogue.uploadSchema(id).catch((error: unknown) => {
        if (absent(error)) return undefined;
        throw error;
      });
      if (!schema) return undefined;
      const { category, leaf, effective } = schema;
      return {
        id: category.id,
        name: category.name,
        slug: category.slug,
        active: effective.active,
        leaf,
        attributes: effective.attributes
          .filter((def) => def.level === 'variant')
          .map((def) => ({
            key: def.key,
            label: def.label,
            type: def.type,
            unit: def.unit ?? null,
            options: def.options ?? null,
            required: def.required,
          })),
      };
    },

    async categoryNames(ids) {
      if (ids.length === 0) return new Map();
      const tree = await catalogue.categories.list();
      return new Map(
        ids.flatMap((id) => {
          const category = tree.byId.get(id);
          return category ? [[id, { name: category.name, slug: category.slug }] as const] : [];
        }),
      );
    },

    // Brands compare as listing-match.ts `normalise` does: lower case, letters and digits only.
    async findVariants({ skus, gtins, brands }) {
      if (skus.length + gtins.length + brands.length === 0) return [];
      const brand = sql`regexp_replace(lower(${catalogueProducts.brand}), '[^[:alnum:].]+', '', 'g')`;
      const rows = await db
        .select({ variant: catalogueVariants, product: catalogueProducts })
        .from(catalogueVariants)
        .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
        .where(
          or(
            skus.length > 0 ? inArray(catalogueVariants.sku, [...skus]) : undefined,
            gtins.length > 0 ? inArray(catalogueVariants.gtin, [...gtins]) : undefined,
            brands.length > 0 ? inArray(brand, [...brands]) : undefined,
          ),
        )
        .limit(MAX_CANDIDATES);
      const tree = await catalogue.categories.list();
      return rows.map(({ variant, product }) => {
        const attributes = variant.attributes as Record<string, unknown>;
        return {
          variantId: variant.id,
          sku: variant.sku,
          gtin: variant.gtin,
          productId: product.id,
          title: product.title,
          brand: product.brand,
          model: modelOf(product.attributes as Record<string, unknown>, attributes),
          attributes,
          categoryId: product.categoryId,
          categoryPath: pathIn(tree, product.categoryId),
          available: variant.status === 'active' && product.status !== 'archived',
        };
      });
    },

    async syncOffers(sellerOrgId, csv, dryRun, actor) {
      const results = await commerce.offers.sync(sellerOrgId, csv, dryRun, actor);
      return results.map((r) => ({
        line: r.line,
        outcome: r.outcome,
        offerId: r.offerId,
        problems: r.problems,
      }));
    },

    async origins(sellerOrgId) {
      const [places, offers] = await Promise.all([
        commerce.locations.list(sellerOrgId),
        commerce.offers.list({ sellerOrgId }),
      ]);
      const limits = stockFreshnessLimits(deps.settings);
      const now = clock.now();
      const stock = stockByLocation(offers, (offer) => stockFreshness(offer, limits, now));
      return places.map((place) => ({
        locationId: place.id,
        code: place.code,
        name: place.name,
        city: place.city,
        stateCode: place.stateCode,
        pincode: place.pincode,
        status: place.status,
        hasPickupContact: place.contactName !== null && place.contactPhone !== null,
        stock: stock.get(place.id) ?? noStock(),
      }));
    },

    async offeredVariants(sellerOrgId) {
      const offers = await commerce.offers.list({ sellerOrgId });
      return [...new Set(offers.map((o) => o.variantId))];
    },

    async listingFacts(variantIds) {
      if (variantIds.length === 0) return [];
      const facts = await catalogue.variantFacts(variantIds);
      const productIds = [...new Set(facts.map((f) => f.productId))];
      const details = new Map<string, Awaited<ReturnType<CatalogueService['products']['get']>>>();
      for (let i = 0; i < productIds.length; i += PARALLEL_READS) {
        const batch = productIds.slice(i, i + PARALLEL_READS);
        for (const detail of await Promise.all(batch.map((id) => catalogue.products.get(id)))) {
          details.set(detail.product.id, detail);
        }
      }
      const products = [...details.values()];
      const [tree, images] = await Promise.all([
        catalogue.categories.list(),
        media.publicImages(products.flatMap((d) => d.product.imageIds)),
      ]);
      const ready = new Set(images.filter((image) => image.ready).map((image) => image.id));
      const now = clock.now();
      const rates = new Map<string, number | null>();
      for (const hsn of new Set(products.map((d) => d.product.hsn))) {
        rates.set(hsn, (await pricing.hsnRate(hsn, now))?.rateBps ?? null);
      }
      return facts.flatMap((fact): ListingFacts[] => {
        const detail = details.get(fact.productId);
        const variant = detail?.variants.find((v) => v.id === fact.id);
        if (!detail || !variant) return [];
        const { product } = detail;
        // The product's own problems, and this SKU's; not its other variants'.
        const own = `variants.${variant.sku}.`;
        return [
          {
            variantId: variant.id,
            sku: variant.sku,
            productId: product.id,
            productSlug: product.slug,
            title: product.title,
            brand: product.brand,
            productStatus: product.status,
            variantStatus: variant.status,
            sellable: fact.sellable,
            categoryId: product.categoryId,
            categoryName: tree.byId.get(product.categoryId)?.name ?? '',
            categoryPath: fact.categoryPath,
            images: {
              ready: product.imageIds.filter((id) => ready.has(id)).length,
              total: product.imageIds.length,
            },
            gtin: variant.gtin,
            mrpPaise: variant.mrpPaise,
            gstRateBps: rates.get(product.hsn) ?? null,
            problems: detail.problems.filter(
              (p) => !p.field.startsWith('variants.') || p.field.startsWith(own),
            ),
          },
        ];
      });
    },
  };
}
