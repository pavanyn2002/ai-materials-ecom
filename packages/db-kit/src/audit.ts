// Audit log (PRD §14.3 rule 3): same shape in every service schema, written in the same
// transaction as the change, with personal data masked in the diff.
import { maskPii, newId, systemClock, wallTime, type Clock } from '@platform/kernel';
import { index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/** Include in each service's Drizzle schema so drizzle-kit creates it in that schema. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_log_aggregate_idx').on(table.aggregateType, table.aggregateId)],
);

export interface AuditEntry {
  actor: { type: 'user' | 'staff' | 'service' | 'system'; id?: string };
  /** `<aggregate>.<what>.<verb>`, e.g. `hold.released`. */
  action: string;
  aggregate: { type: string; id: string };
  before?: unknown;
  after?: unknown;
  requestId?: string;
}

/**
 * Writes one audit row. Pass the transaction handle so it commits with the change. The row is
 * dated at the real time even inside a request staging's fixed-clock hook moved (ADR-0021).
 */
export async function writeAudit(
  db: Pick<NodePgDatabase, 'insert'>,
  entry: AuditEntry,
  clock: Clock = systemClock,
): Promise<string> {
  const id = newId('aud');
  await db.insert(auditLog).values({
    id,
    actorType: entry.actor.type,
    actorId: entry.actor.id ?? null,
    action: entry.action,
    aggregateType: entry.aggregate.type,
    aggregateId: entry.aggregate.id,
    before: entry.before === undefined ? null : maskPii(entry.before),
    after: entry.after === undefined ? null : maskPii(entry.after),
    requestId: entry.requestId ?? null,
    createdAt: wallTime(clock),
  });
  return id;
}
