// Staff decisions that move money take two people (R1-52, SVC-8; docs/design/milestones.md §3a):
// one staff member's request, recorded here, is approved by another (which carries it out) or
// declined. Each subject keeps its requests in order; at most one is pending.
import { sql } from 'drizzle-orm';
import type { WorkDoneWire } from './cancel-allocation';
import {
  bigint,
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

export const DECISION_KINDS = [
  'milestone_release',
  'quick_job_release',
  'project_cancel',
  // A dispute settled partly (dispute-settlement.md): part refunded, the rest released.
  'milestone_split',
  'quick_job_split',
] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];
export const DECISION_STATUSES = ['pending', 'approved', 'declined', 'stale'] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const projectDecisions = pgTable(
  'project_decisions',
  {
    /** What is decided on: a milestone (`pms_`), a quick job (`qjb_`) or a project (`prj_`). */
    subjectId: text('subject_id').notNull(),
    /** The subject's requests in order, from 1. */
    seq: integer('seq').notNull(),
    kind: text('kind').$type<DecisionKind>().notNull(),
    /** The project of a milestone or a project; null for a quick job. */
    projectId: text('project_id'),
    /** The asker's note on a release, or the reason for a cancel. */
    note: text('note').notNull(),
    /** The subject's state when asked; approval is refused once it differs (stale). */
    stamp: text('stamp').notNull(),
    status: text('status').$type<DecisionStatus>().notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** Why it was declined. */
    declineNote: text('decline_note'),
    /** A split's refund to the customer; the rest of the hold is released (P1). */
    refundPaise: bigint('refund_paise', { mode: 'bigint' }),
    /**
     * A request to cancel's work done (milestones.md §3c, TF-14): per held milestone, what the
     * vendor is paid from its hold as Ops valued it from evidence; the rest is refunded. Null: all
     * of every hold is refunded.
     */
    allocation: jsonb('allocation').$type<WorkDoneWire[]>(),
  },
  (t) => [
    primaryKey({ columns: [t.subjectId, t.seq] }),
    uniqueIndex('project_decisions_pending_uq')
      .on(t.subjectId)
      .where(sql`${t.status} = 'pending'`),
    index('project_decisions_status_idx').on(t.status, t.kind),
    index('project_decisions_project_idx').on(t.projectId),
    check(
      'project_decisions_split_ck',
      sql`(${t.kind} in ('milestone_split', 'quick_job_split')) = (${t.refundPaise} is not null) and (${t.refundPaise} is null or ${t.refundPaise} > 0)`,
    ),
    check(
      'project_decisions_allocation_ck',
      sql`${t.allocation} is null or (${t.kind} = 'project_cancel' and jsonb_typeof(${t.allocation}) = 'array' and jsonb_array_length(${t.allocation}) between 1 and 50)`,
    ),
  ],
);
