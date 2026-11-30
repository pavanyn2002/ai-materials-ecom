// Ops' per-project commission override (docs/design/milestones.md §4b; plan TF-11, Q-G1):
// one staff member asks for a rate with a reason, a second approves it (SVC-8's two people for what
// moves money), and from then on it applies to the project's releases not yet made. Each request is
// a record: once decided it never changes (database trigger), so the rows are the rate's history.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * `pending` → `applied` (a second staff member approved it), `declined` (by another), `withdrawn`
 * (by its asker) or `stale` (the project or its rate moved since it was asked for).
 */
export const OVERRIDE_STATUSES = ['pending', 'applied', 'declined', 'withdrawn', 'stale'] as const;
export type OverrideStatus = (typeof OVERRIDE_STATUSES)[number];

export const projectCommissionOverrides = pgTable(
  'project_commission_overrides',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The rate asked for, in basis points of the release's taxable value. */
    commissionBps: integer('commission_bps').notNull(),
    /** The rate that applied when it was asked for; an approval is refused once it differs. */
    fromBps: integer('from_bps').notNull(),
    /** Why, in the asker's words (staff text; read by Ops and the audit only). */
    reason: text('reason').notNull(),
    status: text('status').$type<OverrideStatus>().notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** Why it was declined. */
    declineNote: text('decline_note'),
  },
  (t) => [
    // At most one request waits per project.
    uniqueIndex('project_commission_overrides_pending_uq')
      .on(t.projectId)
      .where(sql`${t.status} = 'pending'`),
    // The rate in force: the project's latest applied override.
    index('project_commission_overrides_project_idx').on(t.projectId, t.decidedAt),
    check(
      'project_commission_overrides_ck',
      // An applied rate was approved by someone other than its asker (SVC-8).
      sql`${t.commissionBps} between 0 and 10000 and ${t.fromBps} between 0 and 10000 and ${t.status} in ('pending', 'applied', 'declined', 'withdrawn', 'stale') and char_length(${t.reason}) between 10 and 500 and (${t.status} = 'pending') = (${t.decidedAt} is null) and (${t.decidedBy} is null) = (${t.decidedAt} is null) and (${t.status} <> 'applied' or ${t.decidedBy} <> ${t.requestedBy})`,
    ),
  ],
);
