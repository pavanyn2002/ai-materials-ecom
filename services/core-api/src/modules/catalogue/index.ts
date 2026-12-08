// Catalogue public API (docs/design/catalogue.md). Other modules read products through the
// service; nothing else in the module is imported from outside.
export {
  createPackageService,
  QUOTE_VALID_DAYS,
  type Package,
  type PackagePorts,
  type PackageQuote,
  type PackageService,
} from './packages';
export { lineQuantity, pricePackage, type PackageSnapshot } from './package-pricing';
export { registerCatalogueAdminRoutes } from './routes-admin';
export { registerCatalogueOfferingRoutes } from './routes-offerings';
export { registerPackageRoutes } from './routes-packages';
export { registerProposalRoutes } from './routes-proposals';
export { registerCataloguePublicRoutes } from './routes-public';
// FG-13 (buyer-extras.md §4): missing-product requests and duplicate merges.
export { registerCatalogueLeftoverRoutes } from './routes-buyer-extras';
export type { MergePorts } from './product-merge';
export * as mergeRules from './merge-rules';
export * as productRequestRules from './product-request-rules';
export { registerCatalogueSearchExportRoutes } from './routes-search-export';
export { registerVisualiserRoutes } from './routes-visualiser';
// TD-20 (grounded-assistance.md §3.4): search filters drafted from a sentence.
export { registerSearchDraftRoutes } from './routes-search-draft';
export { createSearchDrafts, SEARCH_FILTERS_PROMPT, type SearchDrafts } from './search-drafts';
export * as searchDraftRules from './search-draft-rules';
export * from './visualiser-rules';
export * from './rules';
export {
  catalogueCategories,
  catalogueCollections,
  cataloguePackageQuotes,
  cataloguePackages,
  catalogueProducts,
  catalogueProductTextures,
  catalogueProductRequests,
  catalogueProposals,
  catalogueRoomScenes,
  catalogueServiceGroups,
  catalogueServicePages,
  catalogueServices,
  catalogueVariants,
  catalogueWorkItems,
} from './schema';
export { seedCatalogue, SEED_CATEGORIES } from './seeds';
export { seedServices, type SeedService } from './seed-services';
export { AttributeDefSchema, cardOut } from './dto';
export * from './settings';
export {
  createCatalogueService,
  type CatalogueService,
  type Category,
  type CataloguePorts,
  type Product,
  type ProductInput,
  type Variant,
} from './service';
export { cataloguePersonalData } from './personal-data';
// Approval processes (adaptability.md §6.2, R3-26).
export { PROPOSAL_ACCEPT } from './proposals';
