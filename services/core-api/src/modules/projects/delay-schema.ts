// Delay terms, hold-ups and slip alerts (docs/design/delay-terms.md §3; migration 0216): one live
// term a project (proposed or agreed) with the credit fixed at the handover's completion, the
// hold-ups that move its date, and the last slip step alerted. Money is integer paise.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { CreditStatus, HoldupKind, HoldupStatus, TermStatus } from './delay-rules';
import { projectMilestones, projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectDelayTerms = pgTable(
  'project_delay_terms',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The vendor business that proposed it. */
    orgId: text('org_id').notNull(),
    customerId: text('customer_id').notNull(),
    status: text('status').$type<TermStatus>().notNull(),
    agreedOn: date('agreed_on').notNull(),
    weeklyBps: integer('weekly_bps').notNull(),
    capBps: integer('cap_bps').notNull(),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: ts('proposed_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** D5: the credit, fixed at the handover's first completion under the agreed term. */
    milestoneId: text('milestone_id').references(() => projectMilestones.id),
    completedOn: date('completed_on'),
    excusedDays: integer('excused_days'),
    lateDays: integer('late_days'),
    weeks: integer('weeks'),
    creditPaise: bigint('credit_paise', { mode: 'bigint' }),
    creditStatus: text('credit_status').$type<CreditStatus>(),
    fixedAt: ts('fixed_at'),
    refundedAt: ts('refunded_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_delay_terms_live_uq')
      .on(t.projectId)
      .where(sql`${t.status} in ('proposed', 'agreed')`),
    check(
      'project_delay_terms_ck',
      sql`${t.status} in ('proposed', 'agreed', 'declined', 'withdrawn') and ${t.weeklyBps} between 1 and 10000 and ${t.capBps} between ${t.weeklyBps} and 10000 and (${t.status} = 'proposed') = (${t.decidedAt} is null) and (${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.fixedAt} is null) = (${t.creditPaise} is null) and (${t.fixedAt} is null or (${t.status} = 'agreed' and ${t.milestoneId} is not null and ${t.completedOn} is not null and ${t.excusedDays} >= 0 and ${t.lateDays} >= 0 and ${t.weeks} >= 0 and ${t.creditPaise} >= 0 and ${t.creditStatus} in ('none', 'recorded', 'refunding', 'refunded', 'refund_failed'))) and (${t.fixedAt} is not null or ${t.creditStatus} is null) and ${t.version} >= 1`,
    ),
  ],
);

export type DelayTerm = typeof projectDelayTerms.$inferSelect;

export const projectDelayHoldups = pgTable(
  'project_delay_holdups',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    kind: text('kind').$type<HoldupKind>().notNull(),
    fromOn: date('from_on').notNull(),
    toOn: date('to_on').notNull(),
    note: text('note').notNull(),
    status: text('status').$type<HoldupStatus>().notNull(),
    claimedBy: text('claimed_by').notNull(),
    claimedAt: ts('claimed_at').notNull(),
    answeredBy: text('answered_by'),
    answeredAt: ts('answered_at'),
    disputeNote: text('dispute_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('project_delay_holdups_project_idx').on(t.projectId, t.fromOn),
    index('project_delay_holdups_disputed_idx')
      .on(t.claimedAt)
      .where(sql`${t.status} = 'disputed'`),
    check(
      'project_delay_holdups_ck',
      sql`${t.kind} in ('customer', 'work_ban') and ${t.status} in ('claimed', 'accepted', 'disputed', 'upheld', 'rejected', 'withdrawn') and ${t.fromOn} <= ${t.toOn} and ${t.toOn} - ${t.fromOn} < 180 and char_length(${t.note}) between 10 and 500 and (${t.disputeNote} is null or char_length(${t.disputeNote}) between 10 and 500) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 10 and 500) and (${t.status} not in ('accepted', 'disputed', 'upheld', 'rejected') or ${t.answeredAt} is not null) and (${t.status} not in ('disputed', 'upheld', 'rejected') or ${t.disputeNote} is not null) and (${t.status} in ('upheld', 'rejected')) = (${t.decidedAt} is not null) and ${t.version} >= 1`,
    ),
  ],
);

export type DelayHoldup = typeof projectDelayHoldups.$inferSelect;

/** D7: the last slip step alerted, and the day last checked. */
export const projectDelayAlerts = pgTable('project_delay_alerts', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id),
  checkedOn: date('checked_on').notNull(),
  alertedSlipDays: integer('alerted_slip_days').notNull(),
  alertedAt: ts('alerted_at'),
});
