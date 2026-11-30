// A contracted project's site safety (docs/design/site-safety.md §2; migration 0241): incidents and
// near misses, toolbox talks, safety checklists and permits to work. Crew are Network's ids only;
// photos are Media's ids. Talks and checks are kept as made, a closed incident or permit is final
// (triggers); the checks keep each status with the fields it needs.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  boolean,
} from 'drizzle-orm/pg-core';
import type {
  CheckedItem,
  IncidentKind,
  IncidentStatus,
  PermitKind,
  PermitStatus,
  Severity,
} from './safety-rules';
import { projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const inDates = (column: unknown) => sql`${column} between '2000-01-01' and '2100-12-31'`;

export const projectSafetyIncidents = pgTable(
  'project_safety_incidents',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    kind: text('kind').$type<IncidentKind>().notNull(),
    severity: text('severity').$type<Severity>().notNull(),
    title: text('title').notNull(),
    detail: text('detail').notNull(),
    location: text('location'),
    occurredAt: ts('occurred_at').notNull(),
    /** The crew involved, Network's ids from the business's roster (S3). */
    crewIds: text('crew_ids').array().notNull(),
    photoIds: text('photo_ids').array().notNull(),
    actions: text('actions'),
    status: text('status').$type<IncidentStatus>().notNull(),
    closure: text('closure'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    reportedBy: text('reported_by').notNull(),
    /** Whether S7's event went to the owners. */
    notified: boolean('notified').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    index('project_safety_incidents_project_idx').on(t.projectId, t.status, t.occurredAt),
    check(
      'project_safety_incidents_ck',
      sql`${t.kind} in ('incident', 'near_miss') and ${t.severity} in ('minor', 'moderate', 'serious', 'fatal') and char_length(${t.title}) between 3 and 120 and char_length(${t.detail}) between 1 and 2000 and (${t.location} is null or char_length(${t.location}) <= 120) and (${t.actions} is null or char_length(${t.actions}) <= 2000) and cardinality(${t.crewIds}) <= 50 and cardinality(${t.photoIds}) <= 20 and ${t.status} in ('open', 'closed') and ((${t.status} = 'closed') = (${t.closedAt} is not null)) and ((${t.closedAt} is null) = (${t.closedBy} is null)) and ((${t.closedAt} is null) = (${t.closure} is null)) and (${t.closure} is null or char_length(${t.closure}) between 3 and 1000) and ${t.version} >= 1`,
    ),
  ],
);
export type SafetyIncident = typeof projectSafetyIncidents.$inferSelect;

export const projectToolboxTalks = pgTable(
  'project_toolbox_talks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    topic: text('topic').notNull(),
    heldOn: date('held_on').notNull(),
    notes: text('notes'),
    /** Who attended, Network's ids from the business's roster. */
    crewIds: text('crew_ids').array().notNull(),
    photoId: text('photo_id'),
    recordedBy: text('recorded_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('project_toolbox_talks_project_idx').on(t.projectId, t.heldOn),
    check(
      'project_toolbox_talks_ck',
      sql`char_length(${t.topic}) between 3 and 120 and ${inDates(t.heldOn)} and (${t.notes} is null or char_length(${t.notes}) <= 1000) and cardinality(${t.crewIds}) between 1 and 200`,
    ),
  ],
);
export type ToolboxTalk = typeof projectToolboxTalks.$inferSelect;

export const projectSafetyChecks = pgTable(
  'project_safety_checks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    /** The Templates checklist and its published version, as checked (S8). */
    templateId: text('template_id').notNull(),
    templateVersion: integer('template_version').notNull(),
    templateName: text('template_name').notNull(),
    checkedOn: date('checked_on').notNull(),
    items: jsonb('items').$type<CheckedItem[]>().notNull(),
    failed: integer('failed').notNull(),
    photoIds: text('photo_ids').array().notNull(),
    recordedBy: text('recorded_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('project_safety_checks_project_idx').on(t.projectId, t.checkedOn),
    check(
      'project_safety_checks_ck',
      sql`${t.templateVersion} >= 1 and char_length(${t.templateName}) between 1 and 200 and ${inDates(t.checkedOn)} and jsonb_typeof(${t.items}) = 'array' and jsonb_array_length(${t.items}) between 1 and 1200 and ${t.failed} >= 0 and cardinality(${t.photoIds}) <= 20`,
    ),
  ],
);
export type SafetyCheck = typeof projectSafetyChecks.$inferSelect;

export const projectWorkPermits = pgTable(
  'project_work_permits',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    kind: text('kind').$type<PermitKind>().notNull(),
    description: text('description').notNull(),
    location: text('location'),
    precautions: text('precautions'),
    crewIds: text('crew_ids').array().notNull(),
    validFrom: ts('valid_from').notNull(),
    validUntil: ts('valid_until').notNull(),
    /** Who issued it: the member who signed in (S9). */
    issuedBy: text('issued_by').notNull(),
    issuedAt: ts('issued_at').notNull(),
    status: text('status').$type<PermitStatus>().notNull(),
    closure: text('closure'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    version: integer('version').notNull(),
  },
  (t) => [
    index('project_work_permits_project_idx').on(t.projectId, t.status, t.validUntil),
    check(
      'project_work_permits_ck',
      sql`${t.kind} in ('hot_work', 'height', 'confined_space', 'electrical', 'excavation', 'lifting', 'other') and char_length(${t.description}) between 5 and 500 and (${t.location} is null or char_length(${t.location}) <= 120) and (${t.precautions} is null or char_length(${t.precautions}) <= 1000) and cardinality(${t.crewIds}) <= 50 and ${t.validUntil} > ${t.validFrom} and ${t.status} in ('active', 'closed') and ((${t.status} = 'closed') = (${t.closedAt} is not null)) and ((${t.closedAt} is null) = (${t.closedBy} is null)) and ((${t.closedAt} is null) = (${t.closure} is null)) and (${t.closure} is null or char_length(${t.closure}) between 3 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type WorkPermit = typeof projectWorkPermits.$inferSelect;
