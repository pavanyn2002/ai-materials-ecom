// Pricing (docs/design/pricing.md): rules and tax, promotions, rate cards, market rates and B2B
// price lists. Wired by the composition root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createPreviewGate } from './modules/customise';
import { brandKey } from './modules/network';
import {
  createB2bPriceLists,
  createMarketRates,
  createPricingService,
  createPromotions,
  createRateLibrary,
  registerB2bPriceListRoutes,
  registerMarketRateRoutes,
  registerPricingRoutes,
  registerPromotionRoutes,
  registerRateRoutes,
  registerSellerPromotionRoutes,
} from './modules/pricing';
import type { Wiring } from './module-bag';

/** What pricingCore adds to the module bag. */
export interface PricingCoreModules {
  pricing: ReturnType<typeof createPricingService>;
  promotions: ReturnType<typeof createPromotions>;
  rates: ReturnType<typeof createRateLibrary>;
  marketRates: ReturnType<typeof createMarketRates>;
  b2bPriceLists: ReturnType<typeof createB2bPriceLists>;
}

export function pricingCore({ deps, m }: Wiring): PricingCoreModules {
  const pricing = createPricingService({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    logger: deps.logger,
    // A6 (adaptability.md §10.2): a commission or platform-fee rule after a preview of it.
    previewGate: createPreviewGate(deps.clock),
  });
  // Promotions (docs/design/promotions.md): Ops run them; the cart and checkout apply them.
  const promotions = createPromotions({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    approvals: m.approvalGate,
  });
  const rates = createRateLibrary({
    db: deps.db,
    clock: deps.clock,
    workItems: {
      activeWorkItems: async (ids) =>
        new Set(
          (await m.catalogue.services.workItems(ids))
            .filter((w) => w.status === 'active')
            .map((w) => w.id),
        ),
    },
  });
  // Market-rate guidance (market-rates.md §6): signed contracts' lines, as Projects keeps them.
  const marketRates = createMarketRates({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    editor: deps.settings,
    ports: { signedLines: (since) => m.projectsLinks.pricing.signedLines(since) },
  });
  // B2B price lists (supply-chain.md S6, S7): a brand's authorised distributors only, its own
  // products only.
  const b2bPriceLists = createB2bPriceLists({
    db: deps.db,
    clock: deps.clock,
    ports: {
      isDistributor: (orgId, brandId) => m.network.supply.isDistributor(orgId, brandId),
      productFacts: (productIds) => m.catalogue.productFacts(productIds),
      async foreignProducts(brandId, productIds) {
        const [brand] = await m.network.supply.brandsById([brandId]);
        const facts = await m.catalogue.productFacts(productIds);
        return productIds.filter(
          (id) => !brand || brandKey(facts.get(id)?.brand ?? '') !== brand.nameKey,
        );
      },
    },
  });
  return {
    pricing,
    promotions,
    rates,
    marketRates,
    b2bPriceLists,
  };
}

export function pricingRoutes(app: ZodApp, { m }: Wiring): void {
  registerPricingRoutes(app, m.pricing);
  registerPromotionRoutes(app, m.promotions);
}

export function pricingSellerPromotionRoutes(app: ZodApp, { m }: Wiring): void {
  // A seller's own promotions in Seller Hub (docs/design/seller-promotions.md §6).
  registerSellerPromotionRoutes(app, {
    promotions: m.promotions,
    // Commerce's offers, the seller's own (Materials' reader, editions.md §4.2).
    ownOffers: (sellerOrgId, offerIds) => m.materialsLinks.pricing.ownOffers(sellerOrgId, offerIds),
  });
}

export function pricingRateRoutes(app: ZodApp, { m }: Wiring): void {
  registerRateRoutes(app, m.rates);
  registerMarketRateRoutes(app, m.marketRates);
  // B2B price lists per dealer tier (docs/design/supply-chain.md §4).
  registerB2bPriceListRoutes(app, m.b2bPriceLists);
}
