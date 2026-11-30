// Calendars (docs/design/scheduling.md §2): resources, their weekly hours and time off. Writes to
// a calendar lock its resource row, the same lock bookings check under (S1).
import { AppError, newId } from '@platform/kernel';
import { and, asc, eq, gt, inArray, lt } from 'drizzle-orm';
import { hoursProblems, type BookingType, type Hours } from './rules';
import {
  schedulingBookings,
  schedulingHours,
  schedulingResources,
  schedulingTimeOff,
  type ResourceKind,
  type ResourceStatus,
} from './schema';
import { notFound, type Actor, type Resource, type Store, type Tx } from './store';

export interface ResourceInput {
  name: string;
  skills: BookingType[];
  status: ResourceStatus;
}

/** Vendors serve site visits and quick jobs; staff are set up by Ops. */
export const VENDOR_SKILLS: BookingType[] = ['site_visit', 'quick_job'];

/** Upcoming time off listed at most (FS-06): far more than a calendar keeps ahead. */
const TIME_OFF_LISTED = 200;

export function createCalendars(store: Store) {
  const { db, clock } = store;

  async function lock(tx: Tx, id: string): Promise<Resource> {
    const [row] = await tx
      .select()
      .from(schedulingResources)
      .where(eq(schedulingResources.id, id))
      .for('update');
    if (!row) throw notFound('calendar');
    return row;
  }

  async function insert(
    tx: Tx,
    kind: ResourceKind,
    ref: string,
    input: ResourceInput,
    actor: Actor,
  ) {
    const now = clock.now();
    const [row] = await tx
      .insert(schedulingResources)
      .values({
        id: newId('rsc'),
        kind,
        ref,
        ...input,
        createdBy: actor.id ?? actor.type,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new AppError('CONFLICT', 409, 'That person or organisation has a calendar.');
    await store.audit(tx, actor, 'scheduling.resource.created', row.id, { kind, ref, ...input });
    return row;
  }

  async function byRef(kind: ResourceKind, ref: string): Promise<Resource | undefined> {
    const [row] = await db
      .select()
      .from(schedulingResources)
      .where(and(eq(schedulingResources.kind, kind), eq(schedulingResources.ref, ref)));
    return row;
  }

  async function byId(id: string): Promise<Resource> {
    return store.resource(id);
  }

  return {
    lock,
    byRef,
    byId,

    list(filter: { kind?: ResourceKind | undefined } = {}) {
      return db
        .select()
        .from(schedulingResources)
        .where(filter.kind ? eq(schedulingResources.kind, filter.kind) : undefined)
        .orderBy(asc(schedulingResources.name));
    },

    create: (kind: ResourceKind, ref: string, input: ResourceInput, actor: Actor) =>
      db.transaction((tx) => insert(tx, kind, ref, input, actor)),

    /** A vendor's calendar, created the first time the vendor sets hours. */
    async ensureVendor(orgId: string, name: string, actor: Actor): Promise<Resource> {
      const existing = await byRef('vendor', orgId);
      if (existing) return existing;
      return db.transaction(async (tx) => {
        const [raced] = await tx
          .select()
          .from(schedulingResources)
          .where(and(eq(schedulingResources.kind, 'vendor'), eq(schedulingResources.ref, orgId)));
        return (
          raced ??
          insert(tx, 'vendor', orgId, { name, skills: VENDOR_SKILLS, status: 'active' }, actor)
        );
      });
    },

    async update(id: string, input: ResourceInput, actor: Actor): Promise<Resource> {
      return db.transaction(async (tx) => {
        await lock(tx, id);
        const [row] = await tx
          .update(schedulingResources)
          .set({ ...input, updatedAt: clock.now() })
          .where(eq(schedulingResources.id, id))
          .returning();
        await store.audit(tx, actor, 'scheduling.resource.updated', id, input);
        return row as Resource;
      });
    },

    hoursOf: (resourceId: string, tx: Store['db'] | Tx = db) =>
      tx
        .select()
        .from(schedulingHours)
        .where(eq(schedulingHours.resourceId, resourceId))
        .orderBy(asc(schedulingHours.weekday), asc(schedulingHours.startMinute)),

    /** Replaces the week; existing bookings stand (design §7). */
    async setHours(resourceId: string, hours: Hours[], actor: Actor) {
      const problems = hoursProblems(hours);
      if (problems.length > 0) {
        throw new AppError('HOURS_INVALID', 422, problems[0]?.message ?? 'Invalid.', { problems });
      }
      return db.transaction(async (tx) => {
        await lock(tx, resourceId);
        await tx.delete(schedulingHours).where(eq(schedulingHours.resourceId, resourceId));
        if (hours.length > 0) {
          await tx.insert(schedulingHours).values(hours.map((h) => ({ ...h, resourceId })));
        }
        await store.audit(tx, actor, 'scheduling.hours.set', resourceId, { hours });
        return hours;
      });
    },

    timeOffOf: (resourceId: string, from: Date) =>
      db
        .select()
        .from(schedulingTimeOff)
        .where(
          and(eq(schedulingTimeOff.resourceId, resourceId), gt(schedulingTimeOff.endsAt, from)),
        )
        .orderBy(asc(schedulingTimeOff.startsAt)),

    /** Time off not yet over, soonest first: what a calendar's owner sees and may remove (FS-06). */
    upcomingTimeOff: (resourceId: string) =>
      db
        .select()
        .from(schedulingTimeOff)
        .where(
          and(
            eq(schedulingTimeOff.resourceId, resourceId),
            gt(schedulingTimeOff.endsAt, clock.now()),
          ),
        )
        .orderBy(asc(schedulingTimeOff.startsAt))
        .limit(TIME_OFF_LISTED),

    /** Refused over confirmed bookings: move or cancel them first (design §2). */
    async addTimeOff(
      resourceId: string,
      input: { startsAt: Date; endsAt: Date; reason: string },
      actor: Actor,
    ) {
      if (input.endsAt <= input.startsAt) {
        throw new AppError('TIME_OFF_INVALID', 422, 'Time off ends after it starts.');
      }
      return db.transaction(async (tx) => {
        await lock(tx, resourceId);
        const clashes = await tx
          .select({ id: schedulingBookings.id })
          .from(schedulingBookings)
          .where(
            and(
              eq(schedulingBookings.resourceId, resourceId),
              inArray(schedulingBookings.status, ['confirmed']),
              lt(schedulingBookings.startsAt, input.endsAt),
              gt(schedulingBookings.endsAt, input.startsAt),
            ),
          );
        if (clashes.length > 0) {
          const bookings = clashes.map((c) => c.id);
          throw new AppError(
            'TIME_OFF_CLASHES',
            409,
            'Move or cancel the bookings in that time first.',
            { bookings },
          );
        }
        const [row] = await tx
          .insert(schedulingTimeOff)
          .values({
            id: newId('tof'),
            resourceId,
            ...input,
            createdBy: actor.id ?? actor.type,
            createdAt: clock.now(),
          })
          .returning();
        await store.audit(tx, actor, 'scheduling.time_off.added', resourceId, {
          ...input,
          id: row?.id,
        });
        return row as typeof schedulingTimeOff.$inferSelect;
      });
    },

    async removeTimeOff(resourceId: string, id: string, actor: Actor) {
      return db.transaction(async (tx) => {
        await lock(tx, resourceId);
        const removed = await tx
          .delete(schedulingTimeOff)
          .where(and(eq(schedulingTimeOff.id, id), eq(schedulingTimeOff.resourceId, resourceId)))
          .returning();
        if (removed.length === 0) throw notFound('time off');
        await store.audit(tx, actor, 'scheduling.time_off.removed', resourceId, { id });
      });
    },
  };
}

export type Calendars = ReturnType<typeof createCalendars>;
