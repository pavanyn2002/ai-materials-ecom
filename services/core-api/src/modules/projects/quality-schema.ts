// QC checks, snags and the snag hold (docs/design/qc-snags-handover.md §3). A check is filed once
// per phone id (Q2) and never changes; a snag moves along its machine (S1); a snag hold records
// what core-api asked of Payments for a milestone's hold (§5).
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
import { projectContracts, projectMilestones, projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type QcOutcome = 'pass' | 'fail' | 'na';
export type SnagStatus = 'open' | 'fixed' | 'closed' | 'accepted' | 'withdrawn';

/** One answered Exhibit A item, as the check filed it. */
export interface QcResult {
  itemKey: string;
  label: string;
  outcome: QcOutcome;
  note?: string;
  photoIds: string[];
}

/** Q2: a milestone's QC or handover check, filed once per project and phone id. */
export const projectQcChecks = pgTable(
  'project_qc_checks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => projectMilestones.id),
    /** The contract version whose Exhibit A it was judged against (Q1). */
    contractId: text('contract_id')
      .notNull()
      .references(() => projectContracts.id),
    kind: text('kind').$type<'qc' | 'handover'>().notNull(),
    checklistKey: text('checklist_key').notNull(),
    checklistVersion: integer('checklist_version').notNull(),
    results: jsonb('results').$type<QcResult[]>().notNull(),
    passed: integer('passed').notNull(),
    failed: integer('failed').notNull(),
    notApplicable: integer('not_applicable').notNull(),
    /** Made on the phone when it was captured (a UUID). */
    clientId: text('client_id').notNull(),
    /** What makes a replay the same check (the results). */
    requestHash: text('request_hash').notNull(),
    /** The phone's time, as it was told. */
    capturedAt: ts('captured_at'),
    submittedBy: text('submitted_by').notNull(),
    submittedAt: ts('submitted_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_qc_checks_client_uq').on(t.projectId, t.clientId),
    index('project_qc_checks_milestone_idx').on(t.milestoneId, t.submittedAt),
    check('project_qc_checks_kind_ck', sql`${t.kind} in ('qc', 'handover')`),
    check(
      'project_qc_checks_counts_ck',
      sql`${t.passed} >= 0 and ${t.failed} >= 0 and ${t.notApplicable} >= 0`,
    ),
  ],
);

/** S1: a snag on a milestone, raised by the customer or Ops, or by a failed QC item. */
export const projectSnags = pgTable(
  'project_snags',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => projectMilestones.id),
    /** A failed item's check and item: one snag per failed item (Q2). */
    qcCheckId: text('qc_check_id').references(() => projectQcChecks.id),
    itemKey: text('item_key'),
    /** The form's id for a raised snag, when it sent one: raising it again is a replay. */
    clientId: text('client_id'),
    requestHash: text('request_hash'),
    title: text('title').notNull(),
    description: text('description'),
    photoIds: text('photo_ids').array().notNull(),
    raisedByKind: text('raised_by_kind').$type<'customer' | 'staff'>().notNull(),
    raisedBy: text('raised_by').notNull(),
    raisedAt: ts('raised_at').notNull(),
    status: text('status').$type<SnagStatus>().notNull(),
    fixNote: text('fix_note'),
    fixPhotoIds: text('fix_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    fixedBy: text('fixed_by'),
    fixedAt: ts('fixed_at'),
    verifiedBy: text('verified_by'),
    verifiedAt: ts('verified_at'),
    reopenedCount: integer('reopened_count').notNull().default(0),
    lastRejection: text('last_rejection'),
    /** S4: the customer's acceptance in their own words. */
    acceptedStatement: text('accepted_statement'),
    acceptedBy: text('accepted_by'),
    acceptedAt: ts('accepted_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawnAt: ts('withdrawn_at'),
    withdrawReason: text('withdraw_reason'),
    version: integer('version').notNull().default(1),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_snags_item_uq')
      .on(t.qcCheckId, t.itemKey)
      .where(sql`${t.qcCheckId} is not null`),
    uniqueIndex('project_snags_client_uq')
      .on(t.projectId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    index('project_snags_project_idx').on(t.projectId, t.status),
    index('project_snags_milestone_idx').on(t.milestoneId, t.status),
    check(
      'project_snags_status_ck',
      sql`${t.status} in ('open', 'fixed', 'closed', 'accepted', 'withdrawn')`,
    ),
    check('project_snags_raised_by_ck', sql`${t.raisedByKind} in ('customer', 'staff')`),
    check('project_snags_item_ck', sql`(${t.qcCheckId} is null) = (${t.itemKey} is null)`),
    check(
      'project_snags_photos_ck',
      sql`cardinality(${t.photoIds}) between 1 and 50 and cardinality(${t.fixPhotoIds}) <= 50`,
    ),
    // S1: each state carries what put it there.
    check(
      'project_snags_fixed_ck',
      sql`${t.status} <> 'fixed' or (${t.fixedAt} is not null and cardinality(${t.fixPhotoIds}) > 0)`,
    ),
    check('project_snags_closed_ck', sql`${t.status} <> 'closed' or ${t.verifiedAt} is not null`),
    check(
      'project_snags_accepted_ck',
      sql`${t.status} <> 'accepted' or (${t.acceptedStatement} is not null and ${t.acceptedAt} is not null)`,
    ),
    check(
      'project_snags_withdrawn_ck',
      sql`${t.status} <> 'withdrawn' or (${t.withdrawReason} is not null and ${t.withdrawnAt} is not null)`,
    ),
  ],
);

/** §5: core-api's `snags:<milestoneId>` dispute on a milestone's hold, as Payments confirmed it. */
export const projectSnagHolds = pgTable('project_snag_holds', {
  milestoneId: text('milestone_id')
    .primaryKey()
    .references(() => projectMilestones.id),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id),
  holdId: text('hold_id').notNull(),
  /** When Payments last confirmed the dispute; null once cleared. */
  disputedAt: ts('disputed_at'),
  clearedAt: ts('cleared_at'),
  /** When the sweep last asked Payments: tried again 15 minutes on. */
  triedAt: ts('tried_at'),
});
