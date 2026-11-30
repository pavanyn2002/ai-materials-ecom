// Materials' part of `pnpm start` (server.ts; editions.md §4.2): its dependencies at Payments and
// the carrier, its jobs, and its event handlers. Started only where the edition has Materials; a
// product cut without Materials (FE-06) deletes this file with the builder.
import { runUntilAborted } from '@platform/outbox';
import { paymentsAdInvoices, unavailableAdInvoices } from '../../modules/ads';
import {
  paymentsCheckout,
  paymentsOrderInvoices,
  unavailableCheckoutPayments,
  unavailableOrderInvoices,
} from '../../modules/commerce';
import { type LogisticsProvider, mockLogistics } from '../../modules/logistics';
import type { ProviderSet } from '@platform/kernel/providers';
import { named, providerSet } from '../../provider-switches';
import type { AdInvoiceGateway } from '../../modules/ads';
import type { CheckoutPayments, OrderInvoices } from '../../modules/commerce';
import type { CoreApiDeps } from '../../app';

declare module '../../app' {
  // Materials' dependencies, wherever Materials is part of the build.
  interface CoreApiDeps {
    /** Sellers' goods invoices and credit notes at Payments (materials-orders.md Q4); likewise. */
    orderInvoices?: OrderInvoices | undefined;
    /** Checkouts' split intents, returns' refunds and freight releases (marketplace-orders.md §6). */
    checkoutPayments?: CheckoutPayments | undefined;
    /**
     * The carrier (logistics.md §6); unset means logistics answers 503 and its webhook 404. The
     * freight margin is the `fees.freight.margin_bps` setting.
     */
    logistics?: { provider: LogisticsProvider } | undefined;
    /**
     * Sponsored placement (docs/design/sponsored-placement.md): `ADS_CLICK_KEY`, shared with Search,
     * and Payments' ad invoices. Without the key no click is taken; without Payments, statements wait.
     */
    ads?: { clickKey?: string | undefined; invoices?: AdInvoiceGateway | undefined } | undefined;
  }
}

declare module '../../providers-wiring' {
  interface PinnedProviderSets {
    logistics: ProviderSet<LogisticsProvider>;
  }
}

/** The carrier's providers, pinned to the instance that started a shipment (adaptability.md §8). */
export const materialsPinnedProviders = (deps: CoreApiDeps) => ({
  logistics: providerSet(deps, 'logistics', deps.logistics?.provider, named),
});
import type { MaterialsServer, ServerDepsKit, ServerKit } from '../server-kit';

/** Materials' dependencies (server.ts puts them in core-api's). */
export function materialsServerDeps({
  config,
  clock,
  payments,
  expiry,
}: ServerDepsKit): Pick<CoreApiDeps, 'orderInvoices' | 'checkoutPayments' | 'logistics' | 'ads'> {
  // Sellers' goods invoices and credit notes (docs/design/materials-orders.md Q4, C7).
  const orderInvoices = payments ? paymentsOrderInvoices(payments) : unavailableOrderInvoices();
  // Sellers' monthly ad invoices, recovered from their payouts (sponsored-placement.md §6).
  const adInvoices = payments ? paymentsAdInvoices(payments) : unavailableAdInvoices();
  // Checkouts' split intents, returns' refunds and freight releases (marketplace-orders.md §6).
  const checkoutPayments = payments
    ? paymentsCheckout(payments, () => expiry('checkout'), clock)
    : unavailableCheckoutPayments();
  // shortcut: the mock is the only carrier adapter until a logistics partner is chosen at
  // procurement (docs/design/logistics.md Q1); config.ts refuses it in production.
  const logisticsProvider =
    config.LOGISTICS_PROVIDER === 'mock' && config.LOGISTICS_WEBHOOK_SECRET
      ? mockLogistics({ secret: config.LOGISTICS_WEBHOOK_SECRET, clock })
      : undefined;
  return {
    orderInvoices,
    checkoutPayments,
    logistics: logisticsProvider && { provider: logisticsProvider },
    // Sponsored placement (sponsored-placement.md): clicks need the key Search signs with.
    ads: { clickKey: config.ADS_CLICK_KEY, invoices: adInvoices },
  };
}

/** Materials' jobs and event handlers. */
export function materialsServer(kit: ServerKit): MaterialsServer {
  const { config, logger, m, deps, providers, on, jobsOf } = kit;
  const every = { idleMs: config.JOBS_INTERVAL_MS, errorBackoffMs: config.JOBS_INTERVAL_MS };
  const jobs = [
    // Sellers' ad statements for the months just closed, invoiced by Payments; those Payments did
    // not answer are sent again (sponsored-placement.md §5).
    runUntilAborted({
      signal: jobsOf('ads'),
      work: async () => {
        const run = await m.ads.statements.issueDue();
        return run.written + run.issued;
      },
      onError: (err) => logger.error({ err }, 'ad statements failed'),
      ...every,
    }),
    // Materials orders: refunds and credit notes Payments missed, releases it parked, and settled
    // claims (docs/design/materials-orders.md §4).
    runUntilAborted({
      signal: jobsOf('commerce'),
      work: () => m.commerce.sweep(),
      onError: (err) => logger.error({ err }, 'materials order sweep failed'),
      ...every,
    }),
    // Shipments: deliveries waiting for their proof, and the poll when webhooks stop
    // (docs/design/logistics.md §7). Nothing to do without a carrier.
    runUntilAborted({
      signal: jobsOf('logistics'),
      work: () =>
        deps.logistics?.provider || providers.states().some((s) => s.kind === 'logistics')
          ? m.logistics.sweep()
          : Promise.resolve(0),
      onError: (err) => logger.error({ err }, 'shipment tracking sweep failed'),
      ...every,
    }),
    // Scheduled reorders priced again and offered from 08:00 IST, once each (trade-extras.md E3).
    runUntilAborted({
      signal: jobsOf('commerce'),
      work: () => m.commerce.reorders.sweepDue(),
      onError: (err) => logger.error({ err }, 'reorder sweep failed'),
      ...every,
    }),
    // Price watches checked once a day against the weekly index; one alert per move
    // (price-watch.md W3, TP-07).
    runUntilAborted({
      signal: jobsOf('commerce'),
      work: () => m.commerce.priceWatch.sweep(),
      onError: (err) => logger.error({ err }, 'price watch sweep failed'),
      ...every,
    }),
    // Sellers' webhooks (docs/design/seller-api.md §5.3): the sender, every few seconds while
    // deliveries are due; and the delivery log's and imports' retention (Q6).
    runUntilAborted({
      signal: jobsOf('sellerapi'),
      work: () => m.sellerApi.sendDue(),
      onError: (err) => logger.error({ err }, 'webhook sender failed'),
      idleMs: Math.min(config.JOBS_INTERVAL_MS, 5_000),
      errorBackoffMs: config.JOBS_INTERVAL_MS,
    }),
    runUntilAborted({
      signal: jobsOf('sellerapi'),
      work: () => m.sellerApi.sweep(),
      onError: (err) => logger.error({ err }, 'webhook log sweep failed'),
      ...every,
    }),
    // Room photos not saved to a board, deleted at the end their upload set, with their rooms;
    // rooms whose photo was processed before the room existed asked about again
    // (own-photo-visualiser.md R2).
    runUntilAborted({
      signal: jobsOf('rooms'),
      work: () => m.rooms.sweep(),
      onError: (err) => logger.error({ err }, 'own room sweep failed'),
      ...every,
    }),
  ];
  return {
    jobs,
    commerceEvents: async (event, tx) => {
      if (on('commerce')) await m.commerce.handleEvent(event, tx);
    },
    sellerApiEvents: async (event, tx) => {
      if (on('sellerapi')) await m.sellerApi.handleEvent(event, tx);
    },
  };
}
