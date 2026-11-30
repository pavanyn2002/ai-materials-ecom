// Scheduling tables (docs/design/scheduling.md §2). No personal data: a site's address is an
// Identity address id, and a booking names its subject by id.
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { BookingType } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type ResourceKind = 'staff' | 'vendor';
export type ResourceStatus = 'active' | 'inactive';
export type BookingStatus = 'confirmed' | 'rescheduled' | 'cancelled' | 'completed' | 'no_show';
export type ChangedBy = 'customer' | 'vendor' | 'staff' | 'system';

export const schedulingResources = pgTable(
  'scheduling_resources',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<ResourceKind>().notNull(),
    /** `usr_…` for staff, `org_…` for a vendor. */
    ref: text('ref').notNull(),
    name: text('name').notNull(),
    skills: text('skills').array().$type<BookingType[]>().notNull(),
    status: text('status').$type<ResourceStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [uniqueIndex('scheduling_resources_ref_uq').on(t.kind, t.ref)],
);

/** Weekly hours in IST minutes (S3); replaced as a whole. */
export const schedulingHours = pgTable(
  'scheduling_hours',
  {
    resourceId: text('resource_id')
      .notNull()
      .references(() => schedulingResources.id),
    weekday: integer('weekday').notNull(),
    startMinute: integer('start_minute').notNull(),
    endMinute: integer('end_minute').notNull(),
  },
  (t) => [primaryKey({ columns: [t.resourceId, t.weekday, t.startMinute] })],
);

export const schedulingTimeOff = pgTable(
  'scheduling_time_off',
  {
    id: text('id').primaryKey(),
    resourceId: text('resource_id')
      .notNull()
      .references(() => schedulingResources.id),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('scheduling_time_off_resource_idx').on(t.resourceId, t.startsAt)],
);

export const schedulingBookings = pgTable(
  'scheduling_bookings',
  {
    id: text('id').primaryKey(),
    resourceId: text('resource_id')
      .notNull()
      .references(() => schedulingResources.id),
    type: text('type').$type<BookingType>().notNull(),
    status: text('status').$type<BookingStatus>().notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    blockedFrom: ts('blocked_from').notNull(),
    blockedUntil: ts('blocked_until').notNull(),
    subjectKind: text('subject_kind').$type<'user' | 'org'>().notNull(),
    subjectRef: text('subject_ref').notNull(),
    contextRef: text('context_ref'),
    locationRef: text('location_ref'),
    joinUrl: text('join_url'),
    /**
     * The meeting's key at the video provider: the booking it was first made for, kept when the
     * booking is rescheduled (video-meetings.md V1). Null when the booking has no meeting.
     */
    meetingRef: text('meeting_ref'),
    /** When the meeting next needs bringing in line with the booking; null when it is (V3). */
    meetingSyncAt: ts('meeting_sync_at'),
    meetingAttempts: integer('meeting_attempts').notNull().default(0),
    rescheduledFrom: text('rescheduled_from'),
    cancelReason: text('cancel_reason'),
    changedBy: text('changed_by').$type<ChangedBy>(),
    reminded24hAt: ts('reminded_24h_at'),
    reminded1hAt: ts('reminded_1h_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('scheduling_bookings_resource_idx').on(t.resourceId, t.blockedFrom),
    index('scheduling_bookings_due_idx').on(t.status, t.startsAt),
    index('scheduling_bookings_subject_idx').on(t.subjectRef, t.startsAt),
    index('scheduling_bookings_meeting_sync_idx')
      .on(t.meetingSyncAt)
      .where(sql`${t.meetingSyncAt} is not null`),
  ],
);
