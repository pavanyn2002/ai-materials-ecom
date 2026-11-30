// Support desk tables (docs/design/support.md §2). Ticket subjects and entry bodies are the
// customer's or staff's words and may hold personal data: never logged; audit rows carry ids.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Channel, EntryKind, Team, TicketKind, TicketStatus } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<TicketKind>().notNull(),
    channel: text('channel').$type<Channel>().notNull(),
    /** Null for an unknown caller Support logged: nothing can be sent to them. */
    customerId: text('customer_id'),
    subject: text('subject').notNull(),
    projectId: text('project_id'),
    milestoneId: text('milestone_id'),
    quickJobId: text('quick_job_id'),
    orderId: text('order_id'),
    holdId: text('hold_id'),
    conversationId: text('conversation_id'),
    /** A warranty claim or paid request (warranties.md §2). */
    serviceRequestId: text('service_request_id'),
    /** An outside docket number: NCH's for a complaint it forwarded (consumer-protection-2026.md CP8). */
    externalRef: text('external_ref'),
    status: text('status').$type<TicketStatus>().notNull(),
    team: text('team').$type<Team>().notNull(),
    assigneeId: text('assignee_id'),
    level: integer('level').notNull(),
    respondBy: ts('respond_by').notNull(),
    resolveBy: ts('resolve_by').notNull(),
    firstResponseAt: ts('first_response_at'),
    respondBreachedAt: ts('respond_breached_at'),
    resolveBreachedAt: ts('resolve_breached_at'),
    resolution: text('resolution'),
    resolvedAt: ts('resolved_at'),
    closedAt: ts('closed_at'),
    csatScore: smallint('csat_score'),
    csatComment: text('csat_comment'),
    csatAt: ts('csat_at'),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * Custom fields' values by field name (adaptability.md §6.1, D-ADAPT-9): read and written only
     * through the customise module, which strips what a caller may not read.
     */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // §6.1: filters by containment; each filterable field also gets an expression index from
    // the activation job (`cfx_…`, not in this schema).
    index('support_tickets_custom_gin').using('gin', t.custom),
    check(
      'support_tickets_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    index('support_tickets_queue_idx').on(t.status, t.resolveBy),
    index('support_tickets_customer_idx').on(t.customerId, t.createdAt),
    index('support_tickets_assignee_idx').on(t.assigneeId, t.status),
    index('support_tickets_request_idx').on(t.serviceRequestId),
    // CP8: one ticket per NCH docket, so a complaint NCH forwards twice is logged once.
    uniqueIndex('support_tickets_external_ref_uq')
      .on(t.externalRef)
      .where(sql`${t.externalRef} is not null`),
    check(
      'support_tickets_external_ref_ck',
      sql`(${t.channel} = 'nch') = (${t.externalRef} is not null)
        and (${t.externalRef} is null or ${t.externalRef} ~ '^[A-Za-z0-9][A-Za-z0-9/-]{0,39}$')`,
    ),
    check(
      'support_tickets_ck',
      sql`${t.kind} in ('question', 'complaint', 'dispute', 'grievance')
        and ${t.status} in ('open', 'waiting', 'resolved', 'closed')
        and ${t.team} in ('support', 'ops', 'finance')
        and (${t.status} <> 'resolved' or (${t.resolution} is not null and ${t.resolvedAt} is not null))
        and (${t.status} <> 'closed' or ${t.closedAt} is not null)
        and (${t.csatScore} is null or ${t.csatScore} between 1 and 5)
        and ${t.level} >= 0`,
    ),
  ],
);

export const supportTicketEntries = pgTable(
  'support_ticket_entries',
  {
    id: text('id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => supportTickets.id),
    kind: text('kind').$type<EntryKind>().notNull(),
    visibility: text('visibility').$type<'customer' | 'internal'>().notNull(),
    body: text('body'),
    actorType: text('actor_type').$type<'user' | 'staff' | 'system'>().notNull(),
    actorId: text('actor_id'),
    /** The AI gateway call a staff reply began as (docs/design/ai-assists-ops.md A2). */
    aiCallId: text('ai_call_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('support_ticket_entries_ticket_idx').on(t.ticketId, t.createdAt),
    // A2: a draft is sent once.
    uniqueIndex('support_ticket_entries_ai_call_uq')
      .on(t.aiCallId)
      .where(sql`${t.aiCallId} is not null`),
  ],
);

export type Ticket = typeof supportTickets.$inferSelect;
export type TicketEntry = typeof supportTicketEntries.$inferSelect;
