// The personal-data breach register (docs/design/dpdp-loose-ends.md §3): each breach, the steps
// taken and the notices given. It holds kinds and counts of people, never who they are; the free
// text is the staff member's account of the breach and is never logged or audited (B7).
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BreachStatus,
  DataCategory,
  NoticeKind,
  NoticeOutcome,
  PrincipalKind,
  StepKind,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A breach: what happened, what it affected, whose, and its clocks (B1, B2). */
export const dataBreaches = pgTable(
  'data_breaches',
  {
    id: text('id').primaryKey(),
    /** One line naming it in the register. */
    title: text('title').notNull(),
    /** What happened and how it was found. */
    summary: text('summary').notNull(),
    /** When the platform became aware: every clock runs from here (B2). */
    awareAt: ts('aware_at').notNull(),
    /** When it began, and when it was stopped; null while unknown. */
    startedAt: ts('started_at'),
    containedAt: ts('contained_at'),
    categories: jsonb('categories').$type<DataCategory[]>().notNull(),
    principalKinds: jsonb('principal_kinds').$type<PrincipalKind[]>().notNull(),
    /** People affected, counted by id; null while not yet counted. */
    affectedCount: integer('affected_count'),
    intimationDueAt: ts('intimation_due_at').notNull(),
    reportDueAt: ts('report_due_at').notNull(),
    /** r.7(2)(b): a longer period the Board allowed for the report, and its reference. */
    reportExtendedTo: ts('report_extended_to'),
    extensionReference: text('extension_reference'),
    principalsDueAt: ts('principals_due_at').notNull(),
    /** When the sweep first found each clock overdue (flagged once, B3). */
    intimationLateAt: ts('intimation_late_at'),
    reportLateAt: ts('report_late_at'),
    principalsLateAt: ts('principals_late_at'),
    status: text('status').$type<BreachStatus>().notNull(),
    closedAt: ts('closed_at'),
    closedBy: text('closed_by'),
    closeNote: text('close_note'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('data_breaches_register_idx').on(t.status, t.awareAt),
    check(
      'data_breaches_ck',
      sql`${t.status} in ('open', 'closed')
        and (${t.status} = 'closed') = (${t.closedAt} is not null)
        and (${t.status} <> 'closed' or ${t.containedAt} is not null)
        and (${t.startedAt} is null or ${t.startedAt} <= ${t.awareAt})
        and (${t.containedAt} is null or ${t.startedAt} is null or ${t.containedAt} >= ${t.startedAt})
        and (${t.affectedCount} is null or ${t.affectedCount} >= 0)
        and (${t.reportExtendedTo} is null or ${t.reportExtendedTo} > ${t.reportDueAt})
        and jsonb_typeof(${t.categories}) = 'array' and jsonb_array_length(${t.categories}) >= 1
        and jsonb_typeof(${t.principalKinds}) = 'array' and jsonb_array_length(${t.principalKinds}) >= 1
        and char_length(${t.title}) <= 200 and char_length(${t.summary}) <= 4000`,
    ),
  ],
);

/** A step taken on a breach, in its timeline (B4). Never changed once recorded. */
export const dataBreachSteps = pgTable(
  'data_breach_steps',
  {
    id: text('id').primaryKey(),
    breachId: text('breach_id')
      .notNull()
      .references(() => dataBreaches.id),
    kind: text('kind').$type<StepKind>().notNull(),
    /** When it was done (may be before it was recorded). */
    takenAt: ts('taken_at').notNull(),
    note: text('note').notNull(),
    recordedBy: text('recorded_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('data_breach_steps_breach_idx').on(t.breachId, t.takenAt),
    check(
      'data_breach_steps_ck',
      sql`${t.kind} in ('contain', 'evidence', 'assess', 'remediate', 'notify_other', 'other')
        and char_length(${t.note}) <= 2000`,
    ),
  ],
);

/**
 * A notice a breach owes, as given (B3): its text as sent, when, how and to how many; or counsel's
 * decision that it is not owed, the reason as its text. One of each kind; never changed. Nothing is
 * sent from here: the notice goes by its own channel and is recorded.
 */
export const dataBreachNotices = pgTable(
  'data_breach_notices',
  {
    id: text('id').primaryKey(),
    breachId: text('breach_id')
      .notNull()
      .references(() => dataBreaches.id),
    kind: text('kind').$type<NoticeKind>().notNull(),
    outcome: text('outcome').$type<NoticeOutcome>().notNull(),
    /** When it was sent, or decided not owed. */
    sentAt: ts('sent_at').notNull(),
    channel: text('channel'),
    reference: text('reference'),
    /** People told (the data principals' notice). */
    recipients: integer('recipients'),
    body: text('body').notNull(),
    recordedBy: text('recorded_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('data_breach_notices_kind_uq').on(t.breachId, t.kind),
    check(
      'data_breach_notices_ck',
      sql`${t.kind} in ('board_intimation', 'board_report', 'principals')
        and ${t.outcome} in ('sent', 'not_owed')
        and (${t.outcome} <> 'sent' or ${t.channel} is not null)
        and (${t.recipients} is null or ${t.recipients} >= 0)
        and char_length(${t.body}) <= 8000`,
    ),
  ],
);

export type DataBreach = typeof dataBreaches.$inferSelect;
export type DataBreachStep = typeof dataBreachSteps.$inferSelect;
export type DataBreachNotice = typeof dataBreachNotices.$inferSelect;
