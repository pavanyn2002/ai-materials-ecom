// The meeting sync (docs/design/video-meetings.md §3): a booking's meeting follows the booking.
// Booking, rescheduling and cancelling mark the meeting due in their own transaction (V3); this
// job brings each due meeting in line with its booking outside any transaction (ADR-0023): the
// invites when it stands, the new time when it moved, the deletion when it was cancelled.
// Retries are safe because the provider is keyed by the meeting (V2).
import { brand } from '@brand/config';
import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { TYPES, type BookingType } from './rules';
import { schedulingBookings } from './schema';
import type { Booking, Resource, Store } from './store';
import { VideoUnavailableError, type VideoMeetings } from './video';

/** Email addresses by ref: a user's own, an organisation's owners' (Identity, ADR-0013). */
export type Contacts = (refs: readonly string[]) => Promise<Map<string, string[]>>;

/** A meeting that could not be synced; ids and the provider's status only, never addresses. */
export type MeetingErrorHandler = (
  error: unknown,
  context: { bookingId: string; attempts: number; status?: number | undefined },
) => void;

const MINUTE = 60_000;
const BATCH = 20;
/** A claimed meeting is left alone this long; a runner that dies mid-sync is retried after it. */
const LEASE_MS = 5 * MINUTE;
/** Retries back off from a minute, doubling to an hour. */
const MAX_BACKOFF_MS = 60 * MINUTE;
/** About a day of retries; then the meeting is left as it is and the failure reported. */
export const MAX_MEETING_ATTEMPTS = 30;

const TITLES: Record<BookingType, string> = {
  consult: 'Video consultation',
  site_visit: 'Site visit',
  quick_job: 'Job',
  viewing: 'Viewing',
};

/** The calendar title: the kind of visit and the product's name (S4, the brand in force). */
export const meetingTitle = (type: BookingType, product: string = brand.names.product): string =>
  `${TITLES[type]} · ${product}`;

/**
 * V4: consultations are video calls; a site visit by staff (an inspection) gets a calendar invite
 * with a Meet link too. A vendor's visit or a quick job gets none: no staff member attends.
 */
export const hasMeeting = (
  type: BookingType,
  resource: Pick<Resource, 'kind'>,
  video = TYPES[type].video,
): boolean => video || (type === 'site_visit' && resource.kind === 'staff');

export const backoffMs = (attempts: number): number =>
  Math.min(MINUTE * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);

export function createMeetingSync(
  store: Store,
  video: VideoMeetings,
  options: {
    contacts?: Contacts | undefined;
    onError: MeetingErrorHandler;
    /** The product's name now (S4); the shipped one when unset. */
    product?: (() => string) | undefined;
  },
) {
  const { db, clock } = store;

  /**
   * Claims due meetings by pushing their time out by a lease, so one runner syncs each. A batch
   * takes one booking per meeting: two of its bookings synced in turn could land out of order.
   */
  async function claim(): Promise<{ booking: Booking; lease: Date }[]> {
    return db.transaction(async (tx) => {
      const now = clock.now();
      const rows = await tx
        .select()
        .from(schedulingBookings)
        .where(lte(schedulingBookings.meetingSyncAt, now))
        .orderBy(asc(schedulingBookings.meetingSyncAt))
        .limit(BATCH)
        .for('update', { skipLocked: true });
      const refs = new Set<string>();
      const due = rows.filter((b) => {
        if (!b.meetingRef) return true;
        if (refs.has(b.meetingRef)) return false;
        refs.add(b.meetingRef);
        return true;
      });
      if (due.length === 0) return [];
      const lease = new Date(now.getTime() + LEASE_MS);
      await tx
        .update(schedulingBookings)
        .set({ meetingSyncAt: lease })
        .where(
          inArray(
            schedulingBookings.id,
            due.map((b) => b.id),
          ),
        );
      return due.map((booking) => ({ booking, lease }));
    });
  }

  async function attendeesOf(booking: Booking, resource: Resource): Promise<string[]> {
    if (!options.contacts) return [];
    const refs = [booking.subjectRef, ...(resource.kind === 'staff' ? [resource.ref] : [])];
    const found = await options.contacts(refs);
    return [...new Set(refs.flatMap((ref) => found.get(ref) ?? []))];
  }

  /**
   * Marks the meeting in line, unless the booking changed while it was being synced: then what
   * was sent may be stale, so the meeting's current booking is synced again (V3), even one under
   * another runner's lease: that runner's settle then fails too, and the last change wins.
   */
  async function settle(booking: Booking, lease: Date, joinUrl?: string): Promise<void> {
    const settled = await db
      .update(schedulingBookings)
      .set({
        meetingSyncAt: null,
        meetingAttempts: 0,
        ...(joinUrl ? { joinUrl } : {}),
      })
      .where(
        and(eq(schedulingBookings.id, booking.id), eq(schedulingBookings.meetingSyncAt, lease)),
      )
      .returning({ id: schedulingBookings.id });
    if (settled.length > 0 || !booking.meetingRef) return;
    await db
      .update(schedulingBookings)
      .set({ meetingSyncAt: clock.now() })
      .where(
        and(
          eq(schedulingBookings.meetingRef, booking.meetingRef),
          inArray(schedulingBookings.status, ['confirmed', 'cancelled']),
        ),
      );
  }

  /** Tries again later, backing off; gives up after MAX_MEETING_ATTEMPTS (§7). */
  async function retry(booking: Booking, lease: Date, error: unknown): Promise<void> {
    const attempts = booking.meetingAttempts + 1;
    const givingUp = attempts >= MAX_MEETING_ATTEMPTS;
    options.onError(error, {
      bookingId: booking.id,
      attempts,
      status: error instanceof VideoUnavailableError ? error.status : undefined,
    });
    await db
      .update(schedulingBookings)
      .set({
        meetingAttempts: attempts,
        meetingSyncAt: givingUp ? null : new Date(clock.now().getTime() + backoffMs(attempts)),
      })
      .where(
        and(eq(schedulingBookings.id, booking.id), eq(schedulingBookings.meetingSyncAt, lease)),
      );
  }

  /**
   * The booking as it stands, if this runner still holds it: a batch can take minutes, and acting
   * on the row as claimed could bring back a meeting cancelled meanwhile.
   */
  async function current(id: string, lease: Date): Promise<Booking | undefined> {
    const [row] = await db
      .select()
      .from(schedulingBookings)
      .where(and(eq(schedulingBookings.id, id), eq(schedulingBookings.meetingSyncAt, lease)));
    return row;
  }

  async function syncOne(claimed: Booking, lease: Date): Promise<void> {
    // Changed since the claim: it is due again, and the next run syncs it as it then stands.
    const booking = await current(claimed.id, lease);
    if (!booking) return;
    const key = booking.meetingRef;
    try {
      if (!key) return await settle(booking, lease);
      if (booking.status === 'cancelled') {
        await video.cancel({ bookingId: key });
        return await settle(booking, lease);
      }
      // A moved booking hands its meeting on; a finished one keeps it as it was.
      if (booking.status !== 'confirmed' || booking.endsAt <= clock.now()) {
        return await settle(booking, lease);
      }
      const resource = await store.resource(booking.resourceId);
      const { joinUrl } = await video.update({
        bookingId: key,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        title: meetingTitle(booking.type, options.product?.()),
        attendees: await attendeesOf(booking, resource),
      });
      await settle(booking, lease, joinUrl);
    } catch (error) {
      await retry(booking, lease, error);
    }
  }

  return {
    /** Syncs the meetings that are due; returns how many it took. */
    async syncDue(): Promise<number> {
      const claimed = await claim();
      for (const { booking, lease } of claimed) {
        // One failure (even recording a retry) leaves the rest of the batch to run; the failed
        // booking is retried once its lease ends.
        await syncOne(booking, lease).catch((error: unknown) =>
          options.onError(error, { bookingId: booking.id, attempts: booking.meetingAttempts }),
        );
      }
      return claimed.length;
    },
  };
}

export type MeetingSync = ReturnType<typeof createMeetingSync>;
