// The shapes the customer area reads, from core-api's contract.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type HomeView = Ok<'/v1/projects/{id}/home', 'get'>;
/** Who runs the project: the manager and the site's supervisor (projects.md §13 S4). */
export type ProjectTeam = Ok<'/v1/projects/{id}/team', 'get'>;
export type NextAction = NonNullable<HomeView['nextAction']>;
export type HomeMilestone = HomeView['milestones'][number];
export type HomeUpdate = HomeView['updates'][number];
export type ThreadView = Ok<'/v1/projects/{id}/messages', 'get'>;
/** A cancelled project's terminated contract and its statement (milestones.md §3b, TP-07). */
export type TerminationView = Ok<'/v1/projects/{id}/termination', 'get'>;
export type ChangeView = Ok<'/v1/projects/{id}/changes', 'get'>['changes'][number];
export type ComparisonView = Ok<'/v1/projects/{id}/comparison', 'get'>;
/** Quotes side by side by room (quote-comparison.md §3). */
export type RoomComparisonView = Ok<'/v1/projects/{id}/comparison/rooms', 'get'>;
export type RoomView = RoomComparisonView['rooms'][number];
export type RoomLineView = RoomView['lines'][number];
export type RoomLineCellView = RoomLineView['cells'][number];
/** The market band beside each quoted line (fair-price-band.md §4, TP-02). */
export type PriceBandsView = Ok<'/v1/projects/{id}/price-bands', 'get'>;
/** The AI summary of the comparison, or why there is none (ai-quote-drafts.md §4.2, Q5). */
export type ComparisonSummaryView = Ok<'/v1/projects/{id}/comparison/summary', 'post'>;
/** Questions on quote lines and their answers (quote-comparison.md §4). */
export type QuoteThreadView = Ok<'/v1/projects/{id}/quote-questions', 'get'>['threads'][number];
/** The project's payment plan, set by the platform (milestone-plans.md §3, Seeing it). */
export type ProjectPlanView = Ok<'/v1/projects/{id}/plan', 'get'>['plan'];
/** The plan as shown, with the key accepting or choosing sends back (PLAN_CHANGED). */
export type ShownPlan = Ok<'/v1/projects/{id}/plan', 'get'>;
/** Gallery consent (compliance.md K5, K6). */
export type GalleryConsentView = Ok<'/v1/projects/{id}/gallery-consent', 'get'>;
/** An open funding attempt of a milestone (bank-transfers.md §3 step 4). */
export type FundingView = Ok<'/v1/projects/{id}/milestones/{milestoneId}/funding', 'get'>;
/** The approved site inspection report (inspection-reports.md §4); 404 before approval (R1). */
export type InspectionReportApiView = Ok<'/v1/projects/{id}/inspection-report', 'get'>;
/** A buyer's RFQ with its lines and every bid (rfqs.md §4). */
export type RfqView = Ok<'/v1/rfqs/{id}', 'get'>;
/** TD-03: its bids compared line by line and BOQ row by row (rfqs.md §10.2). */
export type RfqCompareView = Ok<'/v1/rfqs/{id}/comparison', 'get'>;
/** TD-03: a chosen combination's landed cost (rfqs.md §10.3). */
export type RfqQuoteView = Ok<'/v1/rfqs/{id}/quote', 'post'>;
/** A buyer's BOQ with its rows, each with its match (boq.md §4). */
export type BoqView = Ok<'/v1/boqs/{id}', 'get'>;
export type BoqRowView = BoqView['rows'][number];
export type BoqSummaryView = Ok<'/v1/boqs', 'get'>['boqs'][number];
export type BoqTemplateView = Ok<'/v1/boq-templates', 'get'>['boqTemplates'][number];
/** TD-04: a business's saved purchase as it stands, priced at its site now (purchasing.md §7). */
export type PurchaseView = Ok<'/v1/orgs/{orgId}/saved-purchases/{purchaseId}', 'get'>;
export type PurchaseLineView = PurchaseView['lines'][number];
export type PurchaseSummaryView = Ok<
  '/v1/orgs/{orgId}/saved-purchases',
  'get'
>['purchases'][number];
/** TD-05: a request to approve a business's purchase, and its policy (purchasing.md §8). */
export type ApprovalSummaryView = Ok<
  '/v1/orgs/{orgId}/purchase-approvals',
  'get'
>['approvals'][number];
export type ApprovalView = Ok<'/v1/orgs/{orgId}/purchase-approvals/{approvalId}', 'get'>;
export type PurchasePolicyView = Ok<'/v1/orgs/{orgId}/purchase-policy', 'get'>;
/** TD-06: a business's purchase order, the buyer's numbered record (purchasing.md §9). */
export type PurchaseOrderSummaryView = Ok<
  '/v1/orgs/{orgId}/purchase-orders',
  'get'
>['purchaseOrders'][number];
export type PurchaseOrderView = Ok<'/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}', 'get'>;
/** The customer's payments and refunds, newest first, with what is held now (TF-UI-11). */
export type StatementView = Ok<'/v1/me/statement', 'get'>;
export type StatementLineView = StatementView['lines'][number];
