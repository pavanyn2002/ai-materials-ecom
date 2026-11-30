// core-api schema for drizzle-kit: every module's tables plus the shared audit and outbox tables.
// Tables are unqualified; the core_api_rw role's search_path puts them in `core_api` (ADR-0003).
export { auditLog, idempotencyKeys } from '@platform/db-kit';
export { consumedEvents, outboxEvents } from '@platform/outbox';
export { aiCalls, aiPurposeSettings, aiQuotaUsage } from '../modules/ai';
export { configPacks, configReminders, configRevision, configValues } from '../modules/settings';
export {
  approvalDelegations,
  approvalInstances,
  approvalSteps,
  configImports,
  configItems,
  configPreviews,
  configVersions,
  customFieldAnswers,
} from '../modules/customise';
export { providerTests } from '../modules/providers';
export { cities } from '../modules/cities';
export {
  pricingMarketRateRuns,
  pricingMarketRates,
  pricingMarketRateSettings,
  pricingPromotions,
  pricingRedemptions,
} from '../modules/pricing';
export {
  growthCertAttempts,
  growthCertBadges,
  growthCertChecks,
  growthCertCourses,
  growthCertCourseVersions,
  growthFbtPairs,
  growthFbtRuns,
  growthPointAccounts,
  growthPoints,
  growthReferralCodes,
  growthReferrals,
  growthSettings,
  growthStyleImages,
  growthStyleProfiles,
  growthStyleTerms,
  growthSupplierAttributions,
  growthSupplierInvites,
} from '../modules/growth';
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
} from '../modules/catalogue';
export { crmActivities, crmAgents, crmLeads, crmSnippets } from '../modules/crm';
export { mediaObjects } from '../modules/media';
export { privacyRequestParts, privacyRequests } from '../modules/privacy';
// The personal-data breach register (docs/design/dpdp-loose-ends.md §3, FG-07).
export { dataBreaches, dataBreachNotices, dataBreachSteps } from '../modules/breaches';
export {
  schedulingBookings,
  schedulingHours,
  schedulingResources,
  schedulingTimeOff,
} from '../modules/scheduling';
export {
  backgroundChecks,
  networkBrandAuthorisations,
  networkBrandLetters,
  networkBrands,
  networkCrew,
  networkDirectoryEnquiries,
  networkEinvoicingDeclarations,
  networkInvoicingAuthorities,
  networkInvoicingAuthorityRevocations,
  networkLicences,
  networkOnboardingDrafts,
  networkParties,
  networkPortfolioItems,
  networkProCharges,
  networkProfiles,
  networkProSubscriptions,
  networkSellerCategories,
  networkSiteSupervisors,
  networkTrades,
  networkWarnings,
} from '../modules/network';
export {
  pricingB2bPriceListItems,
  pricingB2bPriceLists,
  pricingRateCards,
  pricingRates,
  pricingRules,
  taxLevyRates,
  taxRates,
  tradeTiers,
  tradeVolumeRules,
} from '../modules/pricing';
export { customerReviews, reviewReplies } from '../modules/reviews';
// Vendor scorecards: Ops' exclusions and the monthly snapshots (vendor-scorecards.md §2, TP-16).
// Labour hiring: profiles, needs, hires, wage runs and the days they claim (labour-hiring.md §2, TX-04).
export { supportTicketEntries, supportTickets } from '../modules/support';
export {
  aftersalesAmcPlans,
  aftersalesAmcPrices,
  aftersalesAmcSubscriptions,
  aftersalesServiceRequests,
  aftersalesWarranties,
} from '../modules/aftersales';
export { templates, templateVersions } from '../modules/templates';
// Project financing through a lending partner (docs/design/financing.md, R2-18).
export {
  financingApplications,
  financingConsents,
  financingDisbursals,
  financingInvoiceRequests,
} from '../modules/financing';
// Design and architecture (docs/design/design-architecture.md, TX-01).
// The own-photo visualiser's rooms (docs/design/own-photo-visualiser.md, R3-04).
// Automations: the run log, Ops' tasks, outbound calls and endpoint secrets
// (docs/design/adaptability.md §6.3, R3-28).
export {
  automationDeliveries,
  automationRuns,
  automationWebhookSecrets,
  opsTasks,
} from '../modules/automations';
// Equipment rental: machines, blocks, bookings with their deposit, handover and return records,
// proof photos and disputes (docs/design/equipment-rental.md §2, TX-06).
// Building permits: checklists, permits, the documents each needs, files attached and fees
// recorded (docs/design/permits.md §2, TX-02).
// Takedown orders and the content they name (docs/design/intermediary-takedowns.md §3, FG-02).
export { takedownOrders, takedownTargets } from '../modules/takedowns';
// Job costing: budgets by head (versioned), manual costs and estimates to complete
// (docs/design/job-costing.md §3, FG-21).
// Owned plant: machines, their deployments, hours and running costs
// (docs/design/owned-plant.md §3, FG-26).
