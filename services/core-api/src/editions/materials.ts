// Materials' builder (editions.md §4.2, E7): its modules in build order, its routes, its entries in
// the shared registries, and the readers the shared modules take of it (`MaterialsLinks`). Loaded
// by name (load.ts); with Materials off, `materials-off.ts` stands in, and a product cut without
// Materials (FE-06) deletes this file, `materials/` and Materials' modules.
import { adsSettingGroups, adsSettings, CAMPAIGN_APPROVE } from '../modules/ads';
import { boardSettings } from '../modules/boards';
import {
  BOQ_MATCH_PROMPT,
  BOQ_PDF_EXTRACT_PROMPT,
  checkoutRecoverySettingGroups,
  checkoutRecoverySettings,
  citySettingGroups,
  citySettings,
  commerceSettingGroups,
  commerceSettings,
  type CommercePorts,
  type InstallationPorts,
  DELIVERY_CHALLAN_DOCUMENT,
  EXCEPTION_SUMMARY_PROMPT,
  GOODWILL_REFUND,
  OFFER_EXPLANATION_PROMPT,
  PAYMENT_RECEIPT_DOCUMENT,
  SUBSTITUTION_NOTE_PROMPT,
  SUPPLIER_DOCUMENT_EXTRACT_PROMPT,
  SUPPORT_ANSWER_PROMPT,
  TRADE_STATEMENT_DOCUMENT,
  VOICE_ORDER_DRAFT_PROMPT,
} from '../modules/commerce';
import { LISTING_EXTRACT_PROMPT, listingSettings } from '../modules/listings';
import {
  LOGISTICS_ADAPTERS,
  logisticsSettingGroups,
  logisticsSettings,
} from '../modules/logistics';
import { posLimitSettings } from '../modules/pos';
import { rentalSettings } from '../modules/rentals';
import type { BagOf, Wiring } from '../module-bag';
import { adsCore, adsRoutes } from './materials/ads-wiring';
import { boardsClient, boardsCore, boardsRoutes } from './materials/boards-wiring';
import { commerceCore, commerceRoutes } from './materials/commerce-wiring';
import { MATERIALS_CUSTOM_RECORDS } from './materials/custom-records';
import { listingsCore, listingsRoutes } from './materials/listings-wiring';
import { logisticsCore, logisticsRoutes } from './materials/logistics-wiring';
import { posCore, posRoutes } from './materials/pos-wiring';
import { rentalsCore, rentalsRoutes } from './materials/rentals-wiring';
import { roomsCore, roomsRoutes } from './materials/rooms-wiring';
import { sellerApiCore, sellerApiRoutes } from './materials/sellerapi-wiring';
import { materialsStatementSubjects } from './materials/statement-ports';
import { materialsSupportPorts } from './materials/support-ports';
import { materialsServer, materialsServerDeps } from './materials/server';
import { materialsReaders } from './materials/readers';
import type { MaterialsLinks, MaterialsRegistry, MaterialsRouteName, ProductRoutes } from './links';

/** Materials' modules in the order they are built, after the shared modules' first stage. */
const WIRINGS = [
  listingsCore,
  logisticsCore,
  boardsCore,
  roomsCore,
  commerceCore,
  boardsClient,
  posCore,
  sellerApiCore,
  adsCore,
  // Equipment rental (equipment-rental.md, TX-06): reads Payments and Media when called.
  rentalsCore,
] as const;

/** Materials' modules' services: what its wirings add to the bag. */
export type MaterialsModules = BagOf<typeof WIRINGS>;

declare module '../app' {
  // Materials' services are in the bag wherever Materials is part of the build.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- merged into CoreModules
  interface CoreModules extends MaterialsModules {}
}

declare module './links' {
  // What Materials reads of Projects (editions.md §5): `both.ts` builds it in Combined.
  interface BothLinks {
    /** L11: a project's facts and milestones for its materials orders. */
    commerceProjects: Pick<CommercePorts, 'project' | 'milestones'>;
    /** L1: a category's quick-job package as a cart line's installation. */
    installations: InstallationPorts;
  }
}

export const registry: MaterialsRegistry = {
  prompts: {
    boqMatch: [BOQ_MATCH_PROMPT],
    drafts: [
      LISTING_EXTRACT_PROMPT,
      BOQ_PDF_EXTRACT_PROMPT,
      SUPPLIER_DOCUMENT_EXTRACT_PROMPT,
      SUBSTITUTION_NOTE_PROMPT,
      OFFER_EXPLANATION_PROMPT,
    ],
    late: [EXCEPTION_SUMMARY_PROMPT, VOICE_ORDER_DRAFT_PROMPT, SUPPORT_ANSWER_PROMPT],
  },
  settings: {
    commerce: [...commerceSettings, ...checkoutRecoverySettings, ...citySettings],
    listing: listingSettings,
    logistics: logisticsSettings,
    board: boardSettings,
    ads: adsSettings,
    posLimit: posLimitSettings,
    rental: rentalSettings,
  },
  groups: {
    logistics: logisticsSettingGroups,
    commerce: [
      ...commerceSettingGroups,
      ...checkoutRecoverySettingGroups,
      ...citySettingGroups,
      ...adsSettingGroups,
    ],
  },
  approvals: { campaign: [CAMPAIGN_APPROVE], goodwill: [GOODWILL_REFUND] },
  documents: [TRADE_STATEMENT_DOCUMENT, DELIVERY_CHALLAN_DOCUMENT, PAYMENT_RECEIPT_DOCUMENT],
  adapters: LOGISTICS_ADAPTERS,
  customRecords: MATERIALS_CUSTOM_RECORDS,
};

export const routes: ProductRoutes<MaterialsRouteName> = {
  ads: adsRoutes,
  commerce: commerceRoutes,
  listings: listingsRoutes,
  logistics: logisticsRoutes,
  pos: posRoutes,
  sellerapi: sellerApiRoutes,
  boards: boardsRoutes,
  rooms: roomsRoutes,
  rentals: rentalsRoutes,
};

export const wirings = WIRINGS;

// Sellers' API keys (seller-api.md Q4), the carrier's pinned providers, Materials' personal data
// in every edition of a build that holds it (E2), and its part of `pnpm start`.
export { apiKeyCallerLimit } from '../modules/sellerapi';
export { materialsPinnedProviders as pinnedProviders } from './materials/server';
export { materialsPersonalDataParts as personalData } from './materials/personal-data';
export const server = { deps: materialsServerDeps, start: materialsServer };

/** The readers the shared modules take of Materials. */
export function links(w: Wiring): MaterialsLinks {
  const { deps } = w;
  return {
    ...materialsReaders(w),
    support: materialsSupportPorts(deps.db),
    statementSubjects: materialsStatementSubjects(deps.db),
  };
}
