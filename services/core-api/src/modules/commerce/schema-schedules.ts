// Need-by schedules (docs/design/need-by.md; plan TD-23): a business's BOQ with the dates its
// rows are needed on site, who is responsible for each, the history of every date that moved and
// why, and the alerts raised to the business while a row is overdue, at risk or without a known
// lead time. The order-by dates are worked out from the offers each time; only the last one judged
// is kept, to explain a move. Migration 0174.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { AlertKind, AlertResolution } from './schedule-rules';
import { commerceBoqImports } from './schema-boqs';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A business's BOQ being scheduled: the city its goods go to, and when the sweep last judged it. */
export const commerceBoqSchedules = pgTable(
  'commerce_boq_schedules',
  {
    boqId: text('boq_id')
      .primaryKey()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    /** The business that owns the BOQ (purchasing.md P1): whose preparers hear of its alerts. */
    buyerOrgId: text('buyer_org_id').notNull(),
    /** Where the goods go: the buy box's city for each row's lead time and transit. */
    city: text('city').notNull(),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /** When the sweep last judged its rows; null: judge it at the next sweep. */
    checkedAt: ts('checked_at'),
  },
  (t) => [
    index('commerce_boq_schedules_org_idx').on(t.buyerOrgId),
    index('commerce_boq_schedules_checked_idx').on(t.checkedAt),
    check(
      'commerce_boq_schedules_ck',
      sql`char_length(${t.city}) between 2 and 100 and ${t.version} >= 1`,
    ),
  ],
);

export type BoqSchedule = typeof commerceBoqSchedules.$inferSelect;

/** One row's need-by date, its responsible member, and the order-by date last judged for it. */
export const commerceNeedDates = pgTable(
  'commerce_need_dates',
  {
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqSchedules.boqId, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    needBy: date('need_by').notNull(),
    /** The member responsible for buying the row: the one who set its date. */
    purchaserId: text('purchaser_id').notNull(),
    setAt: ts('set_at').notNull(),
    /** The order-by date the sweep last worked out, and its working days; null until judged. */
    plannedOrderBy: date('planned_order_by'),
    plannedDays: integer('planned_days'),
  },
  (t) => [
    primaryKey({ columns: [t.boqId, t.rowNo] }),
    check(
      'commerce_need_dates_ck',
      sql`${t.rowNo} between 1 and 1000 and (${t.plannedOrderBy} is null) = (${t.plannedDays} is null) and (${t.plannedDays} is null or ${t.plannedDays} >= 0)`,
    ),
  ],
);

export type NeedDate = typeof commerceNeedDates.$inferSelect;

export const SCHEDULE_CHANGE_KINDS = ['need_by', 'order_by'] as const;
export type ScheduleChangeKind = (typeof SCHEDULE_CHANGE_KINDS)[number];

/** Why an order-by date moved: its working days before and after. */
export interface ScheduleChangeDetail {
  daysBefore: number | null;
  daysAfter: number | null;
}

/**
 * Every need-by date set, moved or cleared by a member (with their reason), and every order-by date
 * the sweep found moved (a lead time changed, a seller gone). Append-only: a trigger refuses an
 * update, and a deletion while its BOQ is kept.
 */
export const commerceScheduleChanges = pgTable(
  'commerce_schedule_changes',
  {
    id: text('id').primaryKey(),
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    kind: text('kind').$type<ScheduleChangeKind>().notNull(),
    before: date('before'),
    after: date('after'),
    reason: text('reason'),
    detail: jsonb('detail').$type<ScheduleChangeDetail>(),
    /** `user` for a member's change, `system` for the sweep's. */
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    changedAt: ts('changed_at').notNull(),
  },
  (t) => [
    index('commerce_schedule_changes_boq_idx').on(t.boqId, t.changedAt),
    check(
      'commerce_schedule_changes_ck',
      sql`${t.rowNo} between 1 and 1000 and ${t.kind} in ('need_by', 'order_by') and ${t.before} is distinct from ${t.after} and (${t.reason} is null or char_length(${t.reason}) between 1 and 300) and ((${t.actorType} = 'system') = (${t.actorId} is null))`,
    ),
  ],
);

export type ScheduleChange = typeof commerceScheduleChanges.$inferSelect;

/**
 * An alert to the business that a row is overdue, at risk or without a known lead time: one open
 * per row and kind (a unique index), so a sweep running twice or retried raises it once; resolved
 * when the risk ends or moves, and kept.
 */
export const commerceScheduleAlerts = pgTable(
  'commerce_schedule_alerts',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    kind: text('kind').$type<AlertKind>().notNull(),
    needBy: date('need_by').notNull(),
    /** Null for a row without a known lead time. */
    orderBy: date('order_by'),
    /** The IST day it was raised. */
    raisedOn: date('raised_on').notNull(),
    raisedAt: ts('raised_at').notNull(),
    resolvedAt: ts('resolved_at'),
    resolution: text('resolution').$type<AlertResolution>(),
  },
  (t) => [
    uniqueIndex('commerce_schedule_alerts_open_uq')
      .on(t.boqId, t.rowNo, t.kind)
      .where(sql`${t.resolvedAt} is null`),
    index('commerce_schedule_alerts_org_idx')
      .on(t.buyerOrgId, t.raisedAt)
      .where(sql`${t.resolvedAt} is null`),
    check(
      'commerce_schedule_alerts_ck',
      sql`${t.rowNo} between 1 and 1000 and ${t.kind} in ('overdue', 'at_risk', 'lead_time_unknown') and ((${t.kind} = 'lead_time_unknown') = (${t.orderBy} is null)) and ((${t.resolvedAt} is null) = (${t.resolution} is null)) and (${t.resolution} is null or ${t.resolution} in ('ordered', 'changed', 'cleared', 'not_needed', 'discarded', 'site_closed'))`,
    ),
  ],
);

export type ScheduleAlert = typeof commerceScheduleAlerts.$inferSelect;
