// Pricing module public API (docs/design/pricing.md). Other modules price through these
// functions and the service; nothing else in the module is imported from outside.
export * from './compute';
// Cash entered by hand, refused at the limit (TC-02; Income-tax Act 2025 s.186).
export * from './cash-receipts';
export * from './labour-levies';
export * from './labour-levy-rules';
export * from './einvoice-settings';
export * from './eway';
export * from './settings';
// Withholding heads as data (adaptability.md §4.3, R3-17).
export * from './withholding-rules';
export * from './withholding';
export { taxCases } from './pack-cases';
// Rule packs v2's tax families and Pricing's rate tables they write (adaptability.md §4.5, R3-19).
export {
  GST_RATE_KEY,
  gstRateScope,
  LEVY_RATE_KEY,
  levyRateScope,
  tableScope,
  taxPackFamilies,
} from './pack-families';
export { createPackTables } from './pack-tables';
export * from './promotion-rules';
// Seller-funded promotions (docs/design/seller-promotions.md, R3-06).
export * from './seller-promotion-rules';
export {
  registerSellerPromotionRoutes,
  type SellerPromotionRouteDeps,
} from './routes-seller-promotions';
// EMI estimates and no-cost EMI's subvention (docs/design/financing.md §4).
export * from './emi';
export {
  GST_STATES,
  gstStateCode,
  gstStates,
  PLACE_KINDS,
  type GstState,
  type GstStateList,
} from './gst-states';
// Levies besides GST (docs/design/adaptability.md §4.2, R3-15).
export * from './levies';
export { leviesAt, levySettingGroups, TAX_LEVIES, type LeviesInForce } from './levy-settings';
export {
  codeChain,
  createLevyRates,
  levyCeilingProblem,
  levyRateProblems,
  nextIstDayStart,
  rateFor,
  type LevyRate,
  type LevyRateInput,
} from './levy-rates';
export {
  createRateLibrary,
  memberOwner,
  type RateLibrary,
  type RateOwner,
  type ResolvedRate,
  type WorkItemCheck,
} from './rates';
export { registerPricingRoutes } from './routes';
export { registerRateRoutes } from './routes-rates';
export { registerPromotionRoutes } from './routes-promotions';
export {
  pricingRateCards,
  pricingRates,
  pricingRules,
  taxLevyRates,
  taxRates,
  tradeTiers,
  tradeVolumeRules,
  type RuleKind,
} from './schema';
// Tiers by volume (docs/design/trade-extras.md E5).
export * from './volume-rules';
export { ruleScopes, type RuleScopeInput } from './scopes';
export {
  createPricingService,
  pickByScope,
  ruleAt,
  type PricingRule,
  type PricingService,
  type RuleRow,
} from './service';
export {
  createPromotions,
  PROMOTION_ACTIVATE,
  termsOf,
  type OwnedCouponState,
  type PromotionActor,
  type PromotionInput,
  type PromotionMove,
  type PromotionOwner,
  type Promotions,
  type PromotionView,
} from './promotions';
export {
  pricingPromotions,
  pricingRedemptions,
  type Promotion,
  type Redemption,
} from './promotion-schema';
export { seedDefaultCommission, seedTaxRates } from './seed';
export {
  BAND_PERCENTILES,
  cityKey,
  contractRate,
  DEFAULT_MARKET_RATE_SETTINGS,
  guidanceRound,
  marketBands,
  marketRateSettingsProblems,
  MarketRateSettingsInput,
  percentile,
  withheldReason,
  type MarketBand,
  type MarketRateSettings,
  type SignedLine,
  type WithheldReason,
} from './market-rate-rules';
export {
  createMarketRates,
  MARKET_RATES_HOUR_IST,
  MARKET_RATES_LEASE_MS,
  type MarketRatePorts,
  type MarketRates,
  type RefreshSummary,
} from './market-rates';
export {
  pricingMarketRateRuns,
  pricingMarketRates,
  pricingMarketRateSettings,
} from './market-rate-schema';
export { registerMarketRateRoutes } from './routes-market-rates';
// The fair-price band in quotes (docs/design/fair-price-band.md, TP-02).
export {
  BUSINESS_STEPS,
  CONTRACT_STEPS,
  publicBand,
  quotePositions,
  sampleFloor,
  shownToCustomers,
  type PublicBand,
  type QuoteLines,
  type QuotePosition,
} from './price-band-rules';
export { FAIR_PRICE_BAND_ENABLED, FAIR_PRICE_BAND_MIN_CONTRACTS } from './settings';
// B2B price lists per dealer tier (docs/design/supply-chain.md S6, S7).
export {
  createB2bPriceLists,
  listDiscount,
  MAX_B2B_DISCOUNT_BPS,
  type B2bList,
  type B2bPorts,
  type B2bPriceLists,
} from './b2b-price-lists';
export { pricingB2bPriceListItems, pricingB2bPriceLists } from './b2b-schema';
export { registerB2bPriceListRoutes } from './routes-b2b';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { pricingPersonalData } from './personal-data';
