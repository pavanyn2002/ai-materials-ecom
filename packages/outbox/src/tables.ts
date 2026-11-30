// Include both tables in each service's Drizzle schema so drizzle-kit creates them there.
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

export const OUTBOX_STATUSES = ['pending', 'published', 'dead'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const outboxEvents = pgTable(
  'outbox_events',
  {
    /** The envelope id (`evt_…`), so consumers can deduplicate on it. */
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    envelope: jsonb('envelope').notNull(),
    status: text('status').$type<OutboxStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (table) => [index('outbox_events_pending_idx').on(table.status, table.nextAttemptAt)],
);

export const consumedEvents = pgTable(
  'consumed_events',
  {
    eventId: text('event_id').notNull(),
    consumer: text('consumer').notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ name: 'consumed_events_pk', columns: [table.eventId, table.consumer] })],
);
