// A site's crew days, attendance and milestone task lists (docs/design/crew-attendance.md §3). Crew
// ids are Network's (`ncr_…`), reached only through its service; nothing here names a crew
// member, so no personal data sits in these tables beyond the check-in photo's id.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { projectMilestones, projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const ISO_DATE = (column: unknown) => sql`${column} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;

/** Who is expected on site on a day: the supervisor's plan. */
export const projectCrewDays = pgTable(
  'project_crew_days',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    /** The India date. */
    workDate: text('work_date').notNull(),
    crewId: text('crew_id').notNull(),
    assignedBy: text('assigned_by').notNull(),
    assignedAt: ts('assigned_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_crew_days_uq').on(t.projectId, t.workDate, t.crewId),
    check('project_crew_days_date_ck', ISO_DATE(t.workDate)),
  ],
);

/** C3: a check-in as the phone captured it, recorded once per business and client id. */
export const projectCheckins = pgTable(
  'project_checkins',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    /** Made on the phone when it was captured (a UUID). */
    clientId: text('client_id').notNull(),
    /** SHA-256 of the photo and the sorted crew: a replay matches it, a clash does not. */
    fingerprint: text('fingerprint').notNull(),
    /** C5: the India date of the capture. */
    workDate: text('work_date').notNull(),
    /** The phone's time, as it was told. */
    capturedAt: ts('captured_at').notNull(),
    /** Our clock minus the phone's when it sent the batch (bounded); the day is by ours (C5). */
    clockOffsetMs: integer('clock_offset_ms').notNull().default(0),
    receivedAt: ts('received_at').notNull(),
    recordedBy: text('recorded_by').notNull(),
    photoId: text('photo_id').notNull(),
    crewIds: text('crew_ids').array().notNull(),
    /** FG-27 (attendance-detail.md AD1): checking the crew in, or out. */
    kind: text('kind').$type<CheckinKind>().notNull().default('in'),
  },
  (t) => [
    uniqueIndex('project_checkins_client_uq').on(t.orgId, t.clientId),
    check('project_checkins_kind_ck', sql`${t.kind} in ('in', 'out')`),
    // C5: a photo belongs to one check-in only.
    uniqueIndex('project_checkins_photo_uq').on(t.photoId),
    index('project_checkins_project_idx').on(t.projectId, t.workDate),
    check('project_checkins_date_ck', ISO_DATE(t.workDate)),
  ],
);

/** C3: who was present on a day, once each. */
export const projectAttendance = pgTable(
  'project_attendance',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    workDate: text('work_date').notNull(),
    crewId: text('crew_id').notNull(),
    checkinId: text('checkin_id')
      .notNull()
      .references(() => projectCheckins.id),
  },
  (t) => [
    uniqueIndex('project_attendance_uq').on(t.projectId, t.workDate, t.crewId),
    check('project_attendance_date_ck', ISO_DATE(t.workDate)),
  ],
);

/**
 * FG-27 (attendance-detail.md AD3, AD5): the supervisor's half day and overtime minutes (null:
 * from the hours) for a crew member's day, beside the attendance, which is kept as recorded.
 */
export const projectAttendanceAdjustments = pgTable(
  'project_attendance_adjustments',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    workDate: text('work_date').notNull(),
    crewId: text('crew_id').notNull(),
    halfDay: boolean('half_day').notNull(),
    overtimeMinutes: integer('overtime_minutes'),
    adjustedBy: text('adjusted_by').notNull(),
    adjustedAt: ts('adjusted_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_attendance_adjustments_uq').on(t.projectId, t.workDate, t.crewId),
    index('project_attendance_adjustments_crew_idx').on(t.orgId, t.crewId, t.workDate),
    check(
      'project_attendance_adjustments_ck',
      sql`(${t.overtimeMinutes} is null or ${t.overtimeMinutes} between 0 and 720) and ${ISO_DATE(t.workDate)}`,
    ),
  ],
);

export type CheckinKind = 'in' | 'out';

/** FG-27 (AD1, AD2): each crew member's ins and outs of a day, for its hours. */
export const projectAttendanceMarks = pgTable(
  'project_attendance_marks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    orgId: text('org_id').notNull(),
    workDate: text('work_date').notNull(),
    crewId: text('crew_id').notNull(),
    checkinId: text('checkin_id')
      .notNull()
      .references(() => projectCheckins.id),
    kind: text('kind').$type<CheckinKind>().notNull(),
    /** The capture time corrected by the phone's clock (C5). */
    at: ts('at').notNull(),
  },
  (t) => [
    uniqueIndex('project_attendance_marks_uq').on(t.checkinId, t.crewId),
    index('project_attendance_marks_crew_idx').on(t.orgId, t.crewId, t.workDate),
    check(
      'project_attendance_marks_ck',
      sql`${t.kind} in ('in', 'out') and ${ISO_DATE(t.workDate)}`,
    ),
  ],
);

/** C6, C7: a milestone's task list, copied from a `tasks` checklist, and an owner's override. */
export const projectTaskLists = pgTable(
  'project_task_lists',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => projectMilestones.id),
    templateId: text('template_id').notNull(),
    templateVersion: integer('template_version').notNull(),
    name: text('name').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    /** C6: the first tick on the list; never cleared, so a reopened list stays started. */
    startedAt: ts('started_at'),
    overrideReason: text('override_reason'),
    overriddenBy: text('overridden_by'),
    overriddenAt: ts('overridden_at'),
  },
  (t) => [
    uniqueIndex('project_task_lists_milestone_uq').on(t.milestoneId),
    check(
      'project_task_lists_override_ck',
      sql`(${t.overriddenAt} is null) = (${t.overrideReason} is null)`,
    ),
  ],
);

export const projectTasks = pgTable(
  'project_tasks',
  {
    id: text('id').primaryKey(),
    listId: text('list_id')
      .notNull()
      .references(() => projectTaskLists.id),
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => projectMilestones.id),
    position: integer('position').notNull(),
    label: text('label').notNull(),
    required: boolean('required').notNull(),
    doneAt: ts('done_at'),
    doneBy: text('done_by'),
  },
  (t) => [index('project_tasks_milestone_idx').on(t.milestoneId, t.position)],
);
