// Vendor & Seller Network public API (docs/design/network.md). Other modules ask
// `eligibility(orgId)` through the service; nothing else in the module is imported from outside.
export {
  mockVerificationProvider,
  unavailableVerification,
  VerificationUnavailableError,
  type BackgroundSubject,
  type VerificationProvider,
} from './provider';
export {
  paymentsPayoutGateway,
  unavailablePayoutGateway,
  type Onboarding,
  type PayoutGateway,
  type PayoutStatus,
} from './payouts';
export {
  paymentsMoneyGateway,
  unavailableMoneyGateway,
  type Invoice,
  type LinkInput,
  type MoneyGateway,
  type PaymentLink,
  type Statement,
} from './money';
export { suggestSlug, type NetworkPorts } from './profile';
export { memberCheck, type TeamPorts } from './team';
export { CREW_PHONE, type CrewMember } from './crew';
export { registerNetworkRoutes } from './routes';
// The public directory and enquiries through it (public-directory.md, TV-04).
export {
  createDirectory,
  periodOf,
  type Directory,
  type DirectoryPorts,
  type SourceCounts,
} from './directory';
export * from './directory-rules';
export * from './directory-settings';
export { networkDirectoryEnquiries, type DirectoryEnquiry } from './directory-schema';
export { registerDirectoryRoutes } from './routes-directory';
export { SUPPLY_WRITES_PER_MINUTE } from './routes-supply';
export * from './rules';
export { PARTY } from './store';
export type { PartyStatus } from './schema';
export * from './settings';
// TC-08: the written authority to issue a vendor's tax invoices on its behalf.
export * from './invoicing-authority-settings';
// FG-06: a supplier's turnover band and whether its documents need an IRN.
export * from './supplier-einvoicing-rules';
// TC-01: what a vendor or seller discloses to customers (consumer-protection-2026.md CP1, CP2).
export * from './disclosure-settings';
// The IDs a background check takes (network.md I1a, plan TC-04).
export * from './id-types';
// Service-line licences (service-licences.md, plan TC-06).
export * from './licence-rules';
export * from './licence-settings';
export {
  licenceMissing,
  noLicencePorts,
  type LicencePorts,
  type LicenceRow,
  type ServiceLicencesMissing,
} from './licences';
export {
  AUTHORITY_STATUSES,
  authorityState,
  authorityTextSha256,
  type AuthorityStatus,
} from './invoicing-authority';
export {
  isActiveTrade,
  readTradeBook,
  TRADE_CODE,
  tradesFor,
  type TradeBook,
  type VendorTrade,
} from './vendor-trades';
export {
  backgroundChecks,
  networkCrew,
  networkEinvoicingDeclarations,
  networkInvoicingAuthorities,
  networkInvoicingAuthorityRevocations,
  networkLicences,
  networkParties,
  networkPortfolioItems,
  networkProfiles,
  networkSiteSupervisors,
  networkTrades,
  networkWarnings,
} from './schema';
export {
  BACKGROUND_NOTICE_VERSION,
  createNetworkService,
  type NetworkKeys,
  type NetworkService,
  type Party,
  type PartyDisclosure,
} from './service';
// Seller Hub (docs/design/seller-hub.md): category approvals, the bulk upload, listing facts.
export {
  CATEGORY_APPROVAL,
  coversCategory,
  DECISION_STATUS,
  isOpenOrApproved,
  type CategoryApprovalStatus,
  type CategoryDecision,
} from './category-rules';
export { networkSellerCategories } from './category-schema';
// Applications started on WhatsApp (docs/design/whatsapp-onboarding.md).
export { networkOnboardingDrafts, type DraftDocument, type DraftStatus } from './draft-schema';
export {
  DRAFT,
  DRAFT_DAYS,
  LINK_DAYS,
  MAX_DRAFT_DOCUMENTS,
  type DraftMedia,
  type OnboardingDraft,
  type OnboardingDrafts,
} from './onboarding-drafts';
export {
  csvCell,
  gtinOf,
  indexCandidates,
  lookupKeys,
  matchRow,
  narrow,
  normalise,
  syncFile,
  type CanonicalVariant,
  type UploadRow,
} from './listing-match';
export {
  createSellerHub,
  MAX_UPLOAD_ROWS,
  type CategoryFacts,
  type ListingFacts,
  type SellerHub,
  type SellerHubPorts,
  type SyncAnswer,
  type TemplateAttribute,
} from './seller-hub';
export { registerSellerHubRoutes } from './routes-seller-hub';
// A seller's readiness (docs/design/seller-hub.md §3.1, plan TD-08b).
export {
  isPermittedOrigin,
  MISSING_CODES,
  MISSING_PAGE,
  READINESS_PAGES,
  sellerReadiness,
  type MissingCode,
  type MissingItem,
  type OriginFacts,
  type OriginStock,
  type ReadinessPage,
  type ReadinessParty,
} from './readiness-rules';
// Supply-chain roles (docs/design/supply-chain.md): brands, authorisations, restricted lines.
export {
  noSupplyPorts,
  type B2bListSummary,
  type SupplyLine,
  type SupplyLineTerms,
  type SupplyPorts,
  type SupplyService,
  type UpstreamBrand,
} from './supply';
export * from './supply-rules';
export { networkBrandAuthorisations, networkBrands } from './supply-schema';
// Brand-authorisation letters (docs/design/buyer-extras.md DL8–DL10; FG-13).
export { networkBrandLetters } from './brand-letter-schema';
export * from './brand-letter-rules';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { networkPersonalData } from './personal-data';
// The Pro subscription (docs/design/pro-subscription.md): plans, entitlements and billing.
export {
  billingKey,
  paymentsBillingGateway,
  unavailableBillingGateway,
  type BillingGateway,
  type BillingRecipient,
  type BillingRequest,
  type BillingSubscription,
} from './billing';
export {
  entitlementsOf,
  paidThroughAfter,
  priceOf,
  PRO_SUBSCRIPTION,
  proBasis,
  startAtOf,
  SUBSCRIBED,
  TEAM_CAP,
  trialEndOf,
  type Entitlements,
  type Price,
  type ProBasis,
  type ProStatus,
  type ProTimes,
} from './pro-rules';
export { networkProCharges, networkProSubscriptions } from './pro-schema';
export {
  FREE_SEATS,
  PRO_GRACE_DAYS,
  PRO_PRICE,
  PRO_SEATS,
  PRO_TRIAL_DAYS,
  proPlanSettings,
} from './pro-settings';
export { createProPlan, type ProPlan, type ProPlanPorts } from './pro-plan';
export { registerProPlanRoutes } from './routes-pro-plan';
// Approval processes (adaptability.md §6.2, R3-26).
export {
  NETWORK_APPROVAL_PROCESSES,
  SELLER_CATEGORY_APPROVE,
  VENDOR_ACTIVATE,
} from './approval-processes';
// Its provider adapters (adaptability.md §8, R3-32).
export { VERIFICATION_ADAPTERS } from './adapters';
