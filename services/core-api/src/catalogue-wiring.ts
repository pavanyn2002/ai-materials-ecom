// Catalogue (docs/design/catalogue.md) and its packages (packages.md). Wired by the composition
// root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import {
  createCatalogueService,
  createPackageService,
  registerCatalogueAdminRoutes,
  registerCatalogueOfferingRoutes,
  registerCataloguePublicRoutes,
  registerCatalogueLeftoverRoutes,
  registerCatalogueSearchExportRoutes,
  registerPackageRoutes,
  createSearchDrafts,
  registerProposalRoutes,
  registerSearchDraftRoutes,
  registerVisualiserRoutes,
} from './modules/catalogue';
import { isActiveTrade } from './modules/network';
import type { Wiring } from './module-bag';

/** What catalogueCore adds to the module bag. */
export interface CatalogueCoreModules {
  catalogue: ReturnType<typeof createCatalogueService>;
  packages: ReturnType<typeof createPackageService>;
}

export function catalogueCore({ deps, m }: Wiring): CatalogueCoreModules {
  const catalogue = createCatalogueService({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    approvals: m.approvalGate,
    ports: {
      gstRate: m.pricing.hsnRate,
      publicImages: m.media.publicImages,
      publicTextures: m.media.publicTextures,
      productPhotos: (orgId, ids) => m.media.productPhotosOf(orgId, ids),
      adoptProductPhotos: (ids, createdBy) => m.media.adoptProductPhotos(ids, createdBy),
      discardAdopted: (ids) => m.media.discardAdopted(ids),
      activeTrade: (code) => isActiveTrade(deps.db, code),
      checkStyleTags: (styles, rooms) => m.style.checkTags(styles, rooms),
      // listing-extraction.md E4: a proposal begun as an AI suggestion names its call.
      // Listings' (Materials'), read when called (editions.md §4.2).
      listingDraft: (callId, userId, orgId, categoryId) =>
        m.materialsLinks.catalogue.listingDraft(callId, userId, orgId, categoryId),
      proposalChanged: (id) => m.materialsLinks.catalogue.proposalChanged(id),
      // A merge's offers and restricted lines, in its transaction (buyer-extras.md DL13).
      merge: {
        moveOffers: (tx, pairs) => m.materialsLinks.catalogue.moveOffers(tx, pairs),
        replaceRestricted: (tx, duplicateId, keptId) =>
          m.network.supply.replaceRestricted(tx, duplicateId, keptId),
      },
    },
  });
  const packages = createPackageService({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    // Packages are priced from the platform's cards only (packages.md §4).
    ports: {
      platformRates: (ids, city, at) =>
        m.rates.resolve([{ kind: 'platform', id: '' }], ids, city, at),
      taxRateBps: async (sacCode, at) => {
        try {
          return (await m.pricing.taxRate(sacCode, at)).rateBps;
        } catch (error) {
          if (error instanceof AppError && error.code === 'TAX_RATE_MISSING') return null;
          throw error;
        }
      },
      levies: (sacCode, at) => m.pricing.levyCharges('services', sacCode, null, at),
      leadExists: async (leadId) =>
        m.crm
          .get(leadId)
          .then(() => true)
          .catch((error: unknown) => {
            if (error instanceof AppError && error.code === 'NOT_FOUND') return false;
            throw error;
          }),
    },
  });
  return {
    catalogue,
    packages,
  };
}

export function catalogueRoutes(app: ZodApp, { deps, m }: Wiring): void {
  // Search filters drafted from a sentence (docs/design/grounded-assistance.md §3.4).
  registerSearchDraftRoutes(app, {
    drafts: createSearchDrafts({
      db: deps.db,
      clock: deps.clock,
      settings: deps.settings,
      ai: m.ai.drafts,
      publicTree: () => m.catalogue.publicTree(),
    }),
    settings: deps.settings,
  });
  registerCatalogueAdminRoutes(app, m.catalogue);
  registerCataloguePublicRoutes(app, m.catalogue);
  registerCatalogueOfferingRoutes(app, m.catalogue);
  registerProposalRoutes(app, m.catalogue);
  // Missing-product requests and duplicate merges (docs/design/buyer-extras.md §4, FG-13).
  registerCatalogueLeftoverRoutes(app, m.catalogue);
  // The search indexer's read (docs/design/search.md §4).
  registerCatalogueSearchExportRoutes(app, m.catalogue);
  // The room visualiser's scenes and textures (docs/design/room-visualiser.md §4).
  registerVisualiserRoutes(app, m.catalogue);
  registerPackageRoutes(app, m.packages);
}
