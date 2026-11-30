// Bookings (docs/design/scheduling.md §3, §4): free slots, booking with the pool for
// consultations, reschedule, cancel, complete. The database refuses overlaps (S1); this code
// turns that refusal into SLOT_TAKEN, or tries the next colleague in the pool.
import { AppError, newId } from '@platform/kernel';
import { reportError } from '@platform/telemetry';
import { and, asc, count, desc, eq, gt, gte, inArray, lt } from 'drizzle-orm';
import type { Calendars } from './calendars';
import { hasMeeting, meetingTitle } from './meetings';
import {
  beforeCutoff,
  blockedRange,
  istDate,
  lengthOf,
  slotsFor,
  TYPES,
  type BookingType,
  type Range,
  type TypeRules,
} from './rules';
import { schedulingBookings, schedulingResources, type ChangedBy } from './schema';
import {
  BOOKING,
  isOverlap,
  notFound,
  type Actor,
  type Booking,
  type Resource,
  type Store,
  type Tx,
} from './store';
import { VideoUnavailableError, type VideoMeetings } from './video';

export interface Subject {
  kind: 'user' | 'org';
  ref: string;
}

export interface BookInput {
  type: BookingType;
  startsAt: Date;
  /** Quick jobs only: how long the job takes. */
  minutes?: number | undefined;
  /** Required except for consultations, which come from the pool. */
  resourceId?: string | undefined;
  subject: Subject;
  contextRef?: string | undefined;
  locationRef?: string | undefined;
  /** Set by reschedule: the booking this one replaces. */
  rescheduledFrom?: string | undefined;
  /**
   * In-process callers only (quick-job dispatch by Ops, quick-jobs.md §3): book inside the type's
   * notice. Working hours, time off, buffers and other bookings still apply (S1, S2).
   */
  waiveNotice?: boolean | undefined;
  /** Made by `prepare` before any transaction: the booking's id and its video link. */
  meeting?: Meeting | undefined;
  /** Set by reschedule: the meeting moves with the booking (video-meetings.md V1). */
  meetingRef?: string | undefined;
}

/** A booking's id and video link, made before the booking's transaction (design §7). */
export interface Meeting {
  bookingId: string;
  joinUrl: string | null;
}

interface Steps {
  /** Runs first in the transaction, e.g. releasing the booking being replaced. */
  before?: (tx: Tx) => Promise<void>;
  after: (tx: Tx, booking: Booking, resource: Resource) => Promise<void>;
}

const slotTaken = () =>
  new AppError('SLOT_TAKEN', 409, 'That time was just taken; choose another.');
const notOffered = () =>
  new AppError('SLOT_UNAVAILABLE', 422, 'That time is not free on this calendar.');
const minutesOf = (b: Booking) => (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000;

export function createBookings(
  store: Store,
  calendars: Calendars,
  video: VideoMeetings,
  options: {
    inTransaction?: boolean;
    /** Each type's rules in force (its settings), the cutoff at `at`; the shipped ones unset. */
    rulesOf?: ((type: BookingType, at?: Date) => TypeRules) | undefined;
    /** The product's name now, for meeting titles (S4); the shipped one when unset. */
    product?: (() => string) | undefined;
  } = {},
) {
  const { db, clock } = store;
  const rulesOf = options.rulesOf ?? ((type: BookingType) => TYPES[type]);

  /** Time off and other confirmed bookings near the window, as blocked ranges. */
  async function busy(resourceId: string, window: Range, except?: string): Promise<Range[]> {
    const [offs, booked] = await Promise.all([
      calendars.timeOffOf(resourceId, window.from),
      db
        .select()
        .from(schedulingBookings)
        .where(
          and(
            eq(schedulingBookings.resourceId, resourceId),
            eq(schedulingBookings.status, 'confirmed'),
            lt(schedulingBookings.blockedFrom, window.until),
            gt(schedulingBookings.blockedUntil, window.from),
          ),
        ),
    ]);
    return [
      ...offs.map((o) => ({ from: o.startsAt, until: o.endsAt })),
      ...booked
        .filter((b) => b.id !== except)
        .map((b) => ({ from: b.blockedFrom, until: b.blockedUntil })),
    ];
  }

  function serves(resource: Resource, type: BookingType) {
    return (
      resource.status === 'active' &&
      resource.skills.includes(type) &&
      TYPES[type].resourceKinds.includes(resource.kind)
    );
  }

  /** Free slots of one calendar (S2). */
  async function freeSlots(
    resource: Resource,
    type: BookingType,
    fromDate: string,
    days: number,
    minutes = TYPES[type].minutes,
    except?: string,
    waiveNotice = false,
  ) {
    if (!serves(resource, type)) return [];
    const now = clock.now();
    const window = {
      from: new Date(Date.parse(`${fromDate}T00:00:00Z`) - 86_400_000),
      until: new Date(Date.parse(`${fromDate}T00:00:00Z`) + (days + 1) * 86_400_000),
    };
    const [hours, blocked] = await Promise.all([
      calendars.hoursOf(resource.id),
      busy(resource.id, window, except),
    ]);
    return slotsFor({
      type,
      minutes,
      hours,
      busy: blocked,
      fromDate,
      days,
      now,
      waiveNotice,
      rules: rulesOf(type),
    });
  }

  async function offers(
    resource: Resource,
    type: BookingType,
    startsAt: Date,
    minutes: number,
    except?: string,
    waiveNotice = false,
  ) {
    const slots = await freeSlots(
      resource,
      type,
      istDate(startsAt),
      1,
      minutes,
      except,
      waiveNotice,
    );
    return slots.some((slot) => slot.startsAt.getTime() === startsAt.getTime());
  }

  /** The pool for a consultation: free colleagues, fewest bookings that day first. */
  async function poolFor(type: BookingType, startsAt: Date, minutes: number): Promise<Resource[]> {
    const staff = (await calendars.list({ kind: 'staff' })).filter((r) => serves(r, type));
    if (staff.length === 0) return [];
    const day = istDate(startsAt);
    const dayStart = new Date(Date.parse(`${day}T00:00:00Z`) - 330 * 60_000);
    const loads = await db
      .select({ resourceId: schedulingBookings.resourceId, n: count() })
      .from(schedulingBookings)
      .where(
        and(
          inArray(
            schedulingBookings.resourceId,
            staff.map((r) => r.id),
          ),
          eq(schedulingBookings.status, 'confirmed'),
          gte(schedulingBookings.startsAt, dayStart),
          lt(schedulingBookings.startsAt, new Date(dayStart.getTime() + 86_400_000)),
        ),
      )
      .groupBy(schedulingBookings.resourceId);
    const load = (r: Resource) => loads.find((l) => l.resourceId === r.id)?.n ?? 0;
    const free: Resource[] = [];
    for (const r of staff) if (await offers(r, type, startsAt, minutes)) free.push(r);
    return free.sort((a, b) => load(a) - load(b) || a.id.localeCompare(b.id));
  }

  async function candidates(input: BookInput, minutes: number): Promise<Resource[]> {
    if (input.resourceId) {
      const resource = await store.resource(input.resourceId);
      if (!serves(resource, input.type)) {
        throw new AppError(
          'RESOURCE_UNSUITABLE',
          422,
          `This calendar does not take ${input.type} bookings.`,
        );
      }
      const free = await offers(
        resource,
        input.type,
        input.startsAt,
        minutes,
        undefined,
        input.waiveNotice ?? false,
      );
      if (!free) throw notOffered();
      return [resource];
    }
    if (input.type !== 'consult') {
      throw new AppError('RESOURCE_REQUIRED', 422, 'Name the calendar to book.');
    }
    const pool = await poolFor(input.type, input.startsAt, minutes);
    if (pool.length === 0) throw notOffered();
    return pool;
  }

  /**
   * The meeting's link before the booking commits. With the provider down the booking still
   * goes ahead without one: the meeting sync makes it and sends the invites (video-meetings.md
   * §7).
   */
  async function joinUrlFor(type: BookingType, id: string, startsAt: Date, minutes: number) {
    if (!rulesOf(type).video) return null;
    try {
      const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
      const title = meetingTitle(type, options.product?.());
      return (await video.create({ bookingId: id, startsAt, endsAt, title })).joinUrl;
    } catch (error) {
      if (!(error instanceof VideoUnavailableError)) throw error;
      reportError(error, { bookingId: id, step: 'video.create', status: error.status });
      return null;
    }
  }

  /** Inserts a confirmed booking on the first candidate the database accepts (S1). */
  async function insertOnFirstFree(
    input: BookInput,
    meeting: Meeting,
    minutes: number,
    pool: Resource[],
    actor: Actor,
    steps: Steps,
  ): Promise<Booking> {
    const blocked = blockedRange(input.type, input.startsAt, minutes, rulesOf(input.type));
    for (const resource of pool) {
      const meetingRef =
        input.meetingRef ??
        (hasMeeting(input.type, resource, rulesOf(input.type).video) ? meeting.bookingId : null);
      try {
        return await db.transaction(async (tx) => {
          await steps.before?.(tx);
          const now = clock.now();
          const [row] = await tx
            .insert(schedulingBookings)
            .values({
              id: meeting.bookingId,
              resourceId: resource.id,
              type: input.type,
              status: 'confirmed',
              startsAt: input.startsAt,
              endsAt: new Date(input.startsAt.getTime() + minutes * 60_000),
              blockedFrom: blocked.from,
              blockedUntil: blocked.until,
              subjectKind: input.subject.kind,
              subjectRef: input.subject.ref,
              contextRef: input.contextRef ?? null,
              locationRef: input.locationRef ?? null,
              joinUrl: meeting.joinUrl,
              // The meeting sync sends the invites, or the new time (V3).
              meetingRef,
              meetingSyncAt: meetingRef ? now : null,
              rescheduledFrom: input.rescheduledFrom ?? null,
              createdBy: actor.id ?? actor.type,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          const booking = row as Booking;
          await steps.after(tx, booking, resource);
          return booking;
        });
      } catch (error) {
        if (!isOverlap(error)) throw error;
      }
    }
    throw slotTaken();
  }

  /**
   * Books with the caller's prepared meeting, or makes one first and cancels it if the booking
   * fails. Inside a caller's transaction the meeting must be prepared: no network call here.
   */
  async function place(
    input: BookInput,
    minutes: number,
    pool: Resource[],
    actor: Actor,
    steps: Steps,
  ): Promise<Booking> {
    if (input.meeting) return insertOnFirstFree(input, input.meeting, minutes, pool, actor, steps);
    if (options.inTransaction && rulesOf(input.type).video) {
      throw new Error('Prepare the meeting before the transaction (bookings.prepare).');
    }
    const meeting = await prepare(input.type, input.startsAt, minutes);
    try {
      return await insertOnFirstFree(input, meeting, minutes, pool, actor, steps);
    } catch (error) {
      await release(meeting, input.type);
      throw error;
    }
  }

  /** The video link (a network call) and the booking id, before any transaction. */
  async function prepare(type: BookingType, startsAt: Date, minutes?: number): Promise<Meeting> {
    const length = minutes ?? lengthOf(type, undefined);
    const bookingId = newId('bkg');
    return { bookingId, joinUrl: await joinUrlFor(type, bookingId, startsAt, length) };
  }

  /**
   * Cancels the meeting of a booking that did not stand, also when its making seemed to fail (the
   * provider may have made it). Best effort: a leftover link is harmless.
   */
  async function release(meeting: Meeting, type: BookingType): Promise<void> {
    if (!rulesOf(type).video) return;
    try {
      await video.cancel({ bookingId: meeting.bookingId });
    } catch (error) {
      reportError(error, { bookingId: meeting.bookingId, step: 'video.cancel' });
    }
  }

  async function lockBooking(tx: Tx, id: string): Promise<Booking> {
    const [row] = await tx
      .select()
      .from(schedulingBookings)
      .where(eq(schedulingBookings.id, id))
      .for('update');
    if (!row) throw notFound('booking');
    return row;
  }

  async function move(
    tx: Tx,
    booking: Booking,
    to: Booking['status'],
    by: ChangedBy,
    reason: string | null,
  ) {
    BOOKING.assert(booking.status, to);
    const now = clock.now();
    // V3: a cancelled booking's meeting is deleted; a moved one's goes with its new booking.
    const meeting =
      to === 'cancelled' && booking.meetingRef
        ? { meetingSyncAt: now, meetingAttempts: 0 }
        : to === 'rescheduled'
          ? { meetingSyncAt: null, meetingAttempts: 0 }
          : {};
    const [row] = await tx
      .update(schedulingBookings)
      .set({ status: to, changedBy: by, cancelReason: reason, updatedAt: now, ...meeting })
      .where(eq(schedulingBookings.id, booking.id))
      .returning();
    return row as Booking;
  }

  /** S5: the subject or the vendor change a booking only before the type's cutoff. */
  function checkCutoff(booking: Booking, by: ChangedBy) {
    if (by === 'staff' || by === 'system') return;
    // C3: the cutoff in force when the booking was made, as the customer agreed to it.
    const rules = rulesOf(booking.type, booking.createdAt);
    if (!beforeCutoff(booking.type, booking.startsAt, clock.now(), rules)) {
      const hours = rules.cutoffMinutes / 60;
      throw new AppError(
        'TOO_LATE_TO_CHANGE',
        409,
        `Changes close ${hours} hour(s) before the start; call us.`,
      );
    }
  }

  async function get(id: string): Promise<Booking> {
    const [row] = await db.select().from(schedulingBookings).where(eq(schedulingBookings.id, id));
    if (!row) throw notFound('booking');
    return row;
  }

  /** Upcoming confirmed bookings for a user or organisation, soonest first. */
  const upcomingFor = (subjectRef: string) =>
    db
      .select()
      .from(schedulingBookings)
      .where(
        and(
          eq(schedulingBookings.subjectRef, subjectRef),
          eq(schedulingBookings.status, 'confirmed'),
          gt(schedulingBookings.endsAt, clock.now()),
        ),
      )
      .orderBy(asc(schedulingBookings.startsAt));

  return {
    freeSlots,
    prepare,
    release,

    /**
     * Makes the meeting first, then runs `run` (which books, usually in a transaction); the
     * meeting is cancelled if `run` fails or `kept` says the booking it made is not this one's
     * (a replayed request). The provider is never called inside a transaction (ADR-0023).
     */
    async withMeeting<T>(
      spec: { type: BookingType; startsAt: Date; minutes?: number | undefined },
      run: (meeting: Meeting) => Promise<T>,
      kept: (value: T) => boolean = () => true,
    ): Promise<T> {
      let minutes: number;
      try {
        minutes = lengthOf(spec.type, spec.minutes);
      } catch (error) {
        throw new AppError('BOOKING_INVALID', 422, (error as Error).message);
      }
      const meeting = await prepare(spec.type, spec.startsAt, minutes);
      try {
        const value = await run(meeting);
        if (!kept(value)) await release(meeting, spec.type);
        return value;
      } catch (error) {
        await release(meeting, spec.type);
        throw error;
      }
    },

    /**
     * Free times to move a booking to, as `reschedule` would take them: its own calendar, where
     * its own time counts as free, and for a consultation the rest of the pool too. Its current
     * start is left out.
     */
    async moveSlots(booking: Booking, fromDate: string, days: number) {
      const minutes = minutesOf(booking);
      const own = await store.resource(booking.resourceId);
      const pool =
        booking.type === 'consult'
          ? (await calendars.list({ kind: 'staff' })).filter(
              (r) => r.id !== own.id && serves(r, booking.type),
            )
          : [];
      const all = (
        await Promise.all([
          freeSlots(own, booking.type, fromDate, days, minutes, booking.id),
          ...pool.map((r) => freeSlots(r, booking.type, fromDate, days, minutes)),
        ])
      ).flat();
      const unique = new Map(
        all
          .filter((s) => s.startsAt.getTime() !== booking.startsAt.getTime())
          .map((s) => [s.startsAt.getTime(), s]),
      );
      return [...unique.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    },

    /** Free consultation slots across the pool, merged; no calendar is named. */
    async poolSlots(type: BookingType, fromDate: string, days: number) {
      const staff = (await calendars.list({ kind: 'staff' })).filter((r) => serves(r, type));
      const all = (await Promise.all(staff.map((r) => freeSlots(r, type, fromDate, days)))).flat();
      const unique = new Map(all.map((s) => [s.startsAt.getTime(), s]));
      return [...unique.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    },

    async book(input: BookInput, actor: Actor): Promise<Booking> {
      let minutes: number;
      try {
        minutes = lengthOf(input.type, input.minutes);
      } catch (error) {
        throw new AppError('BOOKING_INVALID', 422, (error as Error).message);
      }
      if (TYPES[input.type].needsLocation && !input.locationRef) {
        throw new AppError('BOOKING_INVALID', 422, 'A site visit or quick job needs the address.');
      }
      const pool = await candidates(input, minutes);
      return place(input, minutes, pool, actor, {
        after: async (tx, booking, resource) => {
          await store.audit(tx, actor, 'scheduling.booking.confirmed', booking.id, {
            resourceId: resource.id,
            type: booking.type,
            startsAt: booking.startsAt.toISOString(),
            subjectRef: booking.subjectRef,
          });
          await store.confirmed(tx, booking, resource, actor);
        },
      });
    },

    /** A new booking replacing the old one, in one transaction (S4). */
    async reschedule(id: string, startsAt: Date, by: ChangedBy, actor: Actor): Promise<Booking> {
      const current = await get(id);
      checkCutoff(current, by);
      BOOKING.assert(current.status, 'rescheduled');
      const minutes = minutesOf(current);
      const same = await store.resource(current.resourceId);
      const pool = (await offers(same, current.type, startsAt, minutes, current.id))
        ? [same]
        : current.type === 'consult'
          ? await poolFor(current.type, startsAt, minutes)
          : [];
      if (pool.length === 0) throw notOffered();
      const input: BookInput = {
        type: current.type,
        startsAt,
        minutes,
        subject: { kind: current.subjectKind, ref: current.subjectRef },
        contextRef: current.contextRef ?? undefined,
        locationRef: current.locationRef ?? undefined,
        rescheduledFrom: id,
        // The meeting moves with the booking: same link, same invite, new time (V1).
        ...(current.meetingRef
          ? {
              meeting: { bookingId: newId('bkg'), joinUrl: current.joinUrl },
              meetingRef: current.meetingRef,
            }
          : {}),
      };
      return place(input, minutes, pool, actor, {
        // The old booking lets go of its time first, so a move by half an hour fits (S1).
        before: async (tx) => {
          const old = await lockBooking(tx, id);
          checkCutoff(old, by);
          await move(tx, old, 'rescheduled', by, null);
        },
        after: async (tx, booking, resource) => {
          await store.audit(tx, actor, 'scheduling.booking.rescheduled', booking.id, {
            from: id,
            startsAt: startsAt.toISOString(),
          });
          await store.rescheduled(tx, booking, resource, id, actor);
        },
      });
    },

    async cancel(id: string, reason: string, by: ChangedBy, actor: Actor): Promise<Booking> {
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        checkCutoff(booking, by);
        const row = await move(tx, booking, 'cancelled', by, reason);
        await store.audit(tx, actor, 'scheduling.booking.cancelled', id, { by, reason });
        await store.cancelled(tx, row, await store.resource(row.resourceId, tx), by, actor);
        return row;
      });
    },

    /** After the start only: the visit happened, or nobody was there. */
    async close(id: string, to: 'completed' | 'no_show', by: ChangedBy, actor: Actor) {
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        if (booking.startsAt > clock.now()) {
          throw new AppError('NOT_STARTED', 409, 'A booking closes after it starts.');
        }
        const row = await move(tx, booking, to, by, null);
        await store.audit(tx, actor, `scheduling.booking.${to}`, id, { by });
        return row;
      });
    },

    get,
    upcomingFor,

    /** A calendar's bookings in a window, any status, by start. */
    onCalendar: (resourceId: string, from: Date, until: Date) =>
      db
        .select()
        .from(schedulingBookings)
        .where(
          and(
            eq(schedulingBookings.resourceId, resourceId),
            lt(schedulingBookings.startsAt, until),
            gt(schedulingBookings.endsAt, from),
          ),
        )
        .orderBy(asc(schedulingBookings.startsAt)),

    /** A calendar's confirmed bookings from now, over the next 60 days. */
    async upcomingOnCalendar(resourceId: string): Promise<Booking[]> {
      const now = clock.now();
      const rows = await db
        .select()
        .from(schedulingBookings)
        .where(
          and(
            eq(schedulingBookings.resourceId, resourceId),
            eq(schedulingBookings.status, 'confirmed'),
            gt(schedulingBookings.endsAt, now),
            lt(schedulingBookings.startsAt, new Date(now.getTime() + 60 * 86_400_000)),
          ),
        )
        .orderBy(asc(schedulingBookings.startsAt));
      return rows;
    },

    /**
     * A context's bookings (a lead, a project), any status, by start: the latest 50, so the ones
     * Ops act on stay in when many reschedules piled up.
     */
    async forContext(contextRef: string) {
      const rows = await db
        .select()
        .from(schedulingBookings)
        .where(eq(schedulingBookings.contextRef, contextRef))
        .orderBy(desc(schedulingBookings.startsAt))
        .limit(50);
      return rows.reverse();
    },

    /** Confirmed bookings of a type for a context (a lead, a project) that have not ended. */
    async upcomingForContext(contextRef: string, type: BookingType): Promise<number> {
      const rows = await db
        .select({ id: schedulingBookings.id })
        .from(schedulingBookings)
        .where(
          and(
            eq(schedulingBookings.contextRef, contextRef),
            eq(schedulingBookings.type, type),
            eq(schedulingBookings.status, 'confirmed'),
            gt(schedulingBookings.endsAt, clock.now()),
          ),
        );
      return rows.length;
    },

    async upcomingConsults(subjectRef: string): Promise<number> {
      const rows = await upcomingFor(subjectRef);
      return rows.filter((b) => b.type === 'consult').length;
    },

    resourcesByIds: (ids: string[]) =>
      ids.length === 0
        ? Promise.resolve([] as Resource[])
        : db.select().from(schedulingResources).where(inArray(schedulingResources.id, ids)),
  };
}

export type Bookings = ReturnType<typeof createBookings>;
