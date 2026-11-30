// Financing (docs/design/financing.md, trade-credit.md, working-capital-credit.md). Wired by the
// composition root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { partOn } from '@platform/kernel';
import {
  createFinancing,
  createInvoiceDiscounting,
  createInvoiceServicing,
  createMilestoneDiscounting,
  registerFinancingRoutes,
  registerInvoiceDiscountingRoutes,
  registerEmiOptionRoutes,
  registerMilestoneDiscountingRoutes,
  registerTradeCreditRoutes,
  registerWorkingCapitalRoutes,
} from './modules/financing';
import { later, type Wiring } from './module-bag';

/** What financingCore adds to the module bag. */
export interface FinancingCoreModules {
  financing: ReturnType<typeof createFinancing>;
  /** Suppliers' invoice discounting through a lender (lender-financing.md, TX-05). */
  invoiceFinancing: {
    discounting: ReturnType<typeof createInvoiceDiscounting>;
    servicing: ReturnType<typeof createInvoiceServicing>;
    /** Contractors' milestones through the same lender (milestone-discounting.md, TP-09). */
    milestones: ReturnType<typeof createMilestoneDiscounting>;
  };
}

export function financingCore({ deps, m }: Wiring): FinancingCoreModules {
  // Project financing through a lending partner (docs/design/financing.md, R2-18): the lender
  // pays a milestone's funding into its hold; the customer's phone is read at the call only.
  const financing = createFinancing({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    lender: deps.lender,
    lenders: m.providerSets.lender,
    // Projects' service and milestones, read when called (editions.md §4.2): with Projects off,
    // its service is never built and project financing is refused (L12).
    projectService: later(() => m.projectsLinks.financing.projects),
    milestones: later(() => m.projectsLinks.financing.milestones),
    payments: deps.milestonePayments,
    phoneOf: async (userId) => (deps.contactsOf ? (await deps.contactsOf(userId)).phone : null),
    onError: (message, fields) => {
      if (deps.logger) deps.logger.warn(fields, message);
    },
    // Trade credit (trade-credit.md §6): Network vouches for the business; Commerce's paid
    // checkouts bought for it are the history its owner consents to share (TC1).
    trade: {
      account: async (orgId) => {
        const [found] = await m.network.tradeBuyers([orgId]);
        return found ? { orgId: found.orgId, legalName: found.legalName } : null;
      },
      history: (orgId, since) => m.materialsLinks.financing.tradeHistory(orgId, since),
    },
    // Working capital (working-capital-credit.md §6): a verified contractor and the record its
    // owner consents to share (WC1), from Network, Projects, Reviews and Payments.
    workingCapital: later(() => m.projectsLinks.financing.workingCapital),
    lenderDeadlineMs: deps.lenderDeadlineMs,
  });
  // Invoice discounting (lender-financing.md, TX-05): its own lender port; the supplier's orders,
  // balances and matching holds read through a port, the owner's phone at the call only.
  const invoiceDeps = {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    lender: deps.invoiceLender,
    receivables: later(() => m.materialsLinks.financing.invoiceReceivables),
    // TP-09: the contractor's own milestones, read from Projects through a port.
    milestones: later(() => m.projectsLinks.financing.milestoneReceivables),
    phoneOf: async (userId: string) =>
      deps.contactsOf ? (await deps.contactsOf(userId)).phone : null,
    lenderDeadlineMs: deps.lenderDeadlineMs,
    onError: (message: string, fields: Record<string, unknown>) => {
      if (deps.logger) deps.logger.warn(fields, message);
    },
  };
  const discounting = createInvoiceDiscounting(invoiceDeps);
  return {
    financing,
    invoiceFinancing: {
      discounting,
      servicing: createInvoiceServicing(discounting.ctx),
      milestones: createMilestoneDiscounting(invoiceDeps, discounting),
    },
  };
}

export function financingRoutes(app: ZodApp, { deps, m }: Wiring): void {
  // The lenders' plans on any amount, for product pages and the EMI calculator (financing.md §5,
  // editions.md E-D7); the lengths no-cost promotions cover only where promotions are.
  registerEmiOptionRoutes(app, {
    clock: deps.clock,
    plans: deps.lenderPlans,
    noCostTenures: async () =>
      partOn(deps.platformEdition ?? 'combined', 'pricing.promotions')
        ? m.promotions.noCostTenures()
        : [],
  });
  // Project financing through a lending partner (docs/design/financing.md §5, R2-18).
  registerFinancingRoutes(app, m.financing, m.providerSets.lender);
  // Trade credit lines through the same partner (docs/design/trade-credit.md §5, R2-20).
  registerTradeCreditRoutes(app, m.financing.trade, deps.lenderCallsPerMinute);
  // Contractors' working-capital lines (docs/design/working-capital-credit.md §4, R3-08).
  registerWorkingCapitalRoutes(app, m.financing.workingCapital, deps.lenderCallsPerMinute);
  // Suppliers' invoice discounting (docs/design/lender-financing.md §6, TX-05).
  registerInvoiceDiscountingRoutes(
    app,
    m.invoiceFinancing.discounting,
    m.invoiceFinancing.servicing,
    { settings: deps.settings, lender: deps.invoiceLender },
  );
  // Contractors' milestone discounting (docs/design/milestone-discounting.md §4, TP-09).
  registerMilestoneDiscountingRoutes(app, m.invoiceFinancing.milestones, {
    settings: deps.settings,
  });
}
