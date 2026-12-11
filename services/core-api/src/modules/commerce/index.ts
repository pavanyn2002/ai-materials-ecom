// Commerce public API, Wave 1: project materials orders (docs/design/materials-orders.md); Wave 2:
// offers, stock and the buy box (docs/design/offers.md). Other modules reach it only through what
// is exported here; checkout (R1-13) reserves, releases and sells stock through `stock`.
import { brand } from '@brand/config';
import type { ZodApp } from '@platform/http';
import type { KnownEvent } from '@platform/contracts';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import type { ApprovalGate } from '../customise';
import type { SettingsReader } from '../settings';
import { createBuyBox } from './buy-box';
import { createCart } from './cart';
import { createCartBuyers } from './cart-buyer';
import { needsEwayBill } from '../pricing';
import { createCheckoutPricing } from './checkout-pricing';
import type { MaterialsOrder as Order } from './schema';
import type { PartLine } from './receiving-rules';
import type { WarrantyHooks } from './returns';
import { createCheckouts } from './checkouts';
import { createExceptions } from './exceptions';
import { createFulfilment } from './fulfilment';
import { createReceiving } from './receiving';
import { createSpecApprovals } from './spec-approvals';
import { registerReceivingRoutes } from './routes-receiving';
import { registerOwnDeliveryRoutes } from './routes-own-delivery';
import { createOrderExceptions } from './order-exceptions';
import { registerFulfilmentRoutes } from './routes-fulfilment';
import { registerOrderExceptionRoutes } from './routes-order-exceptions';
import { createSiteFacts } from './site-facts';
import { createInsights } from './insights';
import { createProcurement } from './procurement';
import { createLocations } from './locations';
import { logisticsDelivery, type MarketplaceLogistics } from './logistics-port';
import { marketplaceViews } from './marketplace-dto';
import { createMaterialsList } from './materials-list';
import { createOffers } from './offers';
import { createOrders } from './orders';
import { unavailableCheckoutPayments } from './payments';
import {
  cityServiceArea,
  noSupplyChain,
  noTradeTiers,
  type CheckoutPayments,
  type CommercePorts,
  type DeliveryEstimates,
  type OrderInvoices,
  type OrderPayments,
  type ReleasedSale,
  type SellerMembers,
  type TradeCreditPayments,
  type SupplyChain,
  type TradePricing,
} from './ports';
import { createPriceList } from './price-list';
import { createCartPromotions, noPromotions, type CheckoutPromotions } from './promotions';
import { createReturns } from './returns';
import { createReturnSteps } from './return-steps';
import { withReturnedUnits } from './return-units';
import { registerReturnRoutes } from './routes-returns';
import { createSamples } from './samples';
import { registerAdminRoutes } from './routes-admin';
import { registerBuyBoxRoutes } from './routes-buy-box';
import { registerListRoutes } from './routes-list';
import { registerMarketplaceRoutes } from './routes-marketplace';
export { CHECKOUTS_PER_HOUR } from './routes-marketplace';
// FG-13 (buyer-extras.md DL13): a catalogue merge's offers.
export { moveOffersForMerge } from './offer-merge';
export {
  PAYMENT_RECEIPT_DOCUMENT,
  receiptVariables,
  type ReceiptFacts,
} from './payment-receipt-document';
export * as checkoutEditRules from './checkout-edit-rules';
export { CHECKOUT_EDITED } from './checkout-recovery';
import { registerOfferRoutes } from './routes-offers';
import { registerOrderRoutes } from './routes-orders';
import { registerInsightRoutes } from './routes-insights';
import { registerProcurementRoutes } from './routes-procurement';
import { registerSampleRoutes } from './routes-samples';
import { registerSellerOrderRoutes } from './routes-seller-orders';
import { registerSupplyRoutes } from './routes-supply';
import { createUpstream } from './upstream';
import { createSellerOrders } from './seller-orders';
import { createStock } from './stock';
import { createStockSyncs } from './stock-syncs';
import { createTransfers } from './transfers';
import { registerTransferRoutes } from './routes-transfers';
import { createRestock } from './restock';
import { registerRestockRoutes } from './routes-restock';
import { createWork } from './work';

export * from './rules';
export type { Returns, WarrantyHooks, WarrantyReturnRequest } from './returns';
export * from './checkout-rules';
export * from './offer-rules';
export * from './stock-rules';
export * from './offer-csv';
export * from './prior-price-rules';
export type * from './ports';
export { cityServiceArea } from './ports';
export {
  commerceLocations,
  commerceOfferPrices,
  commercePriceItems,
  commerceStockMovements,
  commerceStockReservations,
  commerceStockSyncs,
  materialsListItems,
  materialsOrderClaims,
  materialsOrders,
  type Location,
  type MaterialsOrder,
  type Movement,
  type Offer,
  type Reservation,
  type StockSync,
} from './schema';
export {
  commerceCartBuyers,
  commerceCartCoupons,
  commerceCartLines,
  commerceSharedCarts,
  commerceSharedCartTakes,
  commerceCheckouts,
  commerceOrderNotes,
  commerceReturns,
  type CartLine,
  type Checkout,
  type CheckoutBuyer,
  type DeliveryContact,
  type Return,
} from './schema-marketplace';
export {
  commerceCartSamples,
  commerceSampleOffers,
  commerceSampleRefunds,
  type SampleOffer,
  type SampleRefund,
} from './schema-samples';
export {
  commerceRfqBids,
  commerceRfqLines,
  commerceRfqLineSources,
  commerceRfqs,
  type Rfq,
  type RfqBid,
  type RfqLine,
  type RfqLineSource,
} from './schema-rfqs';
export * from './rfq-rules';
export * from './rfq-comparison-rules';
export { createRfqs, rfqSiteOwner, type Rfqs } from './rfqs';
export {
  commerceBoqCorrections,
  commerceBoqImports,
  commerceCartSources,
  type BoqCorrectionRow,
  type BoqImport,
  type CartSource,
} from './schema-boqs';
export * from './boq-source-rules';
// Purchasing ownership (docs/design/purchasing.md): a business's procurement contexts (P2).
export {
  commerceProcurementContexts,
  PROCUREMENT_CONTEXT_KINDS,
  PROCUREMENT_CONTEXT_STATUSES,
  type ProcurementContext,
} from './schema-procurement';
// Need-by schedules (docs/design/need-by.md, TD-23): the pure rules, and the dates, their
// history and alerts.
export {
  alertMoves,
  alertStart,
  judgeRow,
  needByProblem,
  resolutionOf,
  SCHEDULE_BUFFERS,
  stateOf,
  workingDaysBefore,
  workingDaysBetween,
  workingOf,
  type LeadTime,
  type ScheduleRisk,
} from './schedule-rules';
export {
  commerceBoqSchedules,
  commerceNeedDates,
  commerceScheduleAlerts,
  commerceScheduleChanges,
  type BoqSchedule,
  type NeedDate,
  type ScheduleAlert,
  type ScheduleChange,
} from './schema-schedules';
// A business's saved purchases, handed from a preparer to one who places them (purchasing.md §7).
export {
  commerceSavedPurchaseRevisions,
  commerceSavedPurchases,
  type SavedPurchase,
  type SavedPurchaseRevision,
} from './schema-saved-purchases';
export * from './saved-purchase-rules';
// A business's purchase approvals: its policy and the requests to approve (purchasing.md §8).
export {
  commercePurchaseApprovals,
  commercePurchasePolicies,
  type PurchaseApproval,
  type PurchasePolicy,
} from './schema-purchase-approvals';
export * from './purchase-approval-rules';
// A business's purchase orders: the buyer's numbered record over a seller order (purchasing.md §9).
export {
  commercePurchaseOrderAcknowledgments,
  commercePurchaseOrderRevisions,
  commercePurchaseOrders,
  commercePurchaseOrderSeries,
  type PurchaseOrder,
  type PurchaseOrderAcknowledgment,
  type PurchaseOrderRevision,
} from './schema-purchase-orders';
export * from './purchase-order-rules';
// A business's own suppliers, rate agreements and call-offs (docs/design/rate-agreements.md).
export {
  commerceCallOffs,
  commerceRateAgreements,
  commerceRateAgreementVersions,
  commerceSupplierLinks,
  type CallOff,
  type RateAgreement,
  type RateAgreementVersion,
  type SupplierLink,
} from './schema-rate-agreements';
export * from './rate-agreement-rules';
// A business's budgets per site and category, their commitments and overspends (purchasing.md §10).
export {
  commerceBudgetCommitments,
  commerceBudgetOverspends,
  commerceBudgetPolicies,
  commerceBudgets,
  commerceBudgetVersions,
  type Budget,
  type BudgetCommitment,
  type BudgetOverspend,
  type BudgetPolicyRow,
  type BudgetVersion,
} from './schema-budgets';
export * from './budget-rules';
export * from './budget-policy-rules';
// TD-11 (returns.md): returns in parts, credits, the supplier's answer, refund retries.
export * from './return-rules';
export * from './returns-settings';
export { returnedUnitsOf } from './return-units';
export type { ReturnSteps } from './return-steps';
export * from './budget-settings';
export { createBudgetLedger, noBudgetReceipts, type BudgetReceipts } from './budget-ledger';
export { createBudgetPolicies, type BudgetPolicyInForce } from './budget-policies';
// Checkout recovery (docs/design/marketplace-orders.md §11; plan TD-07).
export { commerceCheckoutRecoveries, type CheckoutRecovery } from './schema-checkout-recovery';
export * from './checkout-recovery-rules';
export * from './checkout-recovery-settings';
// Supplier fulfilment: a site's facts, an order's frozen freight, extras and exceptions
// (supplier-fulfilment.md).
export {
  commerceOrderExceptionActions,
  commerceOrderExceptions,
  commerceOrderExtras,
  commerceOrderFulfilment,
  commerceSiteFacts,
  type OrderExceptionRow,
  type OrderExtra,
  type OrderFulfilment,
  type SiteFactsRow,
} from './schema-fulfilment';
// Its rules under one name: several of their words (a resolution, a next step) are common ones.
export * as fulfilmentRules from './fulfilment-rules';
// Goods receiving (goods-receiving.md; TD-10): parts, receipts, inspections, specification approvals.
export {
  commerceGoodsReceipts,
  commerceOrderDispatches,
  commerceOrderReceiving,
  commerceReceiptInspections,
  commerceSpecApprovals,
  type GoodsReceipt,
  type OrderDispatch,
  type ReceiptInspection,
  type SpecApproval,
} from './schema-receiving';
export * as receivingRules from './receiving-rules';
// FG-12 (money-edges.md M1, M4): part releases and debit notes' shares.
export * as moneyEdgeRules from './money-edge-rules';
// Vehicle suitability, store pickup and proof of handover (handover.md; TD-19).
export {
  commerceHandoverDisputes,
  commerceHandoverMedia,
  commerceHandovers,
  commercePickupBookings,
  type Handover,
  type HandoverDispute,
  type PickupBooking,
} from './schema-handovers';
export * as vehicleRules from './vehicle-rules';
export * as handoverRules from './handover-rules';
// A supplier's own delivery: its code and each part's challan (own-delivery.md; FG-14).
export {
  commerceDeliveryChallans,
  commerceDeliveryCodes,
  type DeliveryChallan,
  type DeliveryCode,
} from './schema-own-delivery';
export * as deliveryCodeRules from './delivery-code-rules';
export * as challanRules from './challan-rules';
export { challanHtml, DELIVERY_CHALLAN_DOCUMENT } from './challan-document';
export type { OwnDeliveries } from './own-deliveries';
// Buyer payment and supplier payout visibility, and the check against Payments (TD-12).
export {
  commerceOrderBalances,
  commercePaymentChecks,
  commercePayoutRecoveries,
  commerceOrderPartReleases,
  type OrderBalance,
  type PaymentCheckRow,
  type PayoutRecovery,
} from './schema-payments';
// A deposit at checkout and the balance later (TD-16, partial-payments.md).
export * as depositRules from './deposit-rules';
// FG-05: a price increase after invoicing and its debit note (gst-documents.md §3).
export * as debitNoteRules from './debit-note-rules';
export { depositSettings } from './deposit-settings';
export * as paymentStatusRules from './payment-status-rules';
export * as paymentCheckRules from './payment-check-rules';
export { paymentSettings } from './payment-settings';
export * as checkoutTransferRules from './checkout-transfer-rules';
export { checkoutTransferSettings } from './checkout-transfer-settings';
export type { PaymentVisibility } from './payment-visibility';
export type { PayoutRecoveries } from './payout-recoveries';
// Invoice, purchase order and receipt matching, and reviewed extraction (TD-15).
export {
  commerceDocumentExtractions,
  commerceInvoiceMatches,
  commerceMatchOverrides,
  commerceSupplierDocuments,
  type InvoiceMatchRow,
  type MatchOverride,
  type SupplierDocument,
} from './schema-matching';
export * as invoiceMatchRules from './invoice-match-rules';
export * as supplierDocumentRules from './supplier-document-rules';
export { matchingSettings } from './matching-settings';
export {
  SUPPLIER_DOCUMENT_EXTRACT_PROMPT,
  type SupplierDocumentInput,
} from './supplier-document-prompt';
export type { InvoiceMatching } from './invoice-matching';
// Supplier statements, performance and distribution (TD-18).
export {
  commercePerformanceCorrections,
  commerceSupplierAccountEntries,
  commerceSupplierAccountOrders,
} from './schema-supplier-account';
export { supplierStatementSettings } from './supplier-statement-settings';
export * as supplierAccountRules from './supplier-account-rules';
export * as supplierPerformanceRules from './supplier-performance-rules';
export * as supplierDistributionRules from './supplier-distribution';
// Grounded assistance (grounded-assistance.md; TD-20): substitutions on BOQ rows, notes over
// records, their settings and prompts.
export { commerceBoqSubstitutions, type BoqSubstitution } from './schema-substitutions';
export * as groundedRules from './grounded-rules';
export * as substitutionRules from './substitution-rules';
export { comparisonFacts } from './offer-explanations';
export { assistSettings } from './assist-settings';
export {
  EXCEPTION_SUMMARY_PROMPT,
  OFFER_EXPLANATION_PROMPT,
  SUBSTITUTION_NOTE_PROMPT,
} from './note-prompts';
export { exceptionFacts } from './exception-facts';
// Voice order drafts and support answers (voice-support.md; TD-25).
export { commerceVoiceConfirmations, type VoiceConfirmation } from './schema-voice';
export * as voiceRules from './voice-rules';
export * as voiceEval from './voice-eval';
export * as supportFactRules from './support-facts';
export { voiceSettings } from './voice-settings';
export {
  FORBIDDEN_IN_ANSWERS,
  SUPPORT_ANSWER_PROMPT,
  VOICE_ORDER_DRAFT_PROMPT,
} from './voice-prompts';
export type { Voice, VoiceCaller } from './voice';
export type { SupplierDocuments } from './supplier-documents';
// A business's site stock (site-inventory.md; TD-26): balances, movements, transfers, custodians.
export {
  commerceSiteCustodians,
  commerceSiteStock,
  commerceSiteStockMovements,
  commerceSiteStockTransfers,
  type SiteCustodian,
  type SiteStock,
  type SiteStockMovement,
  type SiteStockTransfer,
} from './schema-site-stock';
export * as siteStockRules from './site-stock-rules';
export type { SiteStockKeeping } from './site-stock';
// Off-platform purchases (off-platform-purchases.md; FG-23): outside suppliers, their orders,
// receipts, the match and payments recorded.
export {
  commerceOutsideMatchOverrides,
  commerceOutsidePayments,
  commerceOutsidePoSeries,
  commerceOutsidePurchaseOrders,
  commerceOutsideReceipts,
  commerceOutsideSuppliers,
  type OutsidePayment,
  type OutsidePurchaseOrder,
  type OutsideReceipt,
  type OutsideSupplier,
} from './schema-outside-purchases';
export * as outsidePurchaseRules from './outside-purchase-rules';
export { outsidePurchaseSettings } from './outside-purchase-settings';
// GSTR-2B reconciliation (gstr2b-reconciliation.md; FG-29): imports, their documents, follow-ups.
export {
  commerceGstr2bEntries,
  commerceGstr2bFollowUps,
  commerceGstr2bImports,
} from './schema-gstr2b';
export { gstr2bSettings } from './gstr2b-settings';
export * as gstr2bRules from './gstr2b-rules';
export * as gstr2bParse from './gstr2b-parse';
// Branch stock transfers between a supplier's own addresses (branch-transfers.md; TD-21).
export { commerceStockTransfers, type StockTransfer } from './schema-transfers';
export * as transferRules from './transfer-rules';
export type { Transfers, TransferTerms } from './transfers';
// Restock suggestions and draft purchases (restock-suggestions.md; TD-22).
export { commerceRestockDrafts, type RestockDraft } from './schema-restock';
export * as restockRules from './restock-rules';
export type { Restock, RestockSettings } from './restock';
// Supplier-funded buyer credit (supplier-credit.md; TD-17).
export {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
  commerceSupplierCreditMovements,
  commerceSupplierCreditOverLimits,
  commerceSupplierCreditPayments,
  commerceSupplierCreditSuppliers,
  type CreditAccount,
  type CreditEntry,
  type CreditOverLimit,
  type CreditPayment,
} from './schema-supplier-credit';
export * as supplierCreditRules from './supplier-credit-rules';
export * as supplierCreditBookRules from './supplier-credit-book-rules';
export * as supplierCreditCheckoutRules from './supplier-credit-checkout';
export * as msmePaymentRules from './msme-payment-rules';
export { msmePaymentSettings } from './msme-payment-settings';
export { supplierCreditSettings } from './supplier-credit-settings';
export type { SupplierCredit } from './supplier-credit';
export type { Handovers } from './handovers';
export type { Vehicles } from './vehicles';
// Shared transport, a pilot (shared-transport.md; TD-24).
export {
  commerceSharedTransportSuppliers,
  commerceSharedTripStops,
  commerceSharedTrips,
  type SharedTransportSupplier,
  type SharedTrip,
  type SharedTripStop,
} from './schema-shared-transport';
export * as sharedTransportRules from './shared-transport-rules';
// Buyer-chosen transport (TD-30, buyer-transport.md): the ways a seller offers, a buyer's choice.
export * as transportRules from './transport-rules';
export {
  commerceOrderTransport,
  commerceTransportCards,
  commerceTransportChanges,
  type OrderTransport,
  type TransportCardRow,
  type TransportChange,
} from './schema-transport';
// Supplier price levels (price-levels.md; TD-28).
export { commercePriceLadders, type PriceLadder } from './schema-price-levels';
export * as priceLevelRules from './price-level-rules';
// Whole-BOQ supplier ranking (boq-ranking.md; TD-29).
export * as boqRankingRules from './boq-ranking-rules';
export type { BoqRanking } from './boq-ranking';
// Proof of material authenticity (material-proof.md; TP-06).
export * as materialProofRules from './material-proof-rules';
export {
  commerceCertificateChecks,
  commerceMaterialCertificates,
  type CertificateCheck,
  type MaterialCertificate,
} from './schema-material-proof';
// Price watch (price-watch.md; TP-07).
export * as priceWatchRules from './price-watch-rules';
export * as priceTermRules from './price-term-rules';
export {
  commercePriceAlerts,
  commercePriceTerms,
  commercePriceWatches,
  type PriceAlert,
  type PriceTerm,
  type PriceWatch,
} from './schema-price-watch';
export { commerceOrderDebitNotes, type OrderDebitNote } from './schema-debit-notes';
export type { OrderDebitNotes } from './order-debit-notes';
export type { PriceLevels } from './price-levels';
export type { SharedTransport } from './shared-transport';
export type { Transport } from './transport';
export { receivingDispute, type Receiving } from './receiving';
// Trade buying extras (docs/design/trade-extras.md): reorders, statements and store pickup.
export { commerceReorders, type Reorder } from './schema-reorders';
export * from './reorder-rules';
export * from './statement-rules';
export {
  STATEMENT_SHIPPED,
  statementHtml,
  statementVariables,
  TRADE_STATEMENT_DOCUMENT,
} from './statement-document';
export type { StatementTemplate, TradeStatement } from './statements';
// The settings that replaced Commerce's constants (docs/design/configuration.md §10 S1, S3).
export * from './settings';
export * from './city-settings';
export {
  checkCode as checkPickupCode,
  COUNTER_PICKUP_STATES,
  counterPickupState,
  counterPickupView,
  issueCode as issuePickupCode,
  mayReissue,
  type CounterPickupFacts,
  type CounterPickupState,
} from './pickup-rules';
export * from './boq-rules';
export { BOQ_MATCH_PROMPT, type BoqForAi } from './boq-prompt';
export { BOQ_PDF_EXTRACT_PROMPT, type BoqPdfInput } from './boq-pdf-prompt';
export { createBoqs, noBoqPorts, type BoqPorts, type BoqTemplate, type Boqs } from './boqs';
export * from './sample-rules';
export * from './installation-rules';
export {
  createInstallations,
  noInstallations,
  type InstallationJob,
  type InstallationPorts,
  type PricedInstallationQuote,
} from './installations';
export { commerceCartInstallations } from './schema-installations';
export {
  commerceOfferSignalsDaily,
  commerceProductSignalsDaily,
  commerceStockoutMisses,
} from './schema-insights';
export {
  orderBreakdownWire,
  paymentsCheckout,
  paymentsOrderInvoices,
  unavailableCheckoutPayments,
  unavailableOrderInvoices,
} from './payments';
export { noTradeTiers } from './ports';
export {
  createCartPromotions,
  noPromotions,
  type CartPromotions,
  type CheckoutPromotions,
} from './promotions';
import type { Transcription } from '@platform/ai';
import type { AiDrafts } from '../ai';
import type { GstServices } from '../gst';
import { createBoqs, type BoqPorts } from './boqs';
import { registerBoqRoutes } from './routes-boqs';
import { createBoqSubstitutions } from './boq-substitutions';
import { createOfferExplanations } from './offer-explanations';
import { registerOfferExplanationRoutes } from './routes-offer-explanations';
import { registerSubstitutionRoutes } from './routes-substitutions';
import { registerVoiceRoutes } from './routes-voice';
import { createVoice } from './voice';
import { createProcurementContexts } from './procurement-contexts';
import { registerProcurementContextRoutes } from './routes-procurement-contexts';
import { createScheduleJudge } from './schedule-judge';
import { createScheduleSweep } from './schedule-sweep';
import { createSchedules } from './schedules';
import { registerScheduleRoutes } from './routes-schedules';
import { registerSharedCartRoutes } from './routes-shared-carts';
import { registerRfqRoutes } from './routes-rfqs';
import { createInstallations, type InstallationPorts } from './installations';
import { createRfqs, rfqCheckoutHooks } from './rfqs';
import { createBoqRfqs } from './rfq-boq';
import { createRfqComparison } from './rfq-comparison';
import { REFUND_DAYS, SAMPLES_PER_ORDER } from './settings';
import { createSharedCarts } from './shared-carts';
import { createSavedPurchases } from './saved-purchases';
import { registerSavedPurchaseRoutes } from './routes-saved-purchases';
import { createPurchaseApprovals, type PurchaseMembers } from './purchase-approvals';
import { registerPurchaseApprovalRoutes } from './routes-purchase-approvals';
import { createPurchaseOrders } from './purchase-orders';
import { createOrderSearch } from './order-search';
import { registerOrderSearchRoutes } from './routes-order-search';
import { createBudgetLedger, receivingBudgetReceipts, type BudgetReceipts } from './budget-ledger';
import { createBudgetPolicies } from './budget-policies';
import { createBudgets } from './budgets';
import { registerBudgetRoutes } from './routes-budgets';
import { registerPurchaseOrderRoutes } from './routes-purchase-orders';
import { callOffCheckoutHooks } from './call-off-hooks';
import { createCallOffs } from './call-offs';
import { createRateAgreements, type RateAgreements } from './rate-agreements';
import { registerRateAgreementRoutes } from './routes-rate-agreements';
import { createSupplierLinks } from './supplier-links';
import { createCheckoutRecovery, createRecoveryCases } from './checkout-recovery';
import { createCheckoutTransfers } from './checkout-transfer';
import { assertBalancePaid } from './balance-gate';
import { createOrderBalances } from './order-balances';
import { createOrderDebitNotes } from './order-debit-notes';
import { registerDebitNoteRoutes } from './routes-debit-notes';
import { createSupplierCredit } from './supplier-credit';
import { registerSupplierCreditRoutes } from './routes-supplier-credit';
import { registerDepositRoutes } from './routes-deposit';
import { registerCheckoutRecoveryRoutes } from './routes-checkout-recovery';
import { createBuyerExtras } from './buyer-extras';
import { registerDirectLeftoverRoutes } from './routes-buyer-extras';
import { registerCheckoutTransferRoutes } from './routes-checkout-transfer';
import { createCheckoutLabels } from './checkout-labels';
import { createCounterPickups } from './counter-pickups';
import { createOwnDeliveries } from './own-deliveries';
import { createHandovers } from './handovers';
import { createInvoiceMatching } from './invoice-matching';
import { eachThenRaise } from './invoice-match-rules';
import { assertMatchResolvable } from './invoice-match-hold';
import { registerMatchingRoutes } from './routes-matching';
import { createSupplierDocuments } from './supplier-documents';
import { createSiteStock } from './site-stock';
import { createOutsidePurchases } from './outside-purchases';
import { createOutsideReceipts } from './outside-receipts';
import { createOutsideSettlement } from './outside-settlement';
import { createOutsideSuppliers } from './outside-suppliers';
import { registerOutsidePurchaseRoutes } from './routes-outside-purchases';
import { createGstr2b } from './gstr2b';
import { registerGstr2bRoutes } from './routes-gstr2b';
import { createSiteStockFeed } from './site-stock-feed';
import { createSiteStockLedger } from './site-stock-ledger';
import { createSiteStockReads } from './site-stock-reads';
import { registerSiteStockRoutes } from './routes-site-stock';
import { registerHandoverRoutes } from './routes-handovers';
import { createPaymentVisibility } from './payment-visibility';
import { createPayoutRecoveries } from './payout-recoveries';
import { createPartReleases } from './part-releases';
import { registerSupplierStatementRoutes } from './routes-supplier-statements';
import { createSupplierAccount } from './supplier-account';
import { createSupplierDistribution } from './supplier-distribution';
import { createSupplierPerformance } from './supplier-performance';
import { registerPaymentRoutes } from './routes-payments';
import { createVehicles } from './vehicles';
import { createSharedTransport } from './shared-transport';
import { registerSharedTransportRoutes } from './routes-shared-transport';
import { createTransport } from './transport';
import { registerTransportRoutes } from './routes-transport';
import { createPriceLevels } from './price-levels';
import { registerPriceLevelRoutes } from './routes-price-levels';
import { createBoqRanking } from './boq-ranking';
import { registerBoqRankingRoutes } from './routes-boq-ranking';
import { createMaterialProof } from './material-proof';
import { registerMaterialProofRoutes } from './routes-material-proof';
import { createPriceWatch } from './price-watch';
import { registerPriceWatchRoutes } from './routes-price-watch';
import { createReorders } from './reorders';
import { registerTradeRoutes } from './routes-trade';
import {
  createTradeStatements,
  type RequestStatementPdf,
  type StatementTemplate,
} from './statements';
export { logisticsDelivery, offerLeadDays, type MarketplaceLogistics } from './logistics-port';
export { payAgainTerms, reservationRef } from './checkouts';
export { orderRefund, wantedDates, type Spend } from './procurement';
// Seller analytics' pure rules (docs/design/seller-analytics.md).
export * as insightRules from './insights-rules';
export type { BuyerNotice, CartBuyer, CartBuyers } from './cart-buyer';
export type { BuyBoxOffer, BuyBoxQuery, BuyBoxService } from './buy-box';
export type { AdjustOutcome, CounterMove, ReserveInput, Stock } from './stock';
export {
  failureCode,
  firstFailure,
  type ConnectorSync,
  type RunFailure,
  type StockSyncs,
} from './stock-syncs';
// The seller's counter (seller-pos.md §6): a line's description and whether an offer sells online.
export { describe as describeLine } from './orders';
export { onSale } from './schema';
// The seller API's partial changes (seller-api.md K5).
export {
  termsOfOffer,
  type CountWrite,
  type OfferPatch,
  type SaveResult,
  type StaleTerm,
} from './offers';
// The part in a person's data rights (docs/design/data-rights.md §6).
export { commercePersonalData, customerShipmentReferences } from './personal-data';

export interface CommerceDeps {
  db: Db;
  clock: Clock;
  /** Checkouts a buyer may start an hour (R1-62 SHOP-4); `CHECKOUTS_PER_HOUR` unset. */
  checkoutsPerHour?: number | undefined;
  /** Approval policies (adaptability.md §6.2); none gate a decision when not given. */
  approvals?: ApprovalGate | undefined;
  /** The settings that replaced Commerce's constants (configuration.md §10 S1). */
  settings: SettingsReader;
  ports: CommercePorts;
  payments: OrderPayments;
  invoices: OrderInvoices;
  /** Logistics (R1-09, offers.md §6); until it lands a location delivers within its city. */
  delivery?: DeliveryEstimates | undefined;
  /** Checkouts' split intents, returns' refunds and freight releases (marketplace-orders.md §6). */
  checkout?: CheckoutPayments | undefined;
  /** Seller orders' quotes and shipments (marketplace-orders.md §6); unset answers 503. */
  logistics?: MarketplaceLogistics | undefined;
  /** Trade accounts' buyers and tier discounts (trade-accounts.md §6); none when unset. */
  trade?: TradePricing | undefined;
  /** Brands' authorisations and distributors' B2B lists (supply-chain.md §6); none when unset. */
  supply?: SupplyChain | undefined;
  /** Pricing's promotions (promotions.md §4, §5); none apply when unset. */
  promotions?: CheckoutPromotions | undefined;
  /** Growth hears of each seller order paid out, in the release's transaction (growth.md G2). */
  onReleased?: ((tx: Tx, sale: ReleasedSale) => Promise<void>) | undefined;
  /**
   * Aftersales hears of each order delivered and each return refunded, in that transaction
   * (warranties.md W1, W5): it registers the lines' warranties and voids lines returned in full.
   */
  warranties?: WarrantyHooks | undefined;
  /** GST services' e-way bills for sellers' own deliveries (gst-services.md); unset answers 503. */
  ewayBills?: Pick<GstServices, 'generateEwayBill'> | undefined;
  /**
   * Identity's members of sellers' organisations (samples.md S9): a member's sample fee is never
   * refunded. Unset, no fee is asked for (the check cannot be made). Also a business's reorders'
   * customers (trade-extras.md E3): unset, those reorders wait.
   */
  sellerMembers?: SellerMembers | undefined;
  /**
   * Identity's active members of a buying business with their roles (purchasing.md P12): asked
   * when a purchase its policy wants approved is placed. Unset, such a purchase answers 503.
   */
  purchaseMembers?: PurchaseMembers | undefined;
  /** Catalogue's packages and Projects' quick jobs for installations (installation.md §6). */
  installations?: InstallationPorts | undefined;
  /** Catalogue's candidates, Templates' and Boards' reads for BOQ imports (boq.md §6). */
  boq?: BoqPorts | undefined;
  /** The AI gateway for the BOQ import's assist (boq.md §5.5); unset answers `disabled`. */
  ai?: AiDrafts | undefined;
  /** Speech to text for voice order drafts (voice-support.md §2.1); unset, people type. */
  transcription?: Transcription | undefined;
  /** core-api's hash key: store pickup codes' digests (trade-extras.md E4); unset answers 503. */
  pickupCodeKey?: string | undefined;
  /** Media's document pipeline for trade statements' PDFs (E2); unset answers 503. */
  requestStatementPdf?: RequestStatementPdf | undefined;
  /** Customise: the trade statement's template in force (adaptability.md §6.4, R3-30). */
  statementTemplate?: StatementTemplate | undefined;
  /**
   * Media's document pipeline for a payment receipt's PDF, the buyer's own (buyer-extras.md
   * DL6, FG-13); unset answers 503.
   */
  requestReceiptPdf?:
    ((html: string, userId: string, requestedBy: string, tx: Tx) => Promise<string>) | undefined;
  /** Financing's trade credit lines paying checkouts (trade-credit.md §6); none when unset. */
  tradeCredit?: TradeCreditPayments | undefined;
  /**
   * What budgets read as received (purchasing.md B4); unset, TD-10's goods receiving (its line
   * totals). A test may give its own.
   */
  budgetReceipts?: BudgetReceipts | undefined;
}

const LOGISTICS_EVENTS = new Set([
  'logistics.shipment.picked_up.v1',
  'logistics.shipment.delivered.v1',
  'logistics.shipment.returned.v1',
]);

/** Commerce's services, wired once: the app's routes and the server's jobs share their shape. */
export function createCommerce(deps: CommerceDeps) {
  const checkoutPayments = deps.checkout ?? unavailableCheckoutPayments();
  const priceList = createPriceList(deps);
  const list = createMaterialsList(deps);
  // Supply-chain roles (docs/design/supply-chain.md): restricted lines and B2B prices.
  const supply = deps.supply ?? noSupplyChain;
  // TD-16 (partial-payments.md D8): set once the balances exist (they need the orders' store).
  const balancePayments = { end: (_orderId: string): Promise<void> => Promise.resolve() };
  // FG-05 (gst-documents.md §3.2): an increase's open payment is closed before a cancel refund.
  const debitPayments = { end: (_orderId: string): Promise<void> => Promise.resolve() };
  // TD-17 (supplier-credit.md D8): set once the supplier credit book exists, as the balances are.
  const creditDelivered = { run: (_tx: Tx, _order: Order): Promise<void> => Promise.resolve() };
  const orders = createOrders({
    ...deps,
    priceList,
    list,
    checkoutPayments,
    supply,
    beforeCancelRefund: async (orderId) => {
      await balancePayments.end(orderId);
      await debitPayments.end(orderId);
    },
  });
  // Samples (docs/design/samples.md): sample offers, the sample box, the fee refunded.
  const samples = createSamples({ ...deps, payments: checkoutPayments });
  // Sample and specification approvals (goods-receiving.md R9, TD-10): asked before goods leave.
  const specApprovals = createSpecApprovals({ ...deps, store: orders.store });
  // Proof of material authenticity (material-proof.md, TP-06): certificates, checks, the gate.
  const materialProof = createMaterialProof({ ...deps, supply, store: orders.store });
  /** Before goods leave: the buyer's approvals (R9), then the category's certificates (P4). */
  const leaveGate = async (order: Order, part: readonly PartLine[] | null) => {
    await specApprovals.gate(order, part);
    await materialProof.gate(order, part);
  };
  const work = createWork({
    ...deps,
    orders,
    checkout: checkoutPayments,
    onDelivered: async (tx, order) => {
      await samples.onDelivered(tx, order);
      await deps.warranties?.delivered(tx, order);
      // supplier-credit.md D8: an order on credit falls due its terms after this day.
      await creditDelivered.run(tx, order);
    },
    beforeDispatch: (order) => leaveGate(order, null),
    // An order sent in parts is delivered part by part (goods-receiving.md R1).
    beforeDeliver: (order) => receiving.assertWhole(order),
  });
  const stock = createStock(deps);
  const locations = createLocations(deps);
  // Connector runs (offers.md §3.1, TD-08a): the file sync's here, the API's, Tally's and the
  // counter's through their modules' ports.
  const stockSyncs = createStockSyncs(deps);
  const offers = createOffers({ ...deps, locations, stock, syncs: stockSyncs });
  // Branch stock transfers (branch-transfers.md, TD-21): between the seller's own addresses.
  const transfers = createTransfers({ ...deps, stock });
  // Restock suggestions and draft purchases (restock-suggestions.md, TD-22): read, never bought.
  const restock = createRestock(deps);
  const delivery =
    deps.delivery ?? (deps.logistics ? logisticsDelivery(deps.logistics) : cityServiceArea);
  const buyBox = createBuyBox({ ...deps, priceList, delivery });
  // Marketplace orders (docs/design/marketplace-orders.md).
  const cart = createCart({ ...deps, buyBox });
  const trade = deps.trade ?? noTradeTiers;
  // Trade accounts (docs/design/trade-accounts.md): whom a cart is bought for.
  const buyers = createCartBuyers({ ...deps, trade });
  // Supplier fulfilment (docs/design/supplier-fulfilment.md, TD-09): a site's own facts for the
  // freight, each order's frozen explanation and progress, and the exceptions Ops own, found on
  // Ops' derived board (marketplace-operations.md §4.1) or reported by the supplier.
  const siteFacts = createSiteFacts(deps);
  const exceptions = createExceptions({ ...deps, logistics: deps.logistics });
  const orderExceptions = createOrderExceptions({
    ...deps,
    store: orders.store,
    derived: exceptions,
    // goods-receiving.md R10: a shortage or hold Ops closed frees the money at once.
    onResolved: (row) => receiving.sync(row.orderId),
    // invoice-matching.md M12: a match's exception is not closed by hand over a blocking finding.
    beforeResolve: assertMatchResolvable,
  });
  const fulfilment = createFulfilment({
    ...deps,
    store: orders.store,
    exceptions: orderExceptions,
  });
  // Vehicle suitability, store pickup and proof of handover (docs/design/handover.md, TD-19).
  const vehicles = createVehicles({
    ...deps,
    store: orders.store,
    logistics: deps.logistics,
    fulfilment,
    // buyer-transport.md T13: a truck the buyer chose is the vehicle checked before it leaves.
    chosenVehicle: (orderId) => transport.chosenVehicle(orderId),
  });
  // Buyer-chosen transport (docs/design/buyer-transport.md, TD-30): sellers' cards, the way
  // chosen per order and the asks to change it; a consignment's load is TD-19's.
  const transport = createTransport({
    ...deps,
    store: orders.store,
    loadFor: (items) => vehicles.loadFor(items),
  });
  const handovers = createHandovers({ ...deps, store: orders.store, exceptions: orderExceptions });
  // Goods receiving (goods-receiving.md, TD-10): parts, the buying side's receipts by line,
  // inspection of held goods, shortages to Ops and the supplier's money held meanwhile.
  // A call-off's moves with its checkout and orders (rate-agreements.md A6, A7).
  const callOffHooks = callOffCheckoutHooks({ clock: deps.clock, store: orders.store });
  // A business's site stock (site-inventory.md, TD-26): fed in receiving's and returns'
  // transactions, reading receiving's state on the caller's transaction.
  const siteStockLedger = createSiteStockLedger(deps);
  const siteStockFeed = createSiteStockFeed({
    ...deps,
    ledger: siteStockLedger,
    receiving: { stateOf: (order, exec) => receiving.stateOf(order, exec) },
  });
  const receiving = createReceiving({
    ...deps,
    // site-inventory.md S3: what a site accepted enters its stock, once.
    onAccepted: (tx, order, actor) => siteStockFeed.syncOrder(tx, order, actor),
    store: orders.store,
    work,
    exceptions: orderExceptions,
    // A part asks the same gate for its own lines (P4).
    specs: { ...specApprovals, gate: leaveGate },
    // A closed rest gives a call-off's units back to its agreement (batch 10 review M1).
    onRestClosed: (tx, order, lines) => callOffHooks.restClosed(tx, order, lines),
    // handover.md H1 (TD-19): each part's handover, in its delivering transaction.
    onPartDelivered: async (tx, order, part, actor, proof) => {
      await handovers.record(tx, {
        order,
        dispatchId: part.id,
        kind: 'delivery',
        handedByType: actor.type === 'staff' ? 'staff' : 'seller',
        handedBy: actor.id,
        receivedBy: proof.receivedBy,
        receiverRole: proof.receiverRole ?? 'site_staff',
        where: proof.where ?? null,
        photoIds: proof.photoIds,
        signatureMediaId: proof.signatureMediaId ?? null,
        codeVerified: proof.codeVerified ?? false,
        strict: true,
      });
    },
  });
  const siteStock = createSiteStock({
    ...deps,
    ledger: siteStockLedger,
    members: deps.purchaseMembers,
  });
  const siteStockReads = createSiteStockReads({ ...deps, receiving });
  // Shared transport, a pilot (docs/design/shared-transport.md, TD-24): one vehicle for several
  // opted-in suppliers' consignments to a site, its freight shared by a disclosed rule.
  const sharedTransport = createSharedTransport({
    ...deps,
    store: orders.store,
    logistics: deps.logistics,
    names: (orgIds) => deps.ports.names(orgIds),
  });
  // Supplier price levels (docs/design/price-levels.md, TD-28): a seller's own ladders by
  // quantity and by the buyer's spend with it, priced beside the trade price (L4).
  const priceLevels = createPriceLevels({ ...deps, store: orders.store });
  // Price watch and the price-variation term (price-watch.md, TP-07).
  const priceWatch = createPriceWatch({ ...deps, store: orders.store });
  const pricing = createCheckoutPricing({
    ...deps,
    priceList,
    logistics: deps.logistics,
    siteFacts: (addressId) => siteFacts.forSite(addressId),
    vehicleCheck: (input) => vehicles.forConsignment(input),
    sharedTransport,
    transport,
    priceLevels,
    trade,
    // Sellers' own promotions, taken off the lines first (seller-promotions.md S4).
    sellerDiscounts: deps.promotions?.evaluateSellers
      ? (input) => deps.promotions!.evaluateSellers!(input)
      : undefined,
    supply,
  });
  // Promotions (docs/design/promotions.md): the cart's coupon and what Pricing gives it.
  const promotions = createCartPromotions({
    ...deps,
    promotions: deps.promotions ?? noPromotions,
  });
  // Seller analytics (docs/design/seller-analytics.md): the storefront's counts and stock-outs.
  const insights = createInsights({ ...deps, buyBox, priceList });
  // The installation add-on (docs/design/installation.md): quick jobs bought with the goods.
  const installations = createInstallations(deps);
  // RFQs (docs/design/rfqs.md): they follow the checkouts that order them (R6).
  const rfqHooks = rfqCheckoutHooks({ clock: deps.clock, store: orders.store });
  // A business's sites and jobs it buys for (docs/design/purchasing.md P2, P6).
  const procurementContexts = createProcurementContexts(deps);
  // A business's approval policy and its requests (docs/design/purchasing.md §8): the one check
  // the take of a saved purchase and every checkout for the business ask.
  // A business's budgets (docs/design/purchasing.md §10): the ledger every approval and checkout
  // for a site writes to and is checked against, under the site's lock.
  // What was received comes from goods receiving's line totals (purchasing.md B4).
  // Each business's budget policy (§10.8): what its budgets count and how they are enforced.
  const budgetPolicies = createBudgetPolicies(deps);
  const budgetLedger = createBudgetLedger({
    ...deps,
    policies: budgetPolicies,
    // TD-11 (returns.md R8): what returns and credits gave back leaves the commitment, once.
    receipts: deps.budgetReceipts ?? withReturnedUnits(receivingBudgetReceipts(receiving)),
  });
  const purchaseApprovals = createPurchaseApprovals({
    ...deps,
    members: deps.purchaseMembers,
    budgets: budgetLedger,
  });
  const budgets = createBudgets({
    ...deps,
    ledger: budgetLedger,
    policies: purchaseApprovals,
    budgetPolicies,
  });
  // A business's purchase orders (docs/design/purchasing.md §9): the buyer's numbered record
  // over each seller order, told of the order's placement, payment, acceptance and cancellation.
  const purchaseOrders = createPurchaseOrders({ ...deps, store: orders.store });
  // A business's orders, searched (docs/design/purchasing.md §9.3): read only.
  const orderSearch = createOrderSearch(deps);
  // Checkout recovery (docs/design/marketplace-orders.md §11): the cases a late payment opens.
  const recoveryCases = createRecoveryCases({ ...deps, store: orders.store });
  // TD-16 (partial-payments.md): a deposit at checkout and each order's balance later.
  const balances = createOrderBalances({
    ...deps,
    store: orders.store,
    checkoutPayments,
    exceptions: orderExceptions,
  });
  balancePayments.end = (orderId) => balances.endPayment(orderId);
  // FG-05 (gst-documents.md §3): a price increase on an invoiced order, paid, then debit-noted.
  const debitNotes = createOrderDebitNotes({
    ...deps,
    store: orders.store,
    checkoutPayments,
    invoices: deps.invoices,
  });
  debitPayments.end = (orderId) => debitNotes.endPayment(orderId);
  // TD-17 (supplier-credit.md): a supplier's credit accounts, their entries, payments and reminders.
  const supplierCredit = createSupplierCredit({
    ...deps,
    store: orders.store,
    trade,
    names: (orgIds) => deps.ports.names(orgIds),
    // FG-03 (msme-payments.md MP1): the supplier's Udyam number, as its party gave it (CP3).
    udyamOf: async (orgId) => (await deps.ports.seller(orgId))?.udyamNumber ?? null,
  });
  creditDelivered.run = (tx, order) => supplierCredit.delivered(tx, order);
  const checkouts = createCheckouts({
    ...deps,
    supplierCredit,
    deposits: balances,
    callOffs: callOffHooks,
    contexts: procurementContexts,
    purchaseApprovals,
    budgets: budgetLedger,
    purchaseOrders,
    recovery: recoveryCases,
    fulfilment,
    vehicles,
    sharedTransport,
    transport,
    installations,
    rfqs: rfqHooks,
    store: orders.store,
    pricing,
    cart,
    buyers,
    stock,
    payments: checkoutPayments,
    promotions,
    onStockout: insights.missed,
    samples,
  });
  // TD-13 (material-bank-transfer.md): a checkout paid by the buyer's bank transfer.
  const checkoutTransfers = createCheckoutTransfers({
    ...deps,
    store: orders.store,
    checkouts,
    installations,
    checkoutPayments,
  });
  const rfqs = createRfqs({
    ...deps,
    store: orders.store,
    pricing,
    priceList,
    delivery,
    checkouts,
    hooks: rfqHooks,
    trade,
  });
  // TD-03 (docs/design/rfqs.md §10): RFQs from a BOQ's rows, compared row by row with landed cost.
  const boqRfqs = createBoqRfqs({ ...deps, contexts: procurementContexts, rfqs });
  const rfqComparison = createRfqComparison({ ...deps, pricing, rfqs });
  // A business's own suppliers, private quotations, rate agreements and call-offs
  // (docs/design/rate-agreements.md; TD-27).
  const callOffs = createCallOffs({
    ...deps,
    store: orders.store,
    hooks: callOffHooks,
    contexts: procurementContexts,
    pricing,
    trade,
    priceList,
    checkouts,
    approvals: purchaseApprovals,
    buyBox,
  });
  const agreementsOf: { current?: RateAgreements } = {};
  const supplierLinks = createSupplierLinks({
    ...deps,
    store: orders.store,
    priceList,
    names: deps.ports.names,
    onEnded: async (tx, link, side, actor) => {
      await agreementsOf.current!.endForLink(tx, link, side, actor);
      if (link.sellerOrgId) await rfqs.closePrivate(tx, link.buyerOrgId, link.sellerOrgId, actor);
    },
  });
  const rateAgreements = createRateAgreements({
    ...deps,
    store: orders.store,
    links: supplierLinks,
    contexts: procurementContexts,
    cancelDrafts: (tx, agreementId, actor) => callOffs.cancelDraftsOf(tx, agreementId, actor),
    closeSupersededApprovals: (tx, agreementId, version, actor) =>
      callOffs.closeSupersededApprovals(tx, agreementId, version, actor),
  });
  agreementsOf.current = rateAgreements;
  // BOQ imports (docs/design/boq.md): rows matched to variants, set in the cart (B5).
  const boqs = createBoqs({ ...deps, store: orders.store, cart, contexts: procurementContexts });
  // Whole-BOQ supplier ranking (docs/design/boq-ranking.md, TD-29): every seller for every line,
  // priced as the cart prices it, and the choice sent through the BOQ's own cart path.
  const boqRanking = createBoqRanking({
    ...deps,
    pricing,
    delivery,
    logistics: deps.logistics,
    boqs,
  });
  // Substitutes for a BOQ row and the buyer's approval of one (grounded-assistance.md §3.1).
  const boqSubstitutions = createBoqSubstitutions({
    ...deps,
    store: orders.store,
    cart,
    contexts: procurementContexts,
    buyBox,
  });
  // A note on an RFQ's comparison (grounded-assistance.md §3.2).
  const offerExplanations = createOfferExplanations({
    ...deps,
    rfqs,
    comparison: rfqComparison,
    names: (orgIds) => deps.ports.names(orgIds),
  });
  // Voice order drafts and support answers (voice-support.md, TD-25): the person's own cart
  // and orders only, read and set through the services their own routes use.
  const voice = createVoice({
    ...deps,
    buyBox,
    cart,
    checkouts,
    orders,
    names: (orgIds) => deps.ports.names(orgIds),
  });
  // Need-by schedules (docs/design/need-by.md, TD-23): order-by dates from the buy box's lead
  // times and Logistics' working calendar; the sweep's alerts to the business.
  const scheduleJudge = createScheduleJudge({
    ...deps,
    buyBox,
    holidaysFrom: deps.logistics
      ? (from: string) => deps.logistics!.settings.holidaysFrom(from)
      : undefined,
  });
  const schedules = createSchedules({ ...deps, store: orders.store, boqs, judge: scheduleJudge });
  const scheduleSweep = createScheduleSweep({
    ...deps,
    store: orders.store,
    judge: scheduleJudge,
  });
  const market = {
    ...deps,
    orders,
    work,
    stock,
    locations,
    checkouts,
    samples,
    logistics: deps.logistics,
  };
  const sellerOrders = createSellerOrders({
    ...market,
    purchaseOrders,
    callOffs: callOffHooks,
    recovery: recoveryCases,
    fulfilment,
    specGate: (order) => leaveGate(order, null),
    handovers,
    sharedTransport,
  });
  // FG-12 (money-edges.md M1): accepted goods paid out while a shortage keeps the rest held.
  const partReleases = createPartReleases({
    ...deps,
    store: orders.store,
    checkout: checkoutPayments,
    accepted: async (order) =>
      ((await receiving.lineTotals([order.id])).get(order.id) ?? []).map((l) => ({
        lineNo: l.lineNo,
        quantity: l.accepted,
      })),
    price: (order, asked, before, firstPart) => work.pricePart(order, asked, before, firstPart),
  });
  // TD-12 (payment-visibility.md Y8): what a supplier owes back for a return refunded too late.
  const recoveries = createPayoutRecoveries({
    ...deps,
    store: orders.store,
    // FG-12 (money-edges.md M2): the buyer refunded by the platform, the supplier set off.
    checkout: checkoutPayments,
    onSetOff: (tx, returnId, refundId) => returns.setOffOpened(tx, returnId, refundId),
  });
  const returns = createReturns({
    ...market,
    checkoutPayments,
    onPaidOut: (tx, order, row) => recoveries.open(tx, order, row).then(() => undefined),
    // goods-receiving.md R10: receiving's dispute gives way to a return's before its refund.
    // partial-payments.md D10 (TD-16): a return's or shortfall's refund waits for the balance.
    beforeOwnRefund: async (orderId) => {
      await assertBalancePaid(deps.db, await orders.store.get(orderId));
      return receiving.sync(orderId);
    },
    // TD-11 (returns.md): what each line received, Ops' exceptions, a call-off's units given back.
    receiving,
    exceptions: orderExceptions,
    onUnitsBack: (tx, order, units) => callOffHooks.restClosed(tx, order, units),
    // site-inventory.md S4: each return takes its own units out of the site's store, once.
    siteStock: siteStockFeed,
  });
  // TD-11 (returns.md R3, R6, R7): the supplier's answer and inspection, Ops' decisions.
  const returnSteps = createReturnSteps({ ...deps, orders, stock, returns });
  // TD-12 (payment-visibility.md): each order's payment and payout, and its check against Payments.
  const orderMoney = createPaymentVisibility({
    ...deps,
    store: orders.store,
    exceptions: orderExceptions,
    recoveries,
    receiving,
    returns,
    transfers: checkoutTransfers,
    balances,
    // TD-17: an order on the supplier's credit says what is owed and when, not a payment.
    credit: supplierCredit.accounts,
  });
  // TD-15 (invoice-matching.md): a supplier's own documents and each order's three-way match.
  const supplierDocuments = createSupplierDocuments({ ...deps, store: orders.store });
  // FG-23 (off-platform-purchases.md): purchases from suppliers outside the platform, approved,
  // committed to budgets, received into site stock, matched and paid as records.
  const outsideSuppliers = createOutsideSuppliers(deps);
  const outsidePurchases = createOutsidePurchases({
    ...deps,
    suppliers: outsideSuppliers,
    approvals: purchaseApprovals,
    budgets: budgetLedger,
  });
  const outsideReceipts = createOutsideReceipts({
    ...deps,
    orders: outsidePurchases,
    ledger: siteStockLedger,
  });
  const outsideSettlement = createOutsideSettlement({
    ...deps,
    orders: outsidePurchases,
    suppliers: outsideSuppliers,
    documents: supplierDocuments,
  });
  // FG-29 (gstr2b-reconciliation.md): a business's GSTR-2B against its purchase invoices.
  const gstr2b = createGstr2b({ ...deps, invoices: deps.invoices, trade: deps.trade });
  const matching = createInvoiceMatching({
    ...deps,
    store: orders.store,
    exceptions: orderExceptions,
    receiving,
  });
  // TD-18 (supplier-statements.md): the supplier's account, its figures and its distribution.
  // TD-17 (supplier-credit.md §12): its credit book is a section of its own, never held money.
  const supplierAccount = createSupplierAccount({ ...deps, credit: supplierCredit.book });
  const supplierPerformance = createSupplierPerformance({ ...deps, store: orders.store });
  const supplierDistribution = createSupplierDistribution({ ...deps, insights });
  // Vendors buying a job's materials (docs/design/procurement.md).
  const procurement = createProcurement({ ...deps, trade, pricing, buyBox, list, checkouts });
  // Shared carts (docs/design/shared-carts.md): a cart shared as a link.
  const sharedCarts = createSharedCarts({ ...deps, cart, buyBox });
  // Saved purchases (docs/design/purchasing.md §7): a preparer's cart handed to one who places it.
  const savedPurchases = createSavedPurchases({
    ...deps,
    cart,
    buyers,
    buyBox,
    contexts: procurementContexts,
    purchaseApprovals,
  });
  // Trade buying extras (docs/design/trade-extras.md): labels, statements, reorders, pickup.
  const labels = createCheckoutLabels({ ...deps, store: orders.store });
  const statements = createTradeStatements({
    ...deps,
    store: orders.store,
    names: deps.ports.names,
    files: deps.ports.fileUrls,
    requestPdf: deps.requestStatementPdf,
    documentTemplate: deps.statementTemplate,
  });
  const reorders = createReorders({
    ...deps,
    store: orders.store,
    cart,
    buyers,
    trade,
    pricing,
    buyBox,
  });
  const pickups = createCounterPickups({
    ...deps,
    store: orders.store,
    work,
    key: deps.pickupCodeKey,
    handovers,
  });
  // A supplier's own delivery (own-delivery.md, FG-14): the buyer's delivery code and each part's
  // challan, printed from the `challan.delivery` document kind.
  const ownDeliveries = createOwnDeliveries({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    store: orders.store,
    ports: deps.ports,
    key: deps.pickupCodeKey,
    template: deps.statementTemplate,
  });
  // §11: silent checkouts asked about, short orders refunded, a checkout given up by its customer.
  const checkoutRecovery = createCheckoutRecovery({
    ...deps,
    store: orders.store,
    cases: recoveryCases,
    checkouts,
    sellerOrders,
    checkoutPayments,
  });
  const apply = async (tx: Tx, event: KnownEvent) => {
    await balances.applyPaymentEvent(tx, event);
    await debitNotes.applyPaymentEvent(tx, event);
    await orders.applyPaymentEvent(tx, event);
    await work.applyPaymentEvent(tx, event);
    await checkouts.applyPaymentEvent(tx, event);
    await returns.applyPaymentEvent(tx, event);
    // FG-12 (M2): a set-off's buyer refund that failed is asked again under a new key.
    if (event.type === 'payments.refund.failed.v1' && event.data.refundId) {
      await recoveries.refundFailed(tx, event.data.refundId);
    }
    await samples.applyPaymentEvent(tx, event);
    // Last: an order's row is locked before its account's, as delivery and a lapse do (SC2).
    await supplierCredit.applyPaymentEvent(tx, event);
  };
  /** Logistics' events move seller orders and returns; each step runs its own transactions. */
  const applyShipment = async (event: KnownEvent) => {
    await sellerOrders.applyShipmentEvent(event);
    await returns.applyShipmentEvent(event);
    // A delivery may have made sample fees due (S6): asked at once; the sweep retries.
    await samples.requestDue().catch(() => 0);
  };
  // A buyer's returns, edits of an unpaid order and payment receipts (buyer-extras.md, FG-13).
  const buyerExtras = createBuyerExtras({
    db: deps.db,
    clock: deps.clock,
    balances,
    names: deps.ports.names,
    files: deps.ports.fileUrls,
    requestPdf: deps.requestReceiptPdf,
    template: deps.statementTemplate,
    issuer: {
      name: brand.names.product,
      legalName: brand.legal.entityName,
      gstin: brand.legal.gstin,
      address: brand.legal.address,
    },
  });
  return {
    buyerExtras,
    priceList,
    list,
    orders,
    work,
    locations,
    offers,
    buyBox,
    /** Reservations for checkout (offers.md §3): reserve, release and sell, by the caller's ref. */
    stock,
    /** Each seller connector's last clean and failed run (offers.md §3.1). */
    stockSyncs,
    /** Units moved between a seller's own addresses, and those on the way (branch-transfers.md). */
    transfers,
    /** What a seller should order and its draft purchases (restock-suggestions.md). */
    restock,
    cart,
    buyers,
    pricing,
    promotions,
    checkouts,
    sellerOrders,
    returns,
    returnSteps,
    exceptions,
    /** A site's facts, an order's fulfilment and Ops' exception workspace (supplier-fulfilment.md). */
    siteFacts,
    fulfilment,
    orderExceptions,
    /**
     * Goods receiving and specification approvals (goods-receiving.md). `receiving.lineTotals`
     * is the read of what each order line received and accepted (budgets, TD-14; matching, TD-15).
     */
    receiving,
    /** FG-12 (money-edges.md M1): accepted goods paid out while a shortage keeps the rest held. */
    partReleases,
    specApprovals,
    /** Vehicle checks, store pickup bookings and handovers (handover.md, TD-19). */
    vehicles,
    handovers,
    /** A seller order's payment, payout and check against Payments (payment-visibility.md). */
    orderMoney,
    /** A checkout paid by bank transfer: its verified account and credits (TD-13). */
    checkoutTransfers,
    /** Deposits and each order's balance (TD-16, partial-payments.md). */
    balances,
    /** A price increase on an invoiced order and its debit note (FG-05). */
    debitNotes,
    /** Supplier-funded buyer credit: accounts, entries, payments, approvals (TD-17). */
    supplierCredit,
    recoveries,
    /** A supplier's documents and each order's invoice match (invoice-matching.md). */
    supplierDocuments,
    matching,
    /** The supplier's account, performance and distribution (supplier-statements.md). */
    supplierAccount,
    supplierPerformance,
    supplierDistribution,
    /** A business's site stock: keeping it, and reading it (site-inventory.md, TD-26). */
    siteStock,
    siteStockReads,
    /** Off-platform purchases (off-platform-purchases.md, FG-23). */
    outsideSuppliers,
    outsidePurchases,
    outsideReceipts,
    outsideSettlement,
    /** A business's GSTR-2B against its purchase invoices (gstr2b-reconciliation.md, FG-29). */
    gstr2b,
    /** Shared transport's opt-ins, trips and stops (shared-transport.md, TD-24). */
    sharedTransport,
    /** Sellers' transport cards, each order's way and its asks (buyer-transport.md, TD-30). */
    transport,
    /** Sellers' own price ladders (price-levels.md, TD-28). */
    priceLevels,
    /** Every seller for every line of a BOQ (boq-ranking.md, TD-29). */
    boqRanking,
    /** Test certificates, checks, materials used and badges (material-proof.md, TP-06). */
    materialProof,
    /** The price index, watches, alerts and variation terms (price-watch.md, TP-07). */
    priceWatch,
    procurement,
    insights,
    sharedCarts,
    samples,
    installations,
    rfqs,
    boqRfqs,
    rfqComparison,
    boqs,
    /** Substitutes on BOQ rows and notes on comparisons (grounded-assistance.md, TD-20). */
    boqSubstitutions,
    offerExplanations,
    /** Voice order drafts and support answers (voice-support.md, TD-25). */
    voice,
    procurementContexts,
    schedules,
    /** Need-by schedules judged again and their alerts raised once (need-by.md N4). */
    scheduleSweep,
    savedPurchases,
    purchaseApprovals,
    /** A business's budgets per site and category, and requests to overspend them (§10). */
    budgets,
    purchaseOrders,
    orderSearch,
    /** A business's own suppliers, rate agreements and call-offs (rate-agreements.md). */
    supplierLinks,
    rateAgreements,
    callOffs,
    /** Checkout recovery (marketplace-orders.md §11): its cases, the sweep and giving up. */
    checkoutRecovery,
    labels,
    statements,
    /** Scheduled reorders; the server's job offers the day's from 08:00 IST (E3). */
    reorders,
    pickups,
    ownDeliveries,
    /** A dealer's upstream catalogue (supply-chain.md S9). */
    upstream: createUpstream({ ...deps, supply }),
    /**
     * Payments' events for orders, applied once in the consumer's transaction; Logistics' events
     * for seller orders, whose steps call Payments and so run their own transactions.
     */
    handleEvent: async (event: KnownEvent, tx?: Tx) => {
      if (LOGISTICS_EVENTS.has(event.type)) return applyShipment(event);
      // A buyer's notice Communications could not deliver shows on its exception (F9).
      if (event.type === 'comms.delivery.failed.v1') return orderExceptions.noticeFailed(event, tx);
      return tx ? apply(tx, event) : deps.db.transaction((t) => apply(t, event));
    },
    /**
     * The sweep: cancellations whose refund or credit note call failed, releases Payments parked,
     * refunded claims to credit and release (§4), stock holds past their time (offers.md O6),
     * seller orders not accepted in time, and returns to refund, replace or settle.
     */
    sweep: async () =>
      (await orders.retryCancellations()) +
      (await work.releaseOverdue()) +
      (await work.settleClaims()) +
      (await stock.releaseExpired()) +
      (await sellerOrders.expireUnaccepted()) +
      (await checkoutRecovery.sweep()) +
      (await returns.sweep()) +
      (await samples.sweep()) +
      (await rfqs.sweep()) +
      (await scheduleSweep.sweep()) +
      // Order exceptions opened, cleared and escalated (supplier-fulfilment.md F7, F8).
      (await orderExceptions.sweep()) +
      // Receiving's money held or freed as its shortages and holds end (goods-receiving.md R10).
      (await receiving.sweep()) +
      // FG-12 (money-edges.md M1): the accepted part paid out at the release time, the rest held.
      (await partReleases.sweep()) +
      // FG-12 (M2): returns refunded after payout, set off against the supplier at Payments.
      (await recoveries.sweep()) +
      // Voice confirmations past their retention (voice-support.md §4).
      (await voice.sweep()) +
      // Last, the two that raise one order's failure after their rest: orders checked against
      // Payments (Y6), and orders with a purchase order matched with their invoices and receipts
      // (M12). Each runs whatever the other did: a payment check that fails never keeps a match
      // from holding or freeing a payout.
      // TD-16: balances ended with their orders, recovered from Payments, or overdue (D6 to D8).
      // And suppliers' accounts posted from Payments (supplier-statements.md S2), as the two above.
      (await eachThenRaise([
        () => orderMoney.sweep(),
        () => matching.sweep(),
        () => balances.sweep(),
        // FG-05: price increases paid unheard, lapsed with their orders, or issued at Payments.
        () => debitNotes.sweep(),
        () => supplierAccount.sweep(),
        // TD-17: approvals expired, due days stamped and reminders sent (supplier-credit.md D13).
        () => supplierCredit.sweep(),
        // TD-17: a credit checkout whose settling failed after its commit is settled again.
        () => checkouts.settleStaleCredit(),
      ])),
  };
}

export type Commerce = ReturnType<typeof createCommerce>;

export function registerCommerceRoutes(app: ZodApp, commerce: Commerce, deps: CommerceDeps): void {
  // Informational on views: whether the goods would need an e-way bill leaving the seller now.
  const ewayRequired = (order: Pick<Order, 'amountPaise' | 'sellerStateCode' | 'siteStateCode'>) =>
    needsEwayBill(
      deps.settings,
      order.amountPaise,
      deps.clock.now(),
      order.sellerStateCode,
      order.siteStateCode,
    );
  const routeDeps = {
    db: deps.db,
    clock: deps.clock,
    orders: commerce.orders,
    work: commerce.work,
    priceList: commerce.priceList,
    ports: deps.ports,
    invoices: deps.invoices,
    ewayRequired,
  };
  registerListRoutes(app, {
    list: commerce.list,
    priceList: commerce.priceList,
    ports: deps.ports,
  });
  registerOrderRoutes(app, routeDeps);
  registerAdminRoutes(app, routeDeps);
  // Offers, stock and the buy box (docs/design/offers.md §4).
  registerOfferRoutes(app, {
    db: deps.db,
    offers: commerce.offers,
    locations: commerce.locations,
    stock: commerce.stock,
    syncs: commerce.stockSyncs,
    ports: deps.ports,
    clock: deps.clock,
    settings: deps.settings,
  });
  // Branch stock transfers (docs/design/branch-transfers.md §4).
  registerTransferRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    transfers: commerce.transfers,
  });
  // Restock suggestions and draft purchases (docs/design/restock-suggestions.md §4).
  registerRestockRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    restock: commerce.restock,
  });
  registerBuyBoxRoutes(app, {
    buyBox: commerce.buyBox,
    ports: deps.ports,
    settings: deps.settings,
    supply: deps.supply ?? noSupplyChain,
  });
  // Carts, checkouts and seller orders (docs/design/marketplace-orders.md §4).
  const shipments = deps.logistics?.shipments;
  const marketDeps = {
    db: deps.db,
    clock: deps.clock,
    checkoutsPerHour: deps.checkoutsPerHour,
    settings: deps.settings,
    orders: commerce.orders,
    work: commerce.work,
    cart: commerce.cart,
    buyers: commerce.buyers,
    pricing: commerce.pricing,
    checkouts: commerce.checkouts,
    promotions: commerce.promotions,
    sellerOrders: commerce.sellerOrders,
    returns: commerce.returns,
    exceptions: commerce.exceptions,
    names: deps.ports.names,
    samples: commerce.samples,
    installations: commerce.installations,
    pickups: commerce.pickups,
    ownDeliveries: commerce.ownDeliveries,
    vehicles: commerce.vehicles,
    handovers: commerce.handovers,
    // EMI options for the cart and product pages (docs/design/financing.md §5).
    checkoutPayments: deps.checkout ?? unavailableCheckoutPayments(),
    // Whether the cart's business can pay with its trade credit (trade-credit.md §5).
    tradeCredit: deps.tradeCredit,
    // A cart delivered to a business's site (purchasing.md P6).
    contexts: commerce.procurementContexts,
    views: marketplaceViews({
      ports: deps.ports,
      invoices: deps.invoices,
      claimOf: (id) => commerce.orders.store.claimOf(id),
      returnOf: (id) => commerce.returns.returnOf(id),
      shipment: async (id) => (shipments ? shipments.get(id).catch(() => undefined) : undefined),
      checkout: (id) => commerce.checkouts.get(id),
      location: async (id) => {
        const found = (await commerce.locations.byIds([id])).get(id);
        return (
          found && {
            id: found.id,
            code: found.code,
            name: found.name,
            line1: found.line1,
            line2: found.line2,
            city: found.city,
            pincode: found.pincode,
          }
        );
      },
      // The seller's expected release; a price that cannot be worked out now shows none.
      releaseOf: (order) => commerce.work.breakdownFor(order).catch(() => undefined),
      releasedOf: (order) => commerce.work.releasedWith(order),
      sampleRefunds: async (id) => (await commerce.samples.refundsOf([id])).get(id) ?? [],
      installations: (orderIds) => commerce.installations.jobsOf(orderIds),
      balances: (orderIds) => commerce.balances.ofOrders(orderIds),
      now: () => deps.clock.now(),
      maxSamples: () => deps.settings.at(SAMPLES_PER_ORDER),
      refundDays: () => deps.settings.at(REFUND_DAYS),
      ewayRequired,
    }),
  };
  registerMarketplaceRoutes(app, marketDeps);
  // A checkout paid by the buyer's bank transfer (docs/design/material-bank-transfer.md §4).
  registerCheckoutTransferRoutes(app, {
    transfers: commerce.checkoutTransfers,
    buyers: commerce.buyers,
  });
  // A deposit at checkout and the balance later (docs/design/partial-payments.md §4).
  registerDepositRoutes(app, { balances: commerce.balances, buyers: commerce.buyers });
  // Supplier-funded buyer credit (docs/design/supplier-credit.md §4).
  registerSupplierCreditRoutes(app, {
    credit: commerce.supplierCredit,
    buyers: commerce.buyers,
    settings: deps.settings,
    now: () => deps.clock.now(),
  });
  registerSharedCartRoutes(app, commerce.sharedCarts);
  // RFQs for bulk quantities (docs/design/rfqs.md §4).
  registerRfqRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    rfqs: commerce.rfqs,
    boqRfqs: commerce.boqRfqs,
    comparison: commerce.rfqComparison,
    checkouts: commerce.checkouts,
    views: marketDeps.views,
    names: deps.ports.names,
    // TD-27: private quotations asked of a business's own supplier.
    links: commerce.supplierLinks,
    settings: deps.settings,
  });
  // A business's own suppliers, rate agreements and call-offs (docs/design/rate-agreements.md §4).
  registerRateAgreementRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    links: commerce.supplierLinks,
    agreements: commerce.rateAgreements,
    callOffs: commerce.callOffs,
    checkouts: commerce.checkouts,
    views: marketDeps.views,
    names: deps.ports.names,
  });
  // BOQ imports (docs/design/boq.md §4).
  registerBoqRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    boqs: commerce.boqs,
    settings: deps.settings,
    purchaseOrders: commerce.purchaseOrders,
  });
  // Substitutes for a BOQ row and notes on a comparison (docs/design/grounded-assistance.md §5).
  registerSubstitutionRoutes(app, {
    substitutions: commerce.boqSubstitutions,
    settings: deps.settings,
  });
  registerOfferExplanationRoutes(app, {
    explanations: commerce.offerExplanations,
    settings: deps.settings,
  });
  // Voice order drafts and support answers (docs/design/voice-support.md §5).
  registerVoiceRoutes(app, { voice: commerce.voice, settings: deps.settings });
  // A business's procurement contexts (docs/design/purchasing.md §4).
  registerProcurementContextRoutes(app, commerce.procurementContexts);
  // Need-by schedules (docs/design/need-by.md §4).
  registerScheduleRoutes(app, commerce.schedules);
  // A business's saved purchases (docs/design/purchasing.md §7).
  registerSavedPurchaseRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    purchases: commerce.savedPurchases,
    settings: deps.settings,
  });
  // A business's approval policy and requests for approval (docs/design/purchasing.md §8).
  registerPurchaseApprovalRoutes(app, {
    clock: deps.clock,
    approvals: commerce.purchaseApprovals,
    purchases: commerce.savedPurchases,
    rfqs: commerce.rfqs,
    ports: deps.ports,
    settings: deps.settings,
    outside: {
      async namesOf(orgId, poId) {
        const order = await commerce.outsidePurchases.get(orgId, poId);
        const supplier = await commerce.outsideSuppliers.get(orgId, order.supplierId);
        return {
          items: new Map(order.lines.map((l) => [l.itemKey, l.description])),
          suppliers: new Map([[supplier.id, supplier.name]]),
        };
      },
    },
  });
  // A business's budgets and requests to overspend them (docs/design/purchasing.md §10.3).
  registerBudgetRoutes(app, {
    budgets: commerce.budgets,
    approvals: commerce.purchaseApprovals,
    settings: deps.settings,
  });
  // A business's purchase orders, and the supplier's acknowledgment (docs/design/purchasing.md §9.3).
  registerPurchaseOrderRoutes(app, {
    purchaseOrders: commerce.purchaseOrders,
    orders: commerce.orders,
    sellerOrders: commerce.sellerOrders,
    ports: deps.ports,
    settings: deps.settings,
  });
  // A business's order search (docs/design/purchasing.md §9.3).
  registerOrderSearchRoutes(app, { orderSearch: commerce.orderSearch });
  // Trade buying extras (docs/design/trade-extras.md §4).
  registerTradeRoutes(app, {
    checkouts: commerce.checkouts,
    orders: commerce.orders,
    labels: commerce.labels,
    statements: commerce.statements,
    reorders: commerce.reorders,
    pickups: commerce.pickups,
    views: marketDeps.views,
  });
  registerSellerOrderRoutes(app, marketDeps);
  // Returns in parts, credits, the supplier's answer and Ops' decisions (docs/design/returns.md §4).
  registerReturnRoutes(app, {
    orders: commerce.orders,
    checkouts: commerce.checkouts,
    sellerOrders: commerce.sellerOrders,
    returns: commerce.returns,
    steps: commerce.returnSteps,
    settings: deps.settings,
  });
  // A buyer's returns, edits of an unpaid order and receipts (docs/design/buyer-extras.md §4).
  registerDirectLeftoverRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    leftovers: commerce.buyerExtras,
    checkouts: commerce.checkouts,
    recovery: commerce.checkoutRecovery,
    views: marketDeps.views,
    settings: deps.settings,
    checkoutsPerHour: deps.checkoutsPerHour,
  });
  // Checkout recovery (docs/design/marketplace-orders.md §11).
  registerCheckoutRecoveryRoutes(app, {
    recovery: commerce.checkoutRecovery,
    checkouts: commerce.checkouts,
    views: marketDeps.views,
    names: marketDeps.names,
    settings: deps.settings,
  });
  // Supplier fulfilment and Ops' exception workspace (docs/design/supplier-fulfilment.md §4).
  registerFulfilmentRoutes(app, {
    siteFacts: commerce.siteFacts,
    fulfilment: commerce.fulfilment,
    orderExceptions: commerce.orderExceptions,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
    settings: deps.settings,
    transport: commerce.transport,
  });
  registerOrderExceptionRoutes(app, {
    orderExceptions: commerce.orderExceptions,
    names: deps.ports.names,
    settings: deps.settings,
    ai: deps.ai,
  });
  // Goods receiving and specification approvals (docs/design/goods-receiving.md §4).
  registerReceivingRoutes(app, {
    db: deps.db,
    receiving: commerce.receiving,
    specs: commerce.specApprovals,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
    settings: deps.settings,
    vehicles: commerce.vehicles,
    handovers: commerce.handovers,
    ownDeliveries: commerce.ownDeliveries,
  });
  // A seller order's payment and payout, and Ops' check (docs/design/payment-visibility.md §4).
  registerPaymentRoutes(app, {
    orders: commerce.orders,
    checkouts: commerce.checkouts,
    sellerOrders: commerce.sellerOrders,
    payments: commerce.orderMoney,
    recoveries: commerce.recoveries,
    settings: deps.settings,
  });
  // Invoice, purchase order and receipt matching (docs/design/invoice-matching.md §4).
  registerMatchingRoutes(app, {
    orders: commerce.orders,
    sellerOrders: commerce.sellerOrders,
    matching: commerce.matching,
    documents: commerce.supplierDocuments,
    settings: deps.settings,
    fileUrls: (ids) => deps.ports.fileUrls(ids),
  });
  // Supplier statements, performance and distribution (docs/design/supplier-statements.md §4).
  registerSupplierStatementRoutes(app, {
    account: commerce.supplierAccount,
    performance: commerce.supplierPerformance,
    distribution: commerce.supplierDistribution,
    insights: commerce.insights,
  });
  // Vehicle checks, store pickup bookings and proof of handover (docs/design/handover.md §4).
  registerDebitNoteRoutes(app, {
    debitNotes: commerce.debitNotes,
    orders: commerce.orders,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
  });
  registerHandoverRoutes(app, {
    vehicles: commerce.vehicles,
    handovers: commerce.handovers,
    orders: commerce.orders,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
    settings: deps.settings,
  });
  // A supplier's own delivery: the buyer's codes and each part's challan (own-delivery.md §4).
  registerOwnDeliveryRoutes(app, {
    ownDeliveries: commerce.ownDeliveries,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
    settings: deps.settings,
  });
  // Off-platform purchases (docs/design/off-platform-purchases.md §4, FG-23).
  registerOutsidePurchaseRoutes(app, {
    suppliers: commerce.outsideSuppliers,
    orders: commerce.outsidePurchases,
    receipts: commerce.outsideReceipts,
    settlement: commerce.outsideSettlement,
    documents: commerce.supplierDocuments,
    settings: deps.settings,
    fileUrls: (ids) => deps.ports.fileUrls(ids),
  });
  // A business's GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md §4, FG-29).
  registerGstr2bRoutes(app, { gstr2b: commerce.gstr2b, settings: deps.settings });
  // A business's site stock (docs/design/site-inventory.md §4, TD-26).
  registerSiteStockRoutes(app, {
    keeping: commerce.siteStock,
    reads: commerce.siteStockReads,
    settings: deps.settings,
  });
  // Shared transport, a pilot (docs/design/shared-transport.md §4).
  registerSharedTransportRoutes(app, {
    sharedTransport: commerce.sharedTransport,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
    settings: deps.settings,
  });
  // Buyer-chosen transport (docs/design/buyer-transport.md §4, TD-30).
  registerTransportRoutes(app, {
    transport: commerce.transport,
    sellerOrders: commerce.sellerOrders,
    checkouts: commerce.checkouts,
    settings: deps.settings,
  });
  // Sellers' own price levels (docs/design/price-levels.md §4).
  registerPriceLevelRoutes(app, { priceLevels: commerce.priceLevels });
  // Whole-BOQ supplier ranking (docs/design/boq-ranking.md §4).
  registerBoqRankingRoutes(app, {
    ranking: commerce.boqRanking,
    pricing: commerce.pricing,
    buyers: commerce.buyers,
    contexts: commerce.procurementContexts,
    names: (orgIds) => deps.ports.names(orgIds),
    titles: async (variantIds) =>
      new Map((await deps.ports.variants(variantIds)).map((v) => [v.id, v.title])),
    settings: deps.settings,
  });
  // Test certificates, checks, materials used and badges (docs/design/material-proof.md §4).
  registerMaterialProofRoutes(app, { proof: commerce.materialProof, settings: deps.settings });
  // The price index, watches and the price-variation term (docs/design/price-watch.md §4).
  registerPriceWatchRoutes(app, { priceWatch: commerce.priceWatch });
  // Vendors buying a job's materials in Pro (docs/design/procurement.md §4).
  registerProcurementRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    procurement: commerce.procurement,
    checkouts: commerce.checkouts,
    views: marketDeps.views,
  });
  // Seller analytics (docs/design/seller-analytics.md §4).
  registerInsightRoutes(app, { insights: commerce.insights });
  // A dealer's upstream catalogue (docs/design/supply-chain.md §4).
  registerSupplyRoutes(app, commerce.upstream);
  // Samples (docs/design/samples.md §4).
  registerSampleRoutes(app, {
    samples: commerce.samples,
    ports: deps.ports,
    clock: deps.clock,
    settings: deps.settings,
  });
}
// Where an order, a checkout or an RFQ is, for the city guard (cities.md C7).
export { commercePlaces, type SitePlace } from './places';
// Approval processes (adaptability.md §6.2, R3-26).
export { GOODWILL_REFUND } from './claim-decisions';
// What materials cost each of a contractor's projects, for job costing (job-costing.md §4.1, FG-21).
export { jobMaterialCosts, type MaterialCost } from './job-material-costs';
// What contractor reports read of payables (contractor-reports.md §4.5, FG-28).
export { payablesFacts, type CreditPayable, type OutsidePayable } from './payables-facts';
