// The seller API module's tables (docs/design/seller-api.md §2.2): webhook endpoints, their
// deliveries and the delivery log, and the Tally bridge's settings and imports.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const ENDPOINT_STATUSES = ['active', 'disabled'] as const;
export type EndpointStatus = (typeof ENDPOINT_STATUSES)[number];
export const DELIVERY_STATUSES = ['pending', 'delivered', 'dead'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const IMPORT_STATUSES = ['previewed', 'applied'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** A seller's webhook endpoint (W1, W2): its secret sealed under core-api's data key. */
export const sellerapiWebhookEndpoints = pgTable(
  'sellerapi_webhook_endpoints',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    url: text('url').notNull(),
    description: text('description'),
    events: text('events').array().notNull(),
    secretSealed: text('secret_sealed').notNull(),
    /** The secret before the last rotation, also signed with until `previous_secret_until`. */
    previousSecretSealed: text('previous_secret_sealed'),
    previousSecretUntil: ts('previous_secret_until'),
    status: text('status').$type<EndpointStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('sellerapi_webhook_endpoints_seller_idx').on(t.sellerOrgId),
    check(
      'sellerapi_webhook_endpoints_ck',
      sql`${t.status} in ('active', 'disabled') and char_length(${t.url}) between 9 and 500 and cardinality(${t.events}) >= 1`,
    ),
  ],
);

/** One event for one endpoint (W3): retried until delivered or dead-lettered. */
export const sellerapiWebhookDeliveries = pgTable(
  'sellerapi_webhook_deliveries',
  {
    id: text('id').primaryKey(),
    endpointId: text('endpoint_id')
      .notNull()
      .references(() => sellerapiWebhookEndpoints.id, { onDelete: 'cascade' }),
    sellerOrgId: text('seller_org_id').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<DeliveryStatus>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at').notNull(),
    lastAttemptAt: ts('last_attempt_at'),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    deliveredAt: ts('delivered_at'),
    deadAt: ts('dead_at'),
    replays: integer('replays').notNull().default(0),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('sellerapi_webhook_deliveries_event_uq').on(t.endpointId, t.eventId),
    index('sellerapi_webhook_deliveries_due_idx').on(t.status, t.nextAttemptAt),
    index('sellerapi_webhook_deliveries_seller_idx').on(t.sellerOrgId, t.createdAt),
    check(
      'sellerapi_webhook_deliveries_ck',
      sql`${t.status} in ('pending', 'delivered', 'dead') and ${t.attempts} >= 0 and (${t.status} = 'delivered') = (${t.deliveredAt} is not null) and (${t.status} = 'dead') = (${t.deadAt} is not null)`,
    ),
  ],
);

/** The delivery log: every attempt, its answer or its error (W3). */
export const sellerapiWebhookAttempts = pgTable(
  'sellerapi_webhook_attempts',
  {
    deliveryId: text('delivery_id')
      .notNull()
      .references(() => sellerapiWebhookDeliveries.id, { onDelete: 'cascade' }),
    attempt: integer('attempt').notNull(),
    at: ts('at').notNull(),
    statusCode: integer('status_code'),
    durationMs: integer('duration_ms').notNull(),
    error: text('error'),
    responseSnippet: text('response_snippet'),
  },
  (t) => [primaryKey({ columns: [t.deliveryId, t.attempt, t.at] })],
);

/** A seller's Tally company name and ledger names (§6.2); defaults until saved. */
export const sellerapiTallySettings = pgTable('sellerapi_tally_settings', {
  sellerOrgId: text('seller_org_id').primaryKey(),
  companyName: text('company_name'),
  ledgers: jsonb('ledgers').$type<Record<string, string>>().notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** A stock summary import: previewed, then applied once (K5, §6.4). */
export const sellerapiTallyImports = pgTable(
  'sellerapi_tally_imports',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    locationId: text('location_id').notNull(),
    format: text('format').$type<'xml' | 'csv'>().notNull(),
    applyPrices: boolean('apply_prices').notNull(),
    rows: jsonb('rows').$type<unknown[]>().notNull(),
    results: jsonb('results').$type<unknown[]>(),
    status: text('status').$type<ImportStatus>().notNull(),
    /**
     * When Tally's stock summary was taken (offers.md §3.1, TD-08a): the seller's time, or the
     * upload's. Each row's count is that observation; one older than its offer's is not applied.
     */
    observedAt: ts('observed_at').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    appliedBy: text('applied_by'),
    appliedAt: ts('applied_at'),
  },
  (t) => [
    index('sellerapi_tally_imports_seller_idx').on(t.sellerOrgId, t.createdAt),
    check(
      'sellerapi_tally_imports_ck',
      sql`${t.status} in ('previewed', 'applied') and ${t.format} in ('xml', 'csv') and (${t.status} = 'applied') = (${t.appliedAt} is not null)`,
    ),
  ],
);

export type WebhookEndpoint = typeof sellerapiWebhookEndpoints.$inferSelect;
export type WebhookDelivery = typeof sellerapiWebhookDeliveries.$inferSelect;
export type WebhookAttempt = typeof sellerapiWebhookAttempts.$inferSelect;
export type TallyImport = typeof sellerapiTallyImports.$inferSelect;
