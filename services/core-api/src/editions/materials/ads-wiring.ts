// Sponsored placement (docs/design/sponsored-placement.md). Wired by the composition root (app.ts,
// R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { type AdsPorts, createAds, registerAdsRoutes } from '../../modules/ads';
import type { CatalogueService } from '../../modules/catalogue';
import { createCommerce } from '../../modules/commerce';
import type { Wiring } from '../../module-bag';

/** Offers queried at once for the live bids (Commerce's own limit on a list is 500). */
export const AD_OFFER_CHUNK = 200;

/** Sponsored placement's reads of Commerce and Catalogue (sponsored-placement.md §2, §4). */
export function adsPorts(
  commerce: ReturnType<typeof createCommerce>,
  catalogue: CatalogueService,
): AdsPorts {
  return {
    async ownOffers(sellerOrgId, offerIds) {
      const offers = await commerce.offers.list({ sellerOrgId, ids: [...new Set(offerIds)] });
      const facts = await catalogue.variantFacts(offers.map((o) => o.variantId));
      const productOf = new Map(facts.map((f) => [f.id, f.productId]));
      return new Map(
        offers.flatMap((o) => {
          const productId = productOf.get(o.variantId);
          return productId ? [[o.id, productId] as const] : [];
        }),
      );
    },
    async liveOffers(offerIds) {
      const ids = [...new Set(offerIds)];
      const live = new Set<string>();
      for (let i = 0; i < ids.length; i += AD_OFFER_CHUNK) {
        const offers = await commerce.offers.list({ ids: ids.slice(i, i + AD_OFFER_CHUNK) });
        for (const o of offers) if (o.status === 'active' && o.blockedAt === null) live.add(o.id);
      }
      return live;
    },
    async knownCategories(categoryIds) {
      const known = await Promise.all(
        [...new Set(categoryIds)].map(async (id) =>
          (await catalogue.categoryPath(id)).length > 0 ? id : null,
        ),
      );
      return new Set(known.filter((id): id is string => id !== null));
    },
  };
}

/** What adsCore adds to the module bag. */
export interface AdsCoreModules {
  ads: ReturnType<typeof createAds>;
}

export function adsCore({ deps, m }: Wiring): AdsCoreModules {
  // Sponsored placement (docs/design/sponsored-placement.md): Commerce's offers and Catalogue's
  // products and categories are read through ports, never their tables.
  const ads = createAds({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    approvals: m.approvalGate,
    ports: adsPorts(m.commerce, m.catalogue),
    clickKey: deps.ads?.clickKey,
    invoices: deps.ads?.invoices,
    // R3-18: the seller's legal name, GSTIN and registered address on its B2B ad invoice.
    buyers: (orgId) => m.network.registration(orgId),
    logger: deps.logger,
  });
  return {
    ads,
  };
}

export function adsRoutes(app: ZodApp, { m }: Wiring): void {
  // Sponsored placement (docs/design/sponsored-placement.md §7).
  registerAdsRoutes(app, m.ads);
}
