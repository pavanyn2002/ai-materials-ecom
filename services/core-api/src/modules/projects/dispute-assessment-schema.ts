// Independent assessments of disputed milestones (docs/design/dispute-assessment.md §3, TP-05):
// Ops order one from a third-party assessor, file its report and see who bears its fee. Each
// status carries exactly its own fields (CHECKs); one open assessment per milestone (A1).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { AssessmentStatus, AtFault } from './dispute-assessment-rules';
import { projectMilestones, projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectDisputeAssessments = pgTable(
  'project_dispute_assessments',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => projectMilestones.id),
    status: text('status').$type<AssessmentStatus>().notNull(),
    assessorName: text('assessor_name').notNull(),
    scope: text('scope').notNull(),
    visitOn: date('visit_on'),
    /** A2: agreed when ordered, GST-inclusive, never changed. */
    feePaise: bigint('fee_paise', { mode: 'bigint' }).notNull(),
    orderedBy: text('ordered_by').notNull(),
    orderedAt: ts('ordered_at').notNull(),
    /** May hold personal data: never audited, logged or published (A7). */
    findings: text('findings'),
    atFault: text('at_fault').$type<AtFault>(),
    vendorFeePaise: bigint('vendor_fee_paise', { mode: 'bigint' }),
    customerFeePaise: bigint('customer_fee_paise', { mode: 'bigint' }),
    photoIds: jsonb('photo_ids').$type<string[]>(),
    reportedBy: text('reported_by'),
    reportedAt: ts('reported_at'),
    cancelReason: text('cancel_reason'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: ts('cancelled_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // A1: at most one assessment awaited per milestone.
    uniqueIndex('project_dispute_assessments_open_uq')
      .on(t.milestoneId)
      .where(sql`${t.status} = 'ordered'`),
    index('project_dispute_assessments_project_idx').on(t.projectId, t.orderedAt),
    check(
      'project_dispute_assessments_status_ck',
      sql`${t.status} in ('ordered', 'reported', 'cancelled')`,
    ),
    check(
      'project_dispute_assessments_fee_ck',
      sql`${t.feePaise} >= 0 and char_length(${t.assessorName}) between 2 and 120 and char_length(${t.scope}) between 1 and 1000 and ${t.version} >= 1`,
    ),
    // A4, A6: a report has its findings, fault and shares, which never exceed the fee.
    check(
      'project_dispute_assessments_report_ck',
      sql`(${t.status} = 'reported') = (${t.reportedAt} is not null) and (${t.status} <> 'reported' or (${t.findings} is not null and char_length(${t.findings}) between 1 and 4000 and ${t.atFault} in ('vendor', 'customer', 'shared', 'neither') and ${t.vendorFeePaise} >= 0 and ${t.customerFeePaise} >= 0 and ${t.vendorFeePaise} + ${t.customerFeePaise} <= ${t.feePaise} and ${t.reportedBy} is not null and ${t.photoIds} is not null))`,
    ),
    check(
      'project_dispute_assessments_cancel_ck',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and (${t.status} <> 'cancelled' or (${t.cancelReason} is not null and ${t.cancelledBy} is not null))`,
    ),
  ],
);

export type DisputeAssessment = typeof projectDisputeAssessments.$inferSelect;
