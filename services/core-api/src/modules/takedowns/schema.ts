// Takedown orders and the content they name (docs/design/intermediary-takedowns.md §3). The
// requester, the details and the evidence may hold personal data: never logged, never audited,
// and erased by the sweep once the order's retention has passed (T4).
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { Outcome, TakedownKind, TakedownStatus, TargetKind, TargetStatus } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A court's or a government's order, or an individual's complaint (r.3(1)(d), r.3(2)(b)). */
export const takedownOrders = pgTable(
  'takedown_orders',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<TakedownKind>().notNull(),
    /** The court, the agency, or "Individual complaint". */
    source: text('source').notNull(),
    /** The order's or complaint's number or date, as written. */
    reference: text('reference').notNull(),
    /** When it reached the platform: the clock starts here (T1). */
    receivedAt: ts('received_at').notNull(),
    dueAt: ts('due_at').notNull(),
    /** Whom the reply goes to; null once purged (T4). */
    requesterName: text('requester_name'),
    requesterContact: text('requester_contact'),
    details: text('details'),
    status: text('status').$type<TakedownStatus>().notNull(),
    breachedAt: ts('breached_at'),
    actionedAt: ts('actioned_at'),
    outcome: text('outcome').$type<Outcome>(),
    reply: text('reply'),
    repliedAt: ts('replied_at'),
    repliedBy: text('replied_by'),
    purgedAt: ts('purged_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('takedown_orders_queue_idx').on(t.status, t.dueAt),
    check(
      'takedown_orders_ck',
      sql`${t.kind} in ('court_order', 'government_order', 'individual_complaint')
        and ${t.status} in ('open', 'actioned', 'closed')
        and (${t.outcome} is null or ${t.outcome} in ('complied', 'declined'))
        and ${t.dueAt} > ${t.receivedAt}
        and (${t.status} <> 'closed' or (${t.outcome} is not null and ${t.reply} is not null and ${t.repliedAt} is not null))
        and (${t.purgedAt} is not null or (${t.requesterName} is not null and ${t.requesterContact} is not null))
        and char_length(${t.source}) <= 200 and char_length(${t.reference}) <= 100`,
    ),
  ],
);

/** One piece of content an order names, and what was done to it (T2, T3). */
export const takedownTargets = pgTable(
  'takedown_targets',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => takedownOrders.id),
    kind: text('kind').$type<TargetKind>().notNull(),
    /** The owning module's id (a gallery: its project's). */
    ref: text('ref').notNull(),
    /** How the order names it (a URL, a description). */
    locator: text('locator'),
    status: text('status').$type<TargetStatus>().notNull(),
    actedAt: ts('acted_at'),
    actedBy: text('acted_by'),
    /** What was removed (T4); null once purged, or when nothing was. */
    evidence: jsonb('evidence').$type<Record<string, unknown>>(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('takedown_targets_ref_uq').on(t.orderId, t.kind, t.ref),
    check(
      'takedown_targets_ck',
      sql`${t.kind} in ('review', 'portfolio_photo', 'gallery', 'listing', 'message')
        and ${t.status} in ('pending', 'removed', 'not_found')
        and (${t.status} = 'pending') = (${t.actedAt} is null)`,
    ),
  ],
);

export type TakedownOrder = typeof takedownOrders.$inferSelect;
export type TakedownTarget = typeof takedownTargets.$inferSelect;
