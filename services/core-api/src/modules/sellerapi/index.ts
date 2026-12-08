// The seller API's public API (docs/design/seller-api.md): the REST API for sellers' keys,
// webhooks with their sender and delivery log, and the Tally bridge. Other code reaches it only
// through what is exported here; app.ts wires its ports.
import type { KnownEvent } from '@platform/contracts';
import { createSealer } from '@platform/db-kit';
import type { ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { pinnedTransport, type WebhookTransport } from '../automations';
import type { SellerApiPorts } from './ports';
import { registerSellerApiRoutes } from './routes-api';
import { registerSellerHubIntegrationRoutes } from './routes-hub';
import { createTally } from './tally';
import { createWebhooks } from './webhooks';

export * from './api-rules';
export * from './webhook-rules';
export * from './tally-xml';
export * from './tally-vouchers';
export * from './tally-import-rules';
export {
  parseXml,
  textOf,
  childElements,
  findFirst,
  XmlRefused,
  type XmlElement,
} from './xml-parse';
// The webhook sender, shared with automations (editions.md §4.2).
export {
  attemptDelivery,
  pinnedTransport,
  safeAddress,
  WebhookSendError,
  type DeliveryAttempt,
  type DeliveryOutcome,
  type WebhookRequest,
  type WebhookResponse,
  type WebhookTransport,
} from '../automations';
export { MAX_ENDPOINTS, RETENTION_MS, SECRET_OVERLAP_MS, type Webhooks } from './webhooks';
export {
  MAX_EXPORT_DAYS,
  MAX_VOUCHERS,
  mergeStatements,
  monthsBetween,
  statementMonths,
  type Tally,
} from './tally';
export type * from './ports';
export {
  sellerapiTallyImports,
  sellerapiTallySettings,
  sellerapiWebhookAttempts,
  sellerapiWebhookDeliveries,
  sellerapiWebhookEndpoints,
  type TallyImport,
  type WebhookAttempt,
  type WebhookDelivery,
  type WebhookEndpoint,
} from './schema';

export interface SellerApiDeps {
  db: Db;
  clock: Clock;
  ports: SellerApiPorts;
  /** core-api's data key: endpoint secrets are sealed under it. */
  dataKey: string;
  /** How webhooks leave; the pinned HTTPS transport when not given (tests give a fake). */
  transport?: WebhookTransport | undefined;
  /** Development only: host:port pairs a webhook may reach over plain HTTP. */
  insecureHosts?: readonly string[] | undefined;
  /** The retry jitter's randomness; tests fix it. */
  random?: (() => number) | undefined;
  /** Q4's limit; tests lower it. */
  requestsPerMinute?: number | undefined;
}

/** The module's services, wired once: the routes, the consumer and the sender share them. */
export function createSellerApi(deps: SellerApiDeps) {
  const webhooks = createWebhooks({
    db: deps.db,
    clock: deps.clock,
    sealer: createSealer(deps.dataKey),
    transport: deps.transport ?? pinnedTransport(),
    insecureHosts: deps.insecureHosts,
    random: deps.random,
  });
  const tally = createTally({ db: deps.db, clock: deps.clock, ports: deps.ports });
  return {
    webhooks,
    tally,
    db: deps.db,
    ports: deps.ports,
    clock: deps.clock,
    requestsPerMinute: deps.requestsPerMinute,
    /** Seller orders' and payouts' events become deliveries, in the consumer's transaction. */
    handleEvent: (event: KnownEvent, tx: Tx) => webhooks.handleEvent(event, tx),
    /** The sender (§5.3). */
    sendDue: () => webhooks.sendDue(),
    /** Retention (Q6): old deliveries, their log, and old imports. */
    sweep: async () => (await webhooks.sweep()) + (await tally.sweep()),
  };
}

export type SellerApi = ReturnType<typeof createSellerApi>;

export function registerSellerApi(app: ZodApp, api: SellerApi): void {
  registerSellerApiRoutes(app, {
    db: api.db,
    ports: api.ports,
    clock: api.clock,
    requestsPerMinute: api.requestsPerMinute,
  });
  registerSellerHubIntegrationRoutes(app, {
    webhooks: api.webhooks,
    tally: api.tally,
    clock: api.clock,
  });
}

// The seller API's order view, as a buyer's BOQ lineage must never reach it (TD-02, boqs.test.ts).
export { apiOrderOut } from './dto';
