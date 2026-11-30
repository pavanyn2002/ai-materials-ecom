// A contracted project's engineering records (docs/design/project-schedule.md §2, §3; migration
// 0198): structural and site checks, inspections against drawings, quality checks and snags, each
// with its result and the sign-off of a named engineer. The checks keep status, result, sign-off
// and void together; a signed-off record is final.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { RecordKind, RecordResult, RecordStatus, Severity } from './engineering-rules';
import { projectDrawingRevisions } from './drawing-schema';
import { projects } from './schema';
import { projectScheduleTasks } from './schedule-schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectEngineeringRecords = pgTable(
  'project_engineering_records',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The vendor business that owns the project (T1). */
    orgId: text('org_id').notNull(),
    kind: text('kind').$type<RecordKind>().notNull(),
    title: text('title').notNull(),
    detail: text('detail'),
    location: text('location'),
    /** The drawing and revision it is checked against, as the business writes it. */
    drawingRef: text('drawing_ref'),
    /** The register's revision it is checked against (drawings-rfis.md D9); null for old records. */
    drawingRevisionId: text('drawing_revision_id').references(() => projectDrawingRevisions.id),
    /** A snag's severity; null for every other kind. */
    severity: text('severity').$type<Severity>(),
    /** The schedule task it concerns; let go when the task is removed from the plan. */
    taskId: text('task_id').references(() => projectScheduleTasks.id, { onDelete: 'set null' }),
    status: text('status').$type<RecordStatus>().notNull(),
    result: text('result').$type<RecordResult>(),
    resultNote: text('result_note'),
    resultBy: text('result_by'),
    resultAt: ts('result_at'),
    /** How many times it was opened for a result: reopening counts up. */
    round: integer('round').notNull().default(1),
    signedBy: text('signed_by'),
    signedAt: ts('signed_at'),
    /** The named engineer, as typed at the sign-off (T9). */
    engineerName: text('engineer_name'),
    engineerRegistration: text('engineer_registration'),
    signoffNote: text('signoff_note'),
    voidReason: text('void_reason'),
    voidedBy: text('voided_by'),
    voidedAt: ts('voided_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    index('project_engineering_records_project_idx').on(t.projectId, t.status, t.createdAt),
    index('project_engineering_records_task_idx').on(t.taskId),
    check(
      'project_engineering_records_ck',
      sql`${t.kind} in ('structural_check', 'site_check', 'drawing_inspection', 'quality_check', 'snag') and ${t.status} in ('open', 'done', 'signed_off', 'void') and char_length(${t.title}) between 3 and 120 and (${t.detail} is null or char_length(${t.detail}) <= 1000) and (${t.location} is null or char_length(${t.location}) <= 120) and (${t.drawingRef} is null or char_length(${t.drawingRef}) <= 80) and ((${t.kind} = 'snag') = (${t.severity} is not null)) and (${t.severity} is null or ${t.severity} in ('minor', 'major', 'critical')) and (${t.result} is null or ${t.result} in ('pass', 'fail', 'fixed')) and ${t.round} >= 1 and ${t.version} >= 1`,
    ),
    check(
      'project_engineering_records_steps_ck',
      sql`(${t.status} = 'void' or (${t.status} = 'open') = (${t.result} is null)) and ((${t.resultAt} is null) = (${t.resultBy} is null)) and ((${t.status} = 'signed_off') = (${t.signedAt} is not null)) and ((${t.signedAt} is null) = (${t.signedBy} is null)) and ((${t.signedAt} is null) = (${t.engineerName} is null)) and (${t.status} <> 'signed_off' or ${t.result} <> 'fail') and ((${t.status} = 'void') = (${t.voidedAt} is not null)) and ((${t.voidedAt} is null) = (${t.voidReason} is null)) and ((${t.voidedAt} is null) = (${t.voidedBy} is null))`,
    ),
  ],
);

export type EngineeringRecord = typeof projectEngineeringRecords.$inferSelect;
