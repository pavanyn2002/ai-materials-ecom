// A contracted project's drawing register, transmittals and RFIs (docs/design/drawings-rfis.md §2;
// migration 0240). A revision is kept as issued (trigger `project_drawing_revision_kept`): only its
// supersession is written, once. The checks keep each status with the fields it needs.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  AssigneeKind,
  Discipline,
  RecipientKind,
  RevisionStatus,
  RfiStatus,
  TransmittalPurpose,
  TransmittalStatus,
} from './drawing-rules';
import { projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectDrawings = pgTable(
  'project_drawings',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The vendor business that owns the project (D1). */
    orgId: text('org_id').notNull(),
    number: text('number').notNull(),
    title: text('title').notNull(),
    discipline: text('discipline').$type<Discipline>().notNull(),
    /** TX-01's deliverable it was taken from (D5); null for the business's own. */
    designDeliverableId: text('design_deliverable_id'),
    /** How many revisions it has: the next one's sequence less one. */
    revisionCount: integer('revision_count').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('project_drawings_number_uq').on(t.projectId, sql`lower(${t.number})`),
    uniqueIndex('project_drawings_design_uq')
      .on(t.projectId, t.designDeliverableId)
      .where(sql`${t.designDeliverableId} is not null`),
    check(
      'project_drawings_ck',
      sql`char_length(${t.number}) between 1 and 40 and char_length(${t.title}) between 2 and 120 and ${t.discipline} in ('architectural', 'structural', 'electrical', 'plumbing', 'mechanical', 'interior', 'landscape', 'civil', 'other') and ${t.revisionCount} >= 0 and ${t.version} >= 1`,
    ),
  ],
);
export type ProjectDrawing = typeof projectDrawings.$inferSelect;

export const projectDrawingRevisions = pgTable(
  'project_drawing_revisions',
  {
    id: text('id').primaryKey(),
    drawingId: text('drawing_id')
      .notNull()
      .references(() => projectDrawings.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    sequence: integer('sequence').notNull(),
    mark: text('mark').notNull(),
    status: text('status').$type<RevisionStatus>().notNull(),
    note: text('note'),
    /** The business's own `project_drawing` uploads, or the design version's files (D4). */
    mediaIds: text('media_ids').array().notNull(),
    /** TX-01's version it was taken from (D5). */
    designVersionId: text('design_version_id'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    supersededAt: ts('superseded_at'),
    /** The revision that replaced it. */
    supersededBy: text('superseded_by'),
  },
  (t) => [
    uniqueIndex('project_drawing_revisions_sequence_uq').on(t.drawingId, t.sequence),
    uniqueIndex('project_drawing_revisions_mark_uq').on(t.drawingId, sql`lower(${t.mark})`),
    uniqueIndex('project_drawing_revisions_current_uq')
      .on(t.drawingId)
      .where(sql`${t.status} = 'current'`),
    uniqueIndex('project_drawing_revisions_design_uq')
      .on(t.drawingId, t.designVersionId)
      .where(sql`${t.designVersionId} is not null`),
    index('project_drawing_revisions_project_idx').on(t.projectId),
    check(
      'project_drawing_revisions_ck',
      sql`${t.sequence} >= 1 and char_length(${t.mark}) between 1 and 10 and ${t.status} in ('current', 'superseded') and (${t.note} is null or char_length(${t.note}) <= 500) and cardinality(${t.mediaIds}) between 1 and 20 and ((${t.status} = 'superseded') = (${t.supersededAt} is not null)) and ((${t.supersededAt} is null) = (${t.supersededBy} is null))`,
    ),
  ],
);
export type DrawingRevision = typeof projectDrawingRevisions.$inferSelect;

export const projectTransmittals = pgTable(
  'project_transmittals',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    number: integer('number').notNull(),
    recipientKind: text('recipient_kind').$type<RecipientKind>().notNull(),
    /** Who it went to, as the business typed it; null for the client. */
    recipient: text('recipient'),
    purpose: text('purpose').$type<TransmittalPurpose>().notNull(),
    note: text('note'),
    status: text('status').$type<TransmittalStatus>().notNull(),
    issuedBy: text('issued_by').notNull(),
    issuedAt: ts('issued_at').notNull(),
    acknowledgedBy: text('acknowledged_by'),
    acknowledgedAt: ts('acknowledged_at'),
    ackNote: text('ack_note'),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('project_transmittals_number_uq').on(t.projectId, t.number),
    check(
      'project_transmittals_ck',
      sql`${t.number} >= 1 and ${t.recipientKind} in ('client', 'consultant', 'subcontractor', 'authority', 'other') and ((${t.recipientKind} = 'client') = (${t.recipient} is null)) and (${t.recipient} is null or char_length(${t.recipient}) between 2 and 120) and ${t.purpose} in ('information', 'approval', 'construction', 'record') and (${t.note} is null or char_length(${t.note}) <= 500) and ${t.status} in ('issued', 'acknowledged') and ((${t.status} = 'acknowledged') = (${t.acknowledgedAt} is not null)) and ((${t.acknowledgedAt} is null) = (${t.acknowledgedBy} is null)) and (${t.ackNote} is null or char_length(${t.ackNote}) <= 300) and ${t.version} >= 1`,
    ),
  ],
);
export type Transmittal = typeof projectTransmittals.$inferSelect;

export const projectTransmittalItems = pgTable(
  'project_transmittal_items',
  {
    transmittalId: text('transmittal_id')
      .notNull()
      .references(() => projectTransmittals.id),
    revisionId: text('revision_id')
      .notNull()
      .references(() => projectDrawingRevisions.id),
    drawingId: text('drawing_id')
      .notNull()
      .references(() => projectDrawings.id),
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.transmittalId, t.revisionId] }),
    index('project_transmittal_items_revision_idx').on(t.revisionId),
    check('project_transmittal_items_ck', sql`${t.position} between 1 and 50`),
  ],
);

export const projectRfis = pgTable(
  'project_rfis',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    number: integer('number').notNull(),
    subject: text('subject').notNull(),
    question: text('question').notNull(),
    drawingRevisionId: text('drawing_revision_id').references(() => projectDrawingRevisions.id),
    assigneeKind: text('assignee_kind').$type<AssigneeKind>().notNull(),
    /** The member who answers; null when the client does. */
    assigneeId: text('assignee_id'),
    dueOn: date('due_on').notNull(),
    status: text('status').$type<RfiStatus>().notNull(),
    /** The answer; the client's words when the client answered (personal data, §8). */
    answer: text('answer'),
    answeredBy: text('answered_by'),
    answeredAt: ts('answered_at'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    closeNote: text('close_note'),
    raisedBy: text('raised_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('project_rfis_number_uq').on(t.projectId, t.number),
    index('project_rfis_project_idx').on(t.projectId, t.status, t.dueOn),
    index('project_rfis_answered_by_idx').on(t.answeredBy),
    check(
      'project_rfis_ck',
      sql`${t.number} >= 1 and char_length(${t.subject}) between 3 and 120 and char_length(${t.question}) between 5 and 2000 and ${t.assigneeKind} in ('member', 'client') and ((${t.assigneeKind} = 'member') = (${t.assigneeId} is not null)) and ${t.dueOn} between '2000-01-01' and '2100-12-31' and ${t.status} in ('open', 'answered', 'closed') and (${t.answer} is null or char_length(${t.answer}) <= 2000) and (${t.closeNote} is null or char_length(${t.closeNote}) <= 500) and ${t.version} >= 1`,
    ),
    check(
      'project_rfis_steps_ck',
      sql`((${t.answer} is null) = (${t.answeredAt} is null)) and ((${t.answeredAt} is null) = (${t.answeredBy} is null)) and (${t.status} <> 'open' or ${t.answer} is null) and (${t.status} <> 'answered' or ${t.answer} is not null) and ((${t.status} = 'closed') = (${t.closedAt} is not null)) and ((${t.closedAt} is null) = (${t.closedBy} is null))`,
    ),
  ],
);
export type Rfi = typeof projectRfis.$inferSelect;
