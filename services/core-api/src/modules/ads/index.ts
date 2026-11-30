// Sponsored placement's public API (docs/design/sponsored-placement.md). Other modules reach it
// only through what is exported here.
export * from './rules';
export * from './settings';
export {
  adsBids,
  adsCampaignDays,
  adsCampaigns,
  adsClicks,
  adsStatements,
  type AdBid,
  type AdCampaign,
  type AdClick,
  type AdStatement,
} from './schema';
export type { AdsActor, AdsPorts, CampaignView, DayVoid, LiveBid } from './campaigns';
export { adsUnavailable, type ClickInput, type ClickResult } from './clicks';
export type { AdBuyer, AdInvoiceGateway, AdInvoiceRequest } from './statements';
export { createAds, type Ads, type AdsDeps } from './service';
export { CAMPAIGN_APPROVE } from './campaigns';
export { paymentsAdInvoices, unavailableAdInvoices } from './payments';
export { registerAdsRoutes } from './routes';
