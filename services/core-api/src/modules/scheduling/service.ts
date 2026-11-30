// Scheduling (docs/design/scheduling.md): calendars (calendars.ts), bookings (bookings.ts), what
// customers and vendors may do with their own, and the reminder job.
import { idempotent as runIdempotent, type IdempotencyTx } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import { reportError } from '@platform/telemetry';
import type { Db } from '@platform/outbox';
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import { brandAt, type SettingsReader } from '../settings';
import { createBookings, type Bookings, type Meeting } from './bookings';
import { typeRulesOf, UPCOMING_CONSULTS } from './settings';
import { createCalendars } from './calendars';
import { createMeetingSync, type Contacts, type MeetingErrorHandler } from './meetings';
import { schedulingBookings } from './schema';
import { createStore, notFound, type Actor, type Booking } from './store';
import type { VideoMeetings } from './video';

export type { BookInput, Meeting, Subject } from './bookings';
export type { ResourceInput } from './calendars';
export type { Contacts, MeetingErrorHandler } from './meetings';
export type { Actor, Booking, Resource } from './store';

const HOUR = 3_600_000;
const REMINDER_BATCH = 100;
/** When each reminder goes: this long before the start, if not sent yet. */
const LEADS = [
  { lead: '24h', before: 24 * HOUR, column: 'reminded24hAt' },
  { lead: '1h', before: 1 * HOUR, column: 'reminded1hAt' },
] as const;

export function createSchedulingService(deps: {
  db: Db;
  clock: Clock;
  video: VideoMeetings;
  /** Invitees' addresses for the meeting sync (video-meetings.md §3); unset invites nobody. */
  contacts?: Contacts | undefined;
  /** A meeting that could not be synced; reported to error tracking when unset. */
  onMeetingError?: MeetingErrorHandler | undefined;
  /** Set by `within`: the db is a caller's transaction, so no network calls may happen here. */
  inTransaction?: boolean;
  /** Each type's limits and the consultation cap (S3); the shipped ones when unset. */
  settings?: SettingsReader | undefined;
}) {
  const store = createStore(deps);
  const calendars = createCalendars(store);
  // S4: meetings are titled with the product's name in force.
  const settings = deps.settings;
  const product = settings ? () => brandAt(settings).names.product : undefined;
  const bookings = createBookings(store, calendars, deps.video, {
    inTransaction: deps.inTransaction ?? false,
    rulesOf: deps.settings ? typeRulesOf(deps.settings) : undefined,
    product,
  });
  const maxUpcomingConsults = () =>
    deps.settings ? deps.settings.at(UPCOMING_CONSULTS) : UPCOMING_CONSULTS.default;
  const meetings = createMeetingSync(store, deps.video, {
    contacts: deps.contacts,
    product,
    onError:
      deps.onMeetingError ??
      ((error, context) => reportError(error, { ...context, step: 'video.sync' })),
  });

  /**
   * A quick job's booking moves with its job (quick-jobs.md §3): changed here, the job would hold
   * a booking that no longer holds the vendor's time. Its own routes cancel, move and complete it.
   * A viewing moves with its enquiry likewise (adaptability.md §5.2).
   */
  function direct(booking: Booking): Booking {
    if (booking.type === 'quick_job') {
      throw new AppError(
        'QUICK_JOB_BOOKING',
        409,
        'This booking belongs to a quick job; change it through the job.',
      );
    }
    if (booking.type === 'viewing') {
      throw new AppError(
        'ENQUIRY_BOOKING',
        409,
        'This viewing belongs to an enquiry; change it through the enquiry.',
      );
    }
    return booking;
  }

  /** A customer reads only their own bookings (S5), of any kind and in any state. */
  async function mine(userId: string, id: string): Promise<Booking> {
    const booking = await bookings.get(id);
    if (booking.subjectKind !== 'user' || booking.subjectRef !== userId) throw notFound('booking');
    return booking;
  }

  /** A customer acts only on their own bookings (S5); others' look like they do not exist. */
  async function own(userId: string, id: string): Promise<Booking> {
    return direct(await mine(userId, id));
  }

  /** A vendor acts only on bookings on its own calendar (S5). */
  async function onVendorCalendar(orgId: string, id: string): Promise<Booking> {
    const [booking, calendar] = await Promise.all([
      bookings.get(id),
      calendars.byRef('vendor', orgId),
    ]);
    if (!calendar || booking.resourceId !== calendar.id) throw notFound('booking');
    return direct(booking);
  }

  /**
   * Claims and announces due reminders: the same update that selects a booking stamps it, so a
   * reminder goes once even if two jobs run (design §7). Returns how many went.
   */
  async function remindDue(): Promise<number> {
    const now = deps.clock.now();
    let sent = 0;
    for (const { lead, before, column } of LEADS) {
      sent += await deps.db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(schedulingBookings)
          .where(
            and(
              eq(schedulingBookings.status, 'confirmed'),
              gt(schedulingBookings.startsAt, now),
              lte(schedulingBookings.startsAt, new Date(now.getTime() + before)),
              isNull(schedulingBookings[column]),
            ),
          )
          .limit(REMINDER_BATCH)
          .for('update', { skipLocked: true });
        for (const booking of due) {
          // A booking made inside the window already had its confirmation; the 24-hour
          // reminder would repeat it, so only the 1-hour one goes.
          const late =
            lead === '24h' && booking.createdAt.getTime() > booking.startsAt.getTime() - before;
          await tx
            .update(schedulingBookings)
            .set({ [column]: now })
            .where(eq(schedulingBookings.id, booking.id));
          if (!late)
            await store.reminder(tx, booking, await store.resource(booking.resourceId, tx), lead);
        }
        return due.length;
      });
    }
    return sent;
  }

  return {
    /** Stripe-style idempotent requests for the routes that book (db-kit `idempotent`). */
    idempotent: <T>(
      scope: string,
      key: string | undefined,
      request: unknown,
      work: (tx: IdempotencyTx) => Promise<{ status: number; body: T }>,
    ) => runIdempotent(deps.db, { scope, key, request, clock: deps.clock }, work),

    /** This service on a caller's transaction; its own transactions become savepoints. */
    within: (tx: IdempotencyTx) =>
      createSchedulingService({ ...deps, db: tx as unknown as Db, inTransaction: true }),
    calendars,
    bookings: bookings as Bookings,
    mine,
    own,
    onVendorCalendar,
    /** Staff changes go through here too: a quick job's booking is refused (see `direct`). */
    async direct(id: string): Promise<Booking> {
      return direct(await bookings.get(id));
    },
    remindDue,
    /** Brings due meetings in line with their bookings (video-meetings.md §3); the server's job. */
    syncMeetings: () => meetings.syncDue(),

    /**
     * A customer books a consultation for themselves (abuse limit, design §4). Run on a caller's
     * transaction (`within`): the count is taken under a lock on the customer held until it
     * ends, so concurrent requests cannot pass the limit (R1-52).
     */
    async bookConsult(
      userId: string,
      startsAt: Date,
      contextRef: string | undefined,
      actor: Actor,
      meeting?: Meeting,
    ) {
      await deps.db.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`scheduling.consults:${userId}`}))`,
      );
      const most = maxUpcomingConsults();
      if ((await bookings.upcomingConsults(userId)) >= most) {
        const message = `You can hold ${most} upcoming consultations at a time.`;
        throw new AppError('CONSULT_LIMIT', 409, message);
      }
      return bookings.book(
        { type: 'consult', startsAt, subject: { kind: 'user', ref: userId }, contextRef, meeting },
        actor,
      );
    },
  };
}

export type SchedulingService = ReturnType<typeof createSchedulingService>;
