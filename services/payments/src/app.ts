import { createApp, type ZodApp } from '@platform/http';
import { registerAdInvoiceRoutes } from './routes/ad-invoices';
import { registerAuditRoutes } from './routes/audit';
import { registerCheckoutOptionRoutes } from './routes/checkout-options';
import { registerEInvoiceRoutes } from './routes/einvoices';
import { registerEscrowRoutes } from './routes/escrow';
import { registerGstr1Routes } from './routes/gstr1';
import { registerHoldRoutes } from './routes/holds';
import { registerInvoiceRoutes } from './routes/invoices';
import { registerLedgerRoutes } from './routes/ledger';
import { registerPersonalDataRoutes } from './routes/personal-data';
import { registerProviderRoutes } from './routes/providers';
import { registerReconciliationRoutes } from './routes/reconciliation';
import { registerReleaseRoutes } from './routes/releases';
import { registerSetOffRoutes } from './routes/set-offs';
import { registerSubscriptionRoutes } from './routes/subscriptions';
import { registerWagePayoutRoutes } from './routes/wage-payouts';
import { registerWebhookRoutes } from './routes/webhooks';
import { checkoutOffersOn, registerEditionGate } from './edition';
import { createPersonalData } from './personal-data';
import { PAYMENTS_ADAPTERS } from './provider-instances';
import { envSecrets } from '@platform/kernel/providers';
import { createServices, type PaymentServices, type PaymentsDeps } from './services';

export const SERVICE_NAME = 'payments';
export type { PaymentsDeps } from './services';

/** Builds the Payments & Ledger HTTP app (docs/design/payments-ledger.md). */
export async function buildApp(
  deps: PaymentsDeps,
  services: PaymentServices = createServices(deps),
): Promise<ZodApp> {
  return createApp(
    {
      service: SERVICE_NAME,
      title: 'Payments & Ledger',
      logger: deps.logger ?? false,
      auth: deps.auth,
    },
    async (app) => {
      // editions.md §4.3: before any route, so it covers every one of the absent product's.
      registerEditionGate(app, deps.edition ?? 'combined');
      registerLedgerRoutes(app, { db: deps.db, manual: services.manual });
      registerHoldRoutes(app, services);
      // §8: the checkout of the aggregator instance taking new work; its bank offers only where
      // the store is (editions.md E-D7).
      registerCheckoutOptionRoutes(app, () => services.aggregators.current()?.provider ?? null, {
        offers: checkoutOffersOn(deps.edition ?? 'combined'),
      });
      registerReleaseRoutes(app, services);
      registerSetOffRoutes(app, services);
      registerInvoiceRoutes(app, services);
      registerGstr1Routes(app, services);
      // Finance's e-invoicing queue (adaptability.md §4.4, R3-18).
      registerEInvoiceRoutes(app, services);
      // Sellers' ad invoices and their recovery from payouts (sponsored-placement.md §6).
      registerAdInvoiceRoutes(app, services);
      registerReconciliationRoutes(app, services.reconciliation);
      registerSubscriptionRoutes(app, services.billing);
      registerEscrowRoutes(app, {
        db: deps.db,
        escrow: services.escrow,
        statements: services.escrowStatements,
      });
      // Workers' wage payouts (wage-payouts.md §3, FN TP-04).
      registerWagePayoutRoutes(app, services.wagePayouts);
      registerAuditRoutes(app, deps.db);
      registerPersonalDataRoutes(app, createPersonalData({ db: deps.db, clock: deps.clock }));
      // The test connection for Payments' provider kinds, asked by core-api (adaptability.md §8).
      registerProviderRoutes(app, {
        adapters: PAYMENTS_ADAPTERS,
        secrets: deps.providers?.secrets ?? envSecrets({}),
        env: deps.providers?.env ?? 'development',
        production: deps.providers?.production ?? false,
        clock: deps.clock,
        logger: deps.logger,
      });
      await registerWebhookRoutes(app, services.webhooks);
    },
  );
}
