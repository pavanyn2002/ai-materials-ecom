// Each producer's event routes (ADR-0019): which queue every event-name prefix fans out to, each
// event going to every route it matches. `pnpm db:reset` gives them to the local stack as
// `EVENT_ROUTES`; Terraform's `routes` (infra/terraform/modules/platform/main.tf) gives AWS the
// same list, and packages/outbox/test/routes-match.test.ts fails when the two differ (TP-01).

/** The consumer queues, by their names in ElasticMQ (infra/local/elasticmq.conf) and in AWS. */
export type EventQueue =
  'comms-events' | 'core-api-events' | 'analytics-events' | 'media-jobs' | 'search-events';

export interface EventRoute {
  readonly prefix: string;
  readonly queue: EventQueue;
}

/** The services that publish events through their outbox relay. */
export type Producer = 'identity' | 'core-api' | 'comms' | 'payments';

/** Every producer also fans out to the analytics queue (R0-10). */
const analytics = (prefix: string): EventRoute => ({ prefix, queue: 'analytics-events' });

export const PRODUCER_ROUTES: Readonly<Record<Producer, readonly EventRoute[]>> = {
  identity: [
    analytics('identity.'),
    // Marketing follows the consent record (compliance.md K5).
    { prefix: 'identity.consent.', queue: 'comms-events' },
    // A session that ends takes its devices' notifications with it (pwa.md A4).
    { prefix: 'identity.session.', queue: 'comms-events' },
    // Personalisation consent starts and stops style learning (style-quiz.md ST3).
    { prefix: 'identity.consent.', queue: 'core-api-events' },
    // A member leaving or changing role ends their site work (pro-team.md T5).
    { prefix: 'identity.membership.', queue: 'core-api-events' },
  ],
  'core-api': [
    { prefix: 'templates.', queue: 'comms-events' },
    { prefix: 'scheduling.', queue: 'comms-events' },
    { prefix: 'crm.', queue: 'comms-events' },
    { prefix: 'projects.', queue: 'comms-events' },
    // A vendor hears of each verification decision (docs/design/pro-app.md §5).
    { prefix: 'network.', queue: 'comms-events' },
    // Materials orders reach customers, sellers and Finance (docs/design/materials-orders.md §6).
    { prefix: 'commerce.', queue: 'comms-events' },
    // Shipments' pickups and deliveries move marketplace orders (marketplace-orders.md §5).
    { prefix: 'logistics.shipment.', queue: 'core-api-events' },
    // An installation follows its goods order (docs/design/installation.md §5).
    { prefix: 'commerce.seller_order.delivered.', queue: 'core-api-events' },
    { prefix: 'commerce.seller_order.cancelled.', queue: 'core-api-events' },
    // A project's inspection, quote, contract or end moves its CRM lead (docs/design/crm.md L8).
    { prefix: 'projects.', queue: 'core-api-events' },
    // Sellers' webhooks for the other moves of their orders (docs/design/seller-api.md §5.1).
    ...['paid', 'accepted', 'dispatched', 'return_requested', 'refund_started', 'released'].map(
      (move): EventRoute => ({
        prefix: `commerce.seller_order.${move}.`,
        queue: 'core-api-events',
      }),
    ),
    // Support tickets reach the customer and Support (docs/design/support.md §5).
    { prefix: 'support.', queue: 'comms-events' },
    // A referral rewarded tells its people (docs/design/notification-preferences.md §6).
    { prefix: 'growth.referral.rewarded.', queue: 'comms-events' },
    // Finance hears in March of the year's statutory settings due (configuration.md §10 S5).
    { prefix: 'config.rules.', queue: 'comms-events' },
    // The warranty wallet's messages to customers (docs/design/warranties.md §6).
    { prefix: 'aftersales.', queue: 'comms-events' },
    // Rentals', design's and labour's handoffs reach whoever they wait for
    // (docs/design/handoff-notifications.md, FG-10).
    { prefix: 'rentals.', queue: 'comms-events' },
    { prefix: 'design.', queue: 'comms-events' },
    { prefix: 'labour.', queue: 'comms-events' },
    { prefix: 'media.', queue: 'media-jobs' },
    // Product and category changes feed the search index (docs/design/search.md §5).
    { prefix: 'catalogue.', queue: 'search-events' },
    // Offers' prices, stock and lead days feed the listings too (storefront-gaps.md §3).
    { prefix: 'commerce.offer.', queue: 'search-events' },
    // The KPIs' events: leads, projects, quick jobs, orders and tickets (docs/design/kpis.md).
    analytics('crm.'),
    analytics('projects.'),
    analytics('commerce.'),
    analytics('support.'),
    // AMC renewals and POS adoption (kpis.md §1.1, R2-69).
    analytics('aftersales.'),
    analytics('pos.'),
  ],
  comms: [
    // Inbound WhatsApp and SMS, and replies, reach the CRM (R1-40).
    { prefix: 'comms.conversation.', queue: 'core-api-events' },
    // Project thread messages notify their participants through Comms' own notifier.
    { prefix: 'comms.thread.', queue: 'comms-events' },
    // A buyer's notice that could not be delivered shows on its order exception
    // (docs/design/supplier-fulfilment.md F9).
    { prefix: 'comms.delivery.failed.', queue: 'core-api-events' },
    analytics('comms.'),
  ],
  payments: [
    { prefix: 'payments.', queue: 'comms-events' },
    // Holds, intents and failed refunds move project milestones (milestones.md §7).
    { prefix: 'payments.hold.', queue: 'core-api-events' },
    { prefix: 'payments.intent.', queue: 'core-api-events' },
    { prefix: 'payments.refund.failed.', queue: 'core-api-events' },
    // An AMC plan is paid by its intent's capture (amc-plans.md §3).
    { prefix: 'payments.payment.captured.', queue: 'core-api-events' },
    // Payouts settled or failed reach sellers' webhooks (seller-api.md §5.1).
    { prefix: 'payments.payout.', queue: 'core-api-events' },
    // The Pro subscription's charges move a vendor's plan (pro-subscription.md §5).
    { prefix: 'payments.subscription.', queue: 'core-api-events' },
    analytics('payments.'),
  ],
};

/** A producer's `EVENT_ROUTES` setting, each queue's URL under `queuesUrl` (no trailing slash). */
export function eventRoutesSetting(producer: Producer, queuesUrl: string): string {
  return JSON.stringify(
    PRODUCER_ROUTES[producer].map(({ prefix, queue }) => ({
      prefix,
      queueUrl: `${queuesUrl}/${queue}`,
    })),
  );
}
