// Financing's public API (docs/design/financing.md): project financing through a lending partner
// and trade credit lines paying checkouts (R2-20, docs/design/trade-credit.md). app.ts wires it; the server applies Payments' hold events to it
// and runs its sweep. Contractors' working-capital lines (R3-08, working-capital-credit.md) are the
// same business line with their own consent and summary.
export {
  createFinancing,
  type FinancedFunding,
  type FinancedMilestone,
  type FinancedProject,
  type Financing,
  type FinancingDeps,
  type FinancingMilestonePorts,
  type FinancingProjectPorts,
} from './service';
export { registerFinancingRoutes } from './routes';
// The lenders' plans and the EMI estimates on them (financing.md §5; shared, editions.md E-D7).
export { paymentsLenderPlans, type CheckoutOptions, type LenderPlans } from './lender-plans';
export {
  EmiOptionsDto,
  emiOptionsFor,
  indicativeNoCost,
  NO_OPTIONS,
  type EmiOptionsView,
  type NoCostPrice,
} from './emi-options';
export { EMI_RATE_LIMIT, registerEmiOptionRoutes } from './emi-routes';
export { LENDER_CALLS_PER_MINUTE, registerTradeCreditRoutes } from './trade-routes';
export { registerWorkingCapitalRoutes } from './working-capital-routes';
export type { WorkingCapital, WorkingCapitalPorts } from './working-capital';
export { financingPersonalData } from './personal-data';
export type {
  CreditForCheckout,
  PreparedDraw,
  TradeAccount,
  TradeCredit,
  TradeCreditPorts,
} from './trade-credit';
export {
  LenderUnavailableError,
  mockLendingPartner,
  MOCK_APPROVE_UP_TO_PAISE,
  type Decision as LendingDecision,
  type ContractorHistory,
  type KeyFactStatement,
  type LendingEvent,
  type LendingPartner,
  type MockLendingPartner,
} from './lending';
export * from './rules';
// Suppliers' invoice discounting through a lender (TX-05, lender-financing.md).
export * as invoiceDiscountingRules from './invoice-rules';
export type { Receivable } from './invoice-rules';
export {
  createInvoiceDiscounting,
  type InvoiceDiscounting,
  type InvoiceDiscountingDeps,
  type InvoiceReceivablesPort,
  type MilestoneReceivablesPort,
} from './invoice-discounting';
// Contractors' milestone discounting through the same lender (TP-09, milestone-discounting.md).
export * as milestoneDiscountingRules from './milestone-rules';
export type { MilestoneReceivable } from './milestone-rules';
export { createMilestoneDiscounting, type MilestoneDiscounting } from './milestone-discounting';
export { registerMilestoneDiscountingRoutes } from './milestone-routes';
export { createInvoiceServicing, type InvoiceServicing } from './invoice-servicing';
export { registerInvoiceDiscountingRoutes } from './invoice-routes';
export {
  mockInvoiceFinancePartner,
  type InvoiceFinancePartner,
  type InvoiceLenderEvent,
  type MockInvoiceFinancePartner,
} from './invoice-lender';
export { invoiceDiscountingSettings } from './invoice-settings';
export { financingConsents, financingInvoiceRequests } from './invoice-schema';
export * from './settings';
export { financingApplications, financingDisbursals } from './schema';
// Its provider adapters (adaptability.md §8, R3-32).
export { LENDER_ADAPTERS } from './adapters';
