// The shapes Seller Hub reads, from core-api's contract.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<
  P extends keyof CoreApiPaths,
  M extends 'get' | 'post' | 'put',
> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type NetworkView = Ok<'/v1/orgs/{orgId}/network', 'get'>;
/**
 * The written authority for the platform to issue the seller's tax invoices, its history and the
 * turnover band that decides its IRNs (seller-invoicing.md, FG-06).
 */
export type InvoicingAuthorityView = Ok<'/v1/orgs/{orgId}/network/invoicing-authority', 'get'>;
export type PartyView = NetworkView['party'];
export type SellerCategoryView = Ok<
  '/v1/orgs/{orgId}/network/categories',
  'get'
>['categories'][number];
export type CategoryApprovalStatus = SellerCategoryView['status'];
export type LocationView = Ok<'/v1/orgs/{orgId}/locations', 'get'>['locations'][number];
export type OfferView = Ok<'/v1/orgs/{orgId}/offers', 'get'>['offers'][number];
/** How far an offer's stock count can be trusted now (offers.md §3.1, TD-08b). */
export type StockFreshness = OfferView['stockFreshness'];
/** Each stock connector's last clean and failed run (offers.md §3.1, TD-08a). */
export type StockSyncView = Ok<'/v1/orgs/{orgId}/stock/syncs', 'get'>['syncs'][number];
/** The seller's readiness (seller-hub.md §3.1, TD-08b): what is done and what is missing. */
export type ReadinessView = Ok<'/v1/orgs/{orgId}/network/readiness', 'get'>;
export type MissingItemView = ReadinessView['missing'][number];
export type OriginView = ReadinessView['origins'][number];
/** A seller's own promotion (seller-promotions.md §6). */
export type SellerPromotionView = Ok<'/v1/orgs/{orgId}/promotions', 'get'>['promotions'][number];
/** A seller's sponsored campaign and its monthly ad invoice (sponsored-placement.md §7). */
export type AdCampaignView = Ok<'/v1/orgs/{orgId}/ads/campaigns', 'get'>['campaigns'][number];
export type AdStatementView = Ok<'/v1/orgs/{orgId}/ads/statements', 'get'>['statements'][number];
export type PriceUnit = OfferView['unit'];
export type MovementView = Ok<
  '/v1/orgs/{orgId}/offers/{offerId}/movements',
  'get'
>['movements'][number];
/** A seller's branch transfers and its settings in force (branch-transfers.md §4, TD-21). */
export type TransfersView = Ok<'/v1/orgs/{orgId}/stock-transfers', 'get'>;
export type TransferView = TransfersView['transfers'][number];
/** A seller's restock suggestions with its settings in force (restock-suggestions.md §4, TD-22). */
export type RestockView = Ok<'/v1/orgs/{orgId}/restock/suggestions', 'get'>;
export type RestockSuggestionView = RestockView['suggestions'][number];
export type RestockDraftView = Ok<'/v1/orgs/{orgId}/restock/drafts', 'get'>['drafts'][number];
export type ListingFactsView = Ok<'/v1/orgs/{orgId}/listings/facts', 'get'>['variants'][number];
export type TemplateView = Ok<'/v1/orgs/{orgId}/listings/template', 'get'>;
export type UploadResultView = Ok<'/v1/orgs/{orgId}/listings/upload', 'post'>['results'][number];
export type CatalogueCategory = Ok<'/v1/catalogue/categories', 'get'>['categories'][number];
export type SellerOrderView = Ok<'/v1/orgs/{orgId}/seller-orders', 'get'>['orders'][number];
export type ProjectOrderView = Ok<'/v1/orgs/{orgId}/materials-orders', 'get'>['orders'][number];
export type ProposalView = Ok<'/v1/orgs/{orgId}/proposals', 'get'>['proposals'][number];
export type ProposalStatus = ProposalView['status'];
/** A period's counts (seller-analytics.md §4): members and owners. */
export type InsightsView = Ok<'/v1/orgs/{orgId}/insights', 'get'>;
/** A period's money: owners only (A2). */
export type InsightSalesView = Ok<'/v1/orgs/{orgId}/insights/sales', 'get'>;
/** An RFQ as a seller sees it (rfqs.md R2): the site's city and pincode, the lines, its own bid. */
export type SellerRfqView = Ok<'/v1/orgs/{orgId}/rfqs/{id}', 'get'>;
export type RfqLineView = SellerRfqView['lines'][number];
export type RfqBidView = NonNullable<SellerRfqView['bid']>;
export type RfqBidStatus = RfqBidView['status'];
export type RfqStatus = SellerRfqView['status'];
export type BidBody =
  CoreApiPaths['/v1/orgs/{orgId}/rfqs/{id}/bid']['put']['requestBody']['content']['application/json'];
