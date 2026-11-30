// Stage documents and stage entries (docs/design/adaptability.md §5.1; R3-20). A document is a
// file a stage asks of the customer or the vendor (a Media `attachment`, private and kept), held
// against its requirement's code and, on a milestone stage, the milestone; Ops accept or reject
// it. An entry is a stage a project or quick job was in, from when to when, with its SLA's due
// time and the breach the sweep announced once. Ids and codes only: no personal data beyond the
// uploader's id and the file's.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { quickJobs } from './quick-job-schema';
import { projectMilestones, projects } from './schema';
import type { StageParty, StageSubject } from './stage-template';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type StageDocumentStatus = 'uploaded' | 'accepted' | 'rejected';

/** One subject of the two: a project or a quick job. */
const oneSubject = (projectId: unknown, quickJobId: unknown) =>
  sql`((${projectId} is null) <> (${quickJobId} is null))`;

export const projectStageDocuments = pgTable(
  'project_stage_documents',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').$type<StageSubject>().notNull(),
    projectId: text('project_id').references(() => projects.id),
    quickJobId: text('quick_job_id').references(() => quickJobs.id),
    /** A milestone stage's document is that milestone's (§5.1: `milestone` repeats). */
    milestoneId: text('milestone_id').references(() => projectMilestones.id),
    stageCode: text('stage_code').notNull(),
    requirementCode: text('requirement_code').notNull(),
    /** The template revision it was asked under (A3). */
    templateItemId: text('template_item_id'),
    templateRevision: integer('template_revision'),
    mediaId: text('media_id').notNull(),
    uploaderKind: text('uploader_kind').$type<Exclude<StageParty, 'ops'>>().notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    uploadedAt: ts('uploaded_at').notNull(),
    status: text('status').$type<StageDocumentStatus>().notNull(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    reviewNote: text('review_note'),
  },
  (t) => [
    // Sending the same file for the same requirement again records it once.
    unique('project_stage_documents_file_uq')
      .on(t.projectId, t.quickJobId, t.milestoneId, t.requirementCode, t.mediaId)
      .nullsNotDistinct(),
    index('project_stage_documents_project_idx').on(t.projectId),
    index('project_stage_documents_job_idx').on(t.quickJobId),
    check(
      'project_stage_documents_ck',
      sql`${oneSubject(t.projectId, t.quickJobId)}
        and ${t.subjectKind} in ('project', 'quick_job')
        and ((${t.subjectKind} = 'project') = (${t.projectId} is not null))
        and (${t.milestoneId} is null or ${t.projectId} is not null)
        and ${t.stageCode} ~ '^[a-z][a-z0-9_]{1,39}$'
        and ${t.requirementCode} ~ '^[a-z][a-z0-9_]{1,39}$'
        and ${t.uploaderKind} in ('customer', 'vendor')
        and ${t.status} in ('uploaded', 'accepted', 'rejected')
        and ((${t.status} = 'uploaded') = (${t.reviewedAt} is null))
        and ((${t.reviewedBy} is null) = (${t.reviewedAt} is null))
        and (${t.reviewNote} is null or char_length(${t.reviewNote}) <= 500)`,
    ),
  ],
);

export const projectStageEntries = pgTable(
  'project_stage_entries',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').$type<StageSubject>().notNull(),
    projectId: text('project_id').references(() => projects.id),
    quickJobId: text('quick_job_id').references(() => quickJobs.id),
    /** The milestone a `milestone` stage is on. */
    milestoneId: text('milestone_id').references(() => projectMilestones.id),
    stageCode: text('stage_code').notNull(),
    /** The fixed state the stage maps to. */
    state: text('state').notNull(),
    /** The template revision the subject was in it under; null for the shipped one (A3). */
    templateItemId: text('template_item_id'),
    templateRevision: integer('template_revision'),
    enteredAt: ts('entered_at').notNull(),
    /** The SLA's due time, set on entry when the stage has one. */
    dueAt: ts('due_at'),
    exitedAt: ts('exited_at'),
    /** When the sweep announced the breach (`projects.stage.sla_breached.v1`), once. */
    breachedAt: ts('breached_at'),
  },
  (t) => [
    // One open stage per subject at a time.
    uniqueIndex('project_stage_entries_open_project_uq')
      .on(t.projectId)
      .where(sql`${t.exitedAt} is null and ${t.projectId} is not null`),
    uniqueIndex('project_stage_entries_open_job_uq')
      .on(t.quickJobId)
      .where(sql`${t.exitedAt} is null and ${t.quickJobId} is not null`),
    index('project_stage_entries_project_idx').on(t.projectId, t.enteredAt),
    index('project_stage_entries_job_idx').on(t.quickJobId, t.enteredAt),
    // The SLA sweep's queue.
    index('project_stage_entries_due_idx')
      .on(t.dueAt)
      .where(sql`${t.exitedAt} is null and ${t.breachedAt} is null and ${t.dueAt} is not null`),
    check(
      'project_stage_entries_ck',
      sql`${oneSubject(t.projectId, t.quickJobId)}
        and ${t.subjectKind} in ('project', 'quick_job')
        and ((${t.subjectKind} = 'project') = (${t.projectId} is not null))
        and (${t.milestoneId} is null or ${t.projectId} is not null)
        and ${t.stageCode} ~ '^[a-z][a-z0-9_]{1,39}$'
        and ((${t.templateItemId} is null) = (${t.templateRevision} is null))
        and (${t.exitedAt} is null or ${t.exitedAt} >= ${t.enteredAt})
        and (${t.dueAt} is null or ${t.dueAt} > ${t.enteredAt})
        and (${t.breachedAt} is null or ${t.dueAt} is not null)`,
    ),
  ],
);

export type StageDocument = typeof projectStageDocuments.$inferSelect;
export type StageEntry = typeof projectStageEntries.$inferSelect;
