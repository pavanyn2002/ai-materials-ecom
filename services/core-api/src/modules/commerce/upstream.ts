// A dealer's upstream catalogue (docs/design/supply-chain.md S9): the offers of the distributors a
// brand authorised where the dealer is, of that brand's products, at the dealer's tier. Ordering
// is the marketplace's own: the dealer's member buys for the dealer in the cart, and the cart and
// checkout check the brand's terms again on the server (S5, S6).
import type { Db } from '@platform/outbox';
import { and, asc, inArray } from 'drizzle-orm';
import { pct } from '../pricing';
import type { CommercePorts, SupplyChain, UpstreamBrand } from './ports';
import { commercePriceItems, offerOnSale } from './schema';

/** At most this many of the distributors' offers are weighed for one catalogue. */
export const UPSTREAM_OFFERS = 2000;

export interface UpstreamItem {
  offerId: string;
  variantId: string;
  productId: string;
  productSlug: string;
  title: string;
  sku: string;
  unit: string;
  city: string;
  minQuantity: number;
  distributor: { orgId: string; legalName: string };
  /** Per unit before GST: the offer's price, and the dealer's after its tier's discount. */
  pricePaise: bigint;
  discountBps: number;
  dealerPricePaise: bigint;
  restricted: boolean;
}

export interface UpstreamCatalogue extends Omit<UpstreamBrand, 'restrictedProductIds'> {
  items: UpstreamItem[];
}

const key = (brand: string) => brand.trim().replace(/\s+/g, ' ').toLowerCase();

export function createUpstream(deps: { db: Db; ports: CommercePorts; supply: SupplyChain }) {
  const { db, ports, supply } = deps;

  return {
    async catalogue(dealerOrgId: string): Promise<UpstreamCatalogue[]> {
      const brands = await supply.upstream(dealerOrgId);
      const distributorIds = [
        ...new Set(brands.flatMap((b) => b.distributors.map((d) => d.orgId))),
      ];
      const offers =
        distributorIds.length === 0
          ? []
          : await db
              .select()
              .from(commercePriceItems)
              .where(and(inArray(commercePriceItems.sellerOrgId, distributorIds), offerOnSale()))
              .orderBy(asc(commercePriceItems.sellerOrgId), asc(commercePriceItems.id))
              .limit(UPSTREAM_OFFERS);
      const variants = new Map(
        (await ports.variants([...new Set(offers.map((o) => o.variantId))])).map((v) => [v.id, v]),
      );
      const candidates = brands.flatMap((brand) =>
        offers.flatMap((offer) => {
          const variant = variants.get(offer.variantId);
          const distributor = brand.distributors.find((d) => d.orgId === offer.sellerOrgId);
          if (!variant?.sellable || !distributor || key(variant.brand) !== key(brand.brandName)) {
            return [];
          }
          return [{ brand, offer, variant, distributor }];
        }),
      );
      // The dealer's tier on each distributor's list, as its cart will price it (no site yet).
      const terms = await supply.terms(
        dealerOrgId,
        null,
        candidates.map((c) => ({
          sellerOrgId: c.offer.sellerOrgId,
          productId: c.variant.productId,
          brand: c.variant.brand,
        })),
      );
      return brands.map((brand) => ({
        brandId: brand.brandId,
        brandName: brand.brandName,
        tier: brand.tier,
        stateCodes: brand.stateCodes,
        distributors: brand.distributors,
        items: candidates.flatMap((c, i) => {
          if (c.brand.brandId !== brand.brandId) return [];
          const discountBps = terms[i]?.discountBps ?? 0;
          return [
            {
              offerId: c.offer.id,
              variantId: c.variant.id,
              productId: c.variant.productId,
              productSlug: c.variant.productSlug,
              title: c.variant.title,
              sku: c.variant.sku,
              unit: c.offer.unit,
              city: c.offer.city,
              minQuantity: c.offer.minQuantity,
              distributor: { orgId: c.distributor.orgId, legalName: c.distributor.legalName },
              pricePaise: c.offer.pricePaise,
              discountBps,
              dealerPricePaise: c.offer.pricePaise - pct(c.offer.pricePaise, BigInt(discountBps)),
              restricted: brand.restrictedProductIds.includes(c.variant.productId),
            },
          ];
        }),
      }));
    },
  };
}

export type Upstream = ReturnType<typeof createUpstream>;
