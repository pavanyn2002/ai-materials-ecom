// A contracted project's schedule (docs/design/project-schedule.md §2; migration 0198): its start
// and version, its tasks with the site's progress, their dependencies, the BOQ rows each task
// needs (only the BOQ's id and a row number: the BOQ is Commerce's), and the baselines kept as
// made. No money, no personal data beyond member ids.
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
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { projectMilestones, projects } from './schema';
import type { BaselineTask } from './schedule-track';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** T3: one document a project, replaced whole under its version. */
export const projectSchedules = pgTable(
  'project_schedules',
  {
    projectId: text('project_id')
      .primaryKey()
      .references(() => projects.id),
    /** The vendor business that owns the project (T1). */
    orgId: text('org_id').notNull(),
    startDate: date('start_date').notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [check('project_schedules_ck', sql`${t.version} >= 1`)],
);

export type ProjectSchedule = typeof projectSchedules.$inferSelect;

export const projectScheduleTasks = pgTable(
  'project_schedule_tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The business's own short code for the task, unique in the project: dependencies name it. */
    code: text('code').notNull(),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    durationDays: integer('duration_days').notNull(),
    milestoneId: text('milestone_id').references(() => projectMilestones.id),
    notBefore: date('not_before'),
    crewSize: integer('crew_size'),
    note: text('note'),
    /** T5: what the site recorded; the plan's save never touches these. */
    actualStart: date('actual_start'),
    actualFinish: date('actual_finish'),
    percentComplete: integer('percent_complete').notNull().default(0),
    progressBy: text('progress_by'),
    progressAt: ts('progress_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_schedule_tasks_code_uq').on(t.projectId, t.code),
    index('project_schedule_tasks_project_idx').on(t.projectId, t.position),
    check(
      'project_schedule_tasks_ck',
      sql`char_length(${t.code}) between 1 and 20 and char_length(${t.name}) between 2 and 120 and ${t.durationDays} between 1 and 1000 and (${t.crewSize} is null or ${t.crewSize} between 0 and 500) and (${t.note} is null or char_length(${t.note}) <= 300) and ${t.percentComplete} between 0 and 100 and (${t.actualFinish} is null or (${t.actualStart} is not null and ${t.actualFinish} >= ${t.actualStart})) and ((${t.actualFinish} is not null) = (${t.percentComplete} = 100)) and (${t.percentComplete} = 0 or ${t.actualStart} is not null)`,
    ),
  ],
);

export type ScheduleTask = typeof projectScheduleTasks.$inferSelect;

/** T4: a finish-to-start dependency with a wait in working days. */
export const projectScheduleLinks = pgTable(
  'project_schedule_links',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    predecessorId: text('predecessor_id')
      .notNull()
      .references(() => projectScheduleTasks.id, { onDelete: 'cascade' }),
    successorId: text('successor_id')
      .notNull()
      .references(() => projectScheduleTasks.id, { onDelete: 'cascade' }),
    lagDays: integer('lag_days').notNull(),
  },
  (t) => [
    uniqueIndex('project_schedule_links_uq').on(t.predecessorId, t.successorId),
    index('project_schedule_links_project_idx').on(t.projectId),
    check(
      'project_schedule_links_ck',
      sql`${t.predecessorId} <> ${t.successorId} and ${t.lagDays} between 0 and 60`,
    ),
  ],
);

export type ScheduleLink = typeof projectScheduleLinks.$inferSelect;

/** T8: a BOQ row a task needs on site; the BOQ is the business's, kept by Commerce. */
export const projectScheduleNeeds = pgTable(
  'project_schedule_needs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    taskId: text('task_id')
      .notNull()
      .references(() => projectScheduleTasks.id, { onDelete: 'cascade' }),
    boqId: text('boq_id').notNull(),
    rowNo: integer('row_no').notNull(),
  },
  (t) => [
    uniqueIndex('project_schedule_needs_uq').on(t.taskId, t.boqId, t.rowNo),
    index('project_schedule_needs_project_idx').on(t.projectId),
    check('project_schedule_needs_ck', sql`${t.rowNo} between 1 and 1000`),
  ],
);

export type ScheduleNeed = typeof projectScheduleNeeds.$inferSelect;

/** T7: the plan's dates as frozen, numbered in the project; append-only by trigger. */
export const projectScheduleBaselines = pgTable(
  'project_schedule_baselines',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    number: integer('number').notNull(),
    setBy: text('set_by').notNull(),
    setAt: ts('set_at').notNull(),
    reason: text('reason'),
    startDate: date('start_date').notNull(),
    finishDate: date('finish_date').notNull(),
    tasks: jsonb('tasks').$type<BaselineTask[]>().notNull(),
  },
  (t) => [
    uniqueIndex('project_schedule_baselines_uq').on(t.projectId, t.number),
    check(
      'project_schedule_baselines_ck',
      sql`${t.number} >= 1 and (${t.reason} is null or char_length(${t.reason}) between 1 and 300) and jsonb_typeof(${t.tasks}) = 'array' and jsonb_array_length(${t.tasks}) >= 1`,
    ),
  ],
);

export type ScheduleBaseline = typeof projectScheduleBaselines.$inferSelect;
