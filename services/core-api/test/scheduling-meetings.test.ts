// Meetings follow their bookings (docs/design/video-meetings.md V1–V5), the plan's verify for
// R2-68: a booking's meeting is made once (idempotent on the booking, under replays and
// concurrent syncs), moved with it, and deleted when it is cancelled. Uses the mock provider.
import { brand } from '@brand/config';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schedulingBookings } from './schema';
import {
  backoffMs,
  createSchedulingService,
  istDate,
  istInstant,
  MAX_MEETING_ATTEMPTS,
  type Contacts,
  type MeetingErrorHandler,
  VideoUnavailableError,
} from '../src/modules/scheduling';
import { ORG_A, PRINCIPALS, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  failures.length = 0;
  lookups.length = 0;
  contactsDown = false;
});

const admin = () => h.client('staff-admin');
const customer = () => h.client('outsider');
const CUSTOMER = (PRINCIPALS['outsider'] as { userId: string }).userId;
const STAFF = 'usr_01M4T000000000000000PRESA1';
const NAMED = 'usr_01M4T0000000000000000CST01';
const ADDRESS = 'adr_01M4T0000000000000000ADR01';
const EMAILS: Record<string, string[]> = {
  [CUSTOMER]: ['customer@example.in'],
  [NAMED]: ['named@example.in'],
  [STAFF]: ['presales@brand.example'],
  [ORG_A]: ['owner@vendor.example'],
};
const ALL_WEEK = (start: number, end: number) =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: start, endMinute: end }));
const tomorrow = () => istDate(new Date(h.clock.now().getTime() + 86_400_000));
const at = (minute: number) => istInstant(tomorrow(), minute).toISOString();

const failures: Parameters<MeetingErrorHandler>[] = [];
const lookups: string[][] = [];
let contactsDown = false;
const contacts: Contacts = async (refs) => {
  lookups.push([...refs]);
  if (contactsDown) throw new Error('recipient lookup failed with HTTP 503');
  return new Map(refs.map((ref) => [ref, EMAILS[ref] ?? []]));
};
const sync = () =>
  createSchedulingService({
    db: h.service.db,
    clock: h.clock,
    video: h.video,
    contacts,
    onMeetingError: (...args) => failures.push(args),
  }).syncMeetings();

async function staffCalendar(skills = ['consult', 'site_visit']) {
  const created = await admin().POST('/admin/scheduling/resources', {
    body: { kind: 'staff', ref: STAFF, name: 'Presales', skills } as never,
  });
  const id = created.data!.id;
  await admin().PUT('/admin/scheduling/resources/{id}/hours', {
    params: { path: { id } },
    body: { hours: ALL_WEEK(540, 1080) },
  });
  return id;
}

async function row(id: string) {
  const [booking] = await h.service.db
    .select()
    .from(schedulingBookings)
    .where(eq(schedulingBookings.id, id));
  return booking!;
}

async function bookConsult(startsAt = at(600)) {
  const booked = await customer().POST('/v1/scheduling/bookings', {
    body: { type: 'consult', startsAt },
  });
  expect(booked.response.status, JSON.stringify(booked.error)).toBe(201);
  return booked.data!;
}

describe('a consultation’s meeting', () => {
  it('is made once at booking, and the sync invites the customer and the staff member', async () => {
    await staffCalendar();
    const booking = await bookConsult();
    expect(booking.joinUrl).toBe(`https://brand.example/consult/${booking.id}`);
    expect(await row(booking.id)).toMatchObject({ meetingRef: booking.id, meetingAttempts: 0 });
    expect(h.video.meetings.get(booking.id)?.attendees).toEqual([]);

    expect(await sync()).toBe(1);
    expect(h.video.meetings.get(booking.id)).toEqual({
      startsAt: new Date(at(600)),
      endsAt: new Date(at(630)),
      title: `Video consultation · ${brand.names.product}`,
      attendees: ['customer@example.in', 'presales@brand.example'],
    });
    expect(lookups).toEqual([[CUSTOMER, STAFF]]);
    expect(await row(booking.id)).toMatchObject({ meetingSyncAt: null, joinUrl: booking.joinUrl });
    // Nothing is due any more: a replayed run does nothing.
    expect(await sync()).toBe(0);
    expect(h.video.made.get(booking.id)).toBe(1);
  });

  it('is made once whatever the replays and concurrent syncs', async () => {
    await staffCalendar();
    const booking = await bookConsult();
    // Five runners at once: the claim gives the booking to one of them.
    const taken = await Promise.all([sync(), sync(), sync(), sync(), sync()]);
    expect(taken.reduce((a, b) => a + b, 0)).toBe(1);
    // A runner that died mid-sync is retried once its lease ends; the provider is keyed by the
    // booking, so the retry finds the same meeting.
    await h.service.db
      .update(schedulingBookings)
      .set({ meetingSyncAt: h.clock.now() })
      .where(eq(schedulingBookings.id, booking.id));
    await Promise.all([sync(), sync()]);
    expect([...h.video.made]).toEqual([[booking.id, 1]]);
    expect([...h.video.open]).toEqual([booking.id]);
  });

  it('moves with the booking: same meeting and link, new time, and the old one is not deleted', async () => {
    await staffCalendar();
    const first = await bookConsult();
    await sync();
    const moved = await customer().POST('/v1/scheduling/bookings/{id}/reschedule', {
      params: { path: { id: first.id } },
      body: { startsAt: at(720) },
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    expect(moved.data?.joinUrl).toBe(first.joinUrl);
    expect(await row(moved.data!.id)).toMatchObject({ meetingRef: first.id });
    expect((await row(first.id)).meetingSyncAt).toBeNull();

    expect(await sync()).toBe(1);
    expect(h.video.meetings.get(first.id)).toMatchObject({
      startsAt: new Date(at(720)),
      endsAt: new Date(at(750)),
    });
    expect(h.video.made.get(first.id)).toBe(1);
    expect(h.video.cancelled).toEqual([]);
    expect([...h.video.open]).toEqual([first.id]);
  });

  it('is deleted when the booking is cancelled, once', async () => {
    await staffCalendar();
    const booking = await bookConsult();
    await sync();
    const cancelled = await customer().POST('/v1/scheduling/bookings/{id}/cancel', {
      params: { path: { id: booking.id } },
      body: { reason: 'changed my mind' },
    });
    expect(cancelled.response.status).toBe(200);
    expect(await sync()).toBe(1);
    expect(h.video.open.size).toBe(0);
    expect(h.video.cancelled).toEqual([booking.id]);
    expect(await sync()).toBe(0);
  });

  it('is deleted when a moved booking is cancelled, under the first booking’s key', async () => {
    await staffCalendar();
    const first = await bookConsult();
    const moved = await customer().POST('/v1/scheduling/bookings/{id}/reschedule', {
      params: { path: { id: first.id } },
      body: { startsAt: at(720) },
    });
    await admin().POST('/admin/scheduling/bookings/{id}/cancel', {
      params: { path: { id: moved.data!.id } },
      body: { reason: 'customer called' },
    });
    expect(await sync()).toBe(1);
    expect(h.video.cancelled).toEqual([first.id]);
    expect(h.video.open.size).toBe(0);
  });

  it('ends deleted when the booking is cancelled while its invites are being sent', async () => {
    await staffCalendar();
    const booking = await bookConsult();
    const update = h.video.update;
    h.video.update = async (meeting) => {
      const result = await update(meeting);
      // The customer cancels after Google answered, before the sync records it.
      await customer().POST('/v1/scheduling/bookings/{id}/cancel', {
        params: { path: { id: booking.id } },
        body: { reason: 'changed my mind' },
      });
      return result;
    };
    try {
      await sync();
    } finally {
      h.video.update = update;
    }
    expect((await row(booking.id)).meetingSyncAt).not.toBeNull();
    await sync();
    expect(h.video.open.size).toBe(0);
    expect((await row(booking.id)).meetingSyncAt).toBeNull();
  });

  it('is not brought back by a runner whose claim went stale while another deleted it', async () => {
    await staffCalendar();
    const first = await bookConsult(at(600));
    const second = await bookConsult(at(720));
    const update = h.video.update;
    let interrupted = false;
    h.video.update = async (meeting) => {
      if (!interrupted && meeting.bookingId === first.id) {
        interrupted = true;
        // While runner 1 works on the first booking, the second is cancelled and runner 2
        // deletes its meeting.
        await customer().POST('/v1/scheduling/bookings/{id}/cancel', {
          params: { path: { id: second.id } },
          body: { reason: 'changed my mind' },
        });
        await sync();
      }
      return update(meeting);
    };
    try {
      await sync();
    } finally {
      h.video.update = update;
    }
    expect(interrupted).toBe(true);
    expect(h.video.open.has(second.id)).toBe(false);
    expect(h.video.open.has(first.id)).toBe(true);
    expect((await row(second.id)).meetingSyncAt).toBeNull();
  });
});

describe('the provider down', () => {
  it('books without a link; the sync retries with backoff, then makes the meeting and fills the link', async () => {
    await staffCalendar();
    h.video.down = true;
    const booking = await bookConsult();
    expect(booking.joinUrl).toBeNull();
    expect(await sync()).toBe(1);
    expect(await row(booking.id)).toMatchObject({
      meetingAttempts: 1,
      meetingSyncAt: new Date(h.clock.now().getTime() + backoffMs(1)),
    });
    expect(await sync()).toBe(0);
    // Ids, attempts and the provider's status only (V5).
    expect(failures.map(([, context]) => context)).toEqual([
      { bookingId: booking.id, attempts: 1, status: undefined },
    ]);

    h.video.down = false;
    h.clock.advance(backoffMs(1));
    expect(await sync()).toBe(1);
    const synced = await row(booking.id);
    expect(synced).toMatchObject({ meetingSyncAt: null, meetingAttempts: 0 });
    expect(synced.joinUrl).toBe(`https://brand.example/consult/${booking.id}`);
    expect(h.video.made.get(booking.id)).toBe(1);
    expect((await customer().GET('/v1/scheduling/bookings')).data?.bookings[0]?.joinUrl).toBe(
      synced.joinUrl,
    );
  });

  it('retries a failed contacts lookup the same way', async () => {
    await staffCalendar();
    const booking = await bookConsult();
    contactsDown = true;
    await sync();
    expect((await row(booking.id)).meetingAttempts).toBe(1);
    contactsDown = false;
    h.clock.advance(backoffMs(1));
    await sync();
    expect(h.video.meetings.get(booking.id)?.attendees).toHaveLength(2);
  });

  it('gives up after a day of attempts and reports it', async () => {
    await staffCalendar();
    const booking = await bookConsult(at(1020));
    h.video.down = true;
    await h.service.db
      .update(schedulingBookings)
      .set({ meetingAttempts: MAX_MEETING_ATTEMPTS - 1 })
      .where(eq(schedulingBookings.id, booking.id));
    await sync();
    expect(await row(booking.id)).toMatchObject({
      meetingSyncAt: null,
      meetingAttempts: MAX_MEETING_ATTEMPTS,
    });
    expect(failures.at(-1)?.[1]).toMatchObject({ attempts: MAX_MEETING_ATTEMPTS });
  });

  it('cancels the meeting of a booking that did not stand, even when its making seemed to fail', async () => {
    const create = h.video.create;
    // The provider made the meeting but the answer was lost.
    h.video.create = async (meeting) => {
      await create(meeting);
      throw new VideoUnavailableError(504);
    };
    const scheduling = createSchedulingService({
      db: h.service.db,
      clock: h.clock,
      video: h.video,
    });
    let made: string | undefined;
    try {
      await expect(
        scheduling.bookings.withMeeting({ type: 'consult', startsAt: new Date(at(600)) }, (m) => {
          made = m.bookingId;
          expect(m.joinUrl).toBeNull();
          throw new Error('the booking failed');
        }),
      ).rejects.toThrow('the booking failed');
    } finally {
      h.video.create = create;
    }
    expect(h.video.cancelled).toEqual([made]);
    expect(h.video.open.size).toBe(0);
  });
});

describe('inspections and vendors', () => {
  it('gives a staff site visit an invite with a Meet link, and a vendor’s visit none', async () => {
    const calendar = await staffCalendar();
    const visit = await admin().POST('/admin/scheduling/bookings', {
      body: {
        type: 'site_visit',
        startsAt: at(660),
        resourceId: calendar,
        locationRef: ADDRESS,
        subject: { kind: 'user', ref: NAMED },
      },
    });
    expect(visit.response.status, JSON.stringify(visit.error)).toBe(201);
    expect(visit.data?.joinUrl).toBeNull();
    await sync();
    expect(h.video.meetings.get(visit.data!.id)).toMatchObject({
      title: `Site visit · ${brand.names.product}`,
      attendees: ['named@example.in', 'presales@brand.example'],
    });
    expect((await row(visit.data!.id)).joinUrl).toBe(
      `https://brand.example/consult/${visit.data!.id}`,
    );

    await h.client('org-owner').PUT('/v1/orgs/{orgId}/scheduling/hours', {
      params: { path: { orgId: ORG_A } },
      body: { hours: ALL_WEEK(540, 1080) },
    });
    const [vendor] = (
      await admin().GET('/admin/scheduling/resources', { params: { query: { kind: 'vendor' } } })
    ).data!.resources;
    const vendorVisit = await admin().POST('/admin/scheduling/bookings', {
      body: {
        type: 'site_visit',
        startsAt: at(660),
        resourceId: vendor!.id,
        locationRef: ADDRESS,
        subject: { kind: 'user', ref: NAMED },
      },
    });
    expect(vendorVisit.response.status, JSON.stringify(vendorVisit.error)).toBe(201);
    expect(await row(vendorVisit.data!.id)).toMatchObject({
      meetingRef: null,
      meetingSyncAt: null,
    });
    expect(await sync()).toBe(0);
  });
});
