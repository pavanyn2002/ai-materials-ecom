// Scheduling through the API (docs/design/scheduling.md S1–S6): permissions, the customer's
// consultation flow, the plan's verify (no double booking under concurrent requests), the
// consultation pool, time off, vendor calendars, the video provider, and reminders.
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { outboxEvents, schedulingBookings } from './schema';
import { createSchedulingService, istDate, istInstant } from '../src/modules/scheduling';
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
});

const admin = () => h.client('staff-admin');
const customer = () => h.client('outsider');
const CUSTOMER = (PRINCIPALS['outsider'] as { userId: string }).userId;
const STAFF_1 = 'usr_01M4T000000000000000PRESA1';
const STAFF_2 = 'usr_01M4T000000000000000PRESA2';
/** A customer named by Ops; the harness's own principals have readable, not ULID, ids. */
const NAMED = 'usr_01M4T0000000000000000CST01';
const ADDRESS = 'adr_01M4T0000000000000000ADR01';
const ALL_WEEK = (start: number, end: number) =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: start, endMinute: end }));

/** Tomorrow in India, relative to the harness clock (11:30 IST, 13 October). */
const tomorrow = () => istDate(new Date(h.clock.now().getTime() + 86_400_000));
const at = (minute: number, date = tomorrow()) => istInstant(date, minute).toISOString();

async function staffCalendar(ref: string, skills = ['consult', 'site_visit']) {
  const created = await admin().POST('/admin/scheduling/resources', {
    body: { kind: 'staff', ref, name: `Presales ${ref.slice(-1)}`, skills } as never,
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const id = created.data!.id;
  const hours = await admin().PUT('/admin/scheduling/resources/{id}/hours', {
    params: { path: { id } },
    body: { hours: ALL_WEEK(540, 1080) },
  });
  expect(hours.response.status).toBe(200);
  return id;
}

const bookConsult = (startsAt: string, client = customer()) =>
  client.POST('/v1/scheduling/bookings', { body: { type: 'consult', startsAt } });

const events = async (type: string) =>
  (await h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type))).map(
    (e) => (e.envelope as { data: Record<string, unknown> }).data,
  );

describe('permissions', () => {
  it('lets customers book, vendors keep their calendar and Ops manage everything', async () => {
    const slots = (client: ReturnType<typeof admin>) =>
      client.GET('/v1/scheduling/slots', {
        params: { query: { type: 'consult', from: tomorrow() } },
      });
    expect((await slots(h.client())).response.status).toBe(401);
    expect((await slots(h.client('staff-admin'))).response.status).toBe(403);
    const denied = await h.client('staff-support').POST('/admin/scheduling/resources', {
      body: { kind: 'staff', ref: STAFF_1, name: 'X', skills: ['consult'] } as never,
    });
    expect(denied.response.status).toBe(403);
    const memberHours = await h.client('org-member').PUT('/v1/orgs/{orgId}/scheduling/hours', {
      params: { path: { orgId: ORG_A } },
      body: { hours: ALL_WEEK(540, 600) },
    });
    expect(memberHours.response.status).toBe(403);
    const mismatch = await admin().POST('/admin/scheduling/resources', {
      body: { kind: 'staff', ref: ORG_A, name: 'Xy', skills: ['consult'] } as never,
    });
    expect(mismatch.error?.error.code).toBe('CALENDAR_INVALID');
  });
});

describe('a customer’s consultation', () => {
  it('books from the pool with a video link, reschedules, and cancels before the cutoff', async () => {
    await staffCalendar(STAFF_1);
    const offered = await customer().GET('/v1/scheduling/slots', {
      params: { query: { type: 'consult', from: tomorrow(), days: 1 } },
    });
    expect(offered.data?.slots[0]).toEqual({ startsAt: at(540), endsAt: at(570) });

    const booked = await bookConsult(at(600));
    expect(booked.response.status, JSON.stringify(booked.error)).toBe(201);
    const first = booked.data!;
    expect(first).toMatchObject({ type: 'consult', status: 'confirmed', startsAt: at(600) });
    expect(first.joinUrl).toBe(`https://brand.example/consult/${first.id}`);
    expect(await events('scheduling.booking.confirmed.v1')).toEqual([
      expect.objectContaining({ bookingId: first.id, subjectRef: CUSTOMER, vendorRef: null }),
    ]);
    const after = await customer().GET('/v1/scheduling/slots', {
      params: { query: { type: 'consult', from: tomorrow(), days: 1 } },
    });
    expect(after.data?.slots.map((s) => s.startsAt)).not.toContain(at(600));

    // Half an hour later overlaps the old time: it is released first (S1, S4).
    const moved = await customer().POST('/v1/scheduling/bookings/{id}/reschedule', {
      params: { path: { id: first.id } },
      body: { startsAt: at(630) },
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    expect(moved.data).toMatchObject({ startsAt: at(630), rescheduledFrom: first.id });
    expect(
      (await customer().GET('/v1/scheduling/bookings')).data?.bookings.map((b) => b.id),
    ).toEqual([moved.data!.id]);
    expect(await events('scheduling.booking.rescheduled.v1')).toEqual([
      expect.objectContaining({ bookingId: moved.data!.id, previousBookingId: first.id }),
    ]);

    // Someone else's booking looks like it does not exist (S5).
    const stranger = await h.client('household-owner').POST('/v1/scheduling/bookings/{id}/cancel', {
      params: { path: { id: moved.data!.id } },
      body: { reason: 'not mine' },
    });
    expect(stranger.response.status).toBe(404);

    // Within the hour before the start, the customer can no longer change it; Ops can.
    h.clock.set(new Date(Date.parse(at(630)) - 30 * 60_000));
    const late = await customer().POST('/v1/scheduling/bookings/{id}/cancel', {
      params: { path: { id: moved.data!.id } },
      body: { reason: 'running late' },
    });
    expect(late.error?.error.code).toBe('TOO_LATE_TO_CHANGE');
    const byOps = await admin().POST('/admin/scheduling/bookings/{id}/cancel', {
      params: { path: { id: moved.data!.id } },
      body: { reason: 'customer called' },
    });
    expect(byOps.data).toMatchObject({ status: 'cancelled', changedBy: 'staff' });
    expect(await events('scheduling.booking.cancelled.v1')).toEqual([
      expect.objectContaining({ cancelledBy: 'staff' }),
    ]);
    const again = await admin().POST('/admin/scheduling/bookings/{id}/cancel', {
      params: { path: { id: moved.data!.id } },
      body: { reason: 'twice' },
    });
    expect(again.error?.error.code).toBe('INVALID_TRANSITION');
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'scheduling.booking.%'));
    expect(audit.map((a) => a.action)).toEqual([
      'scheduling.booking.confirmed',
      'scheduling.booking.rescheduled',
      'scheduling.booking.cancelled',
    ]);
  });

  it('refuses times not offered, and more than three upcoming consultations', async () => {
    await staffCalendar(STAFF_1);
    expect((await bookConsult(at(1080))).error?.error.code).toBe('SLOT_UNAVAILABLE');
    expect((await bookConsult(at(615))).error?.error.code).toBe('SLOT_UNAVAILABLE');
    for (const minute of [600, 660, 720])
      expect((await bookConsult(at(minute))).response.status).toBe(201);
    expect((await bookConsult(at(780))).error?.error.code).toBe('CONSULT_LIMIT');
  });

  it('counts the three under a lock on the customer, so concurrent requests cannot pass it (R1-52)', async () => {
    await staffCalendar(STAFF_1);
    for (const minute of [600, 660]) {
      expect((await bookConsult(at(minute))).response.status).toBe(201);
    }
    const attempts = await Promise.all([720, 780, 840, 900].map((m) => bookConsult(at(m))));
    expect(attempts.filter((a) => a.response.status === 201)).toHaveLength(1);
    for (const refused of attempts.filter((a) => a.response.status !== 201)) {
      expect(refused.error?.error.code).toBe('CONSULT_LIMIT');
    }
  });
});

describe('moving one’s own booking (S4, S5)', () => {
  it('offers the customer the times their site visit may move to, its own time counting as free', async () => {
    const field = await staffCalendar(STAFF_1, ['site_visit']);
    // Ops book an inspection for the customer on a field calendar, as a project's is. Booked in
    // process: the API's subject pattern refuses the harness customer's readable id.
    const scheduling = createSchedulingService({
      db: h.service.db,
      clock: h.clock,
      video: h.video,
    });
    const { id } = await scheduling.bookings.book(
      {
        type: 'site_visit',
        startsAt: new Date(at(600)),
        resourceId: field,
        locationRef: ADDRESS,
        subject: { kind: 'user', ref: CUSTOMER },
      },
      { type: 'user', id: STAFF_1 },
    );
    const moves = (client = customer()) =>
      client.GET('/v1/scheduling/bookings/{id}/slots', {
        params: { path: { id }, query: { from: tomorrow(), days: 1 } },
      });
    const offered = (await moves()).data!.slots.map((s) => s.startsAt);
    // Half an hour later overlaps the visit's own time and buffer, which it gives up to move.
    expect(offered).toContain(at(630));
    expect(offered).not.toContain(at(600));
    expect((await moves(h.client('household-owner'))).response.status).toBe(404);
    expect((await moves(admin())).response.status).toBe(403);

    const moved = await customer().POST('/v1/scheduling/bookings/{id}/reschedule', {
      params: { path: { id } },
      body: { startsAt: at(630) },
    });
    expect(moved.data, JSON.stringify(moved.error)).toMatchObject({
      type: 'site_visit',
      startsAt: at(630),
      rescheduledFrom: id,
    });
    // The booking it replaced moves nowhere now, and still reads as moved, for its own only.
    expect((await moves()).data?.slots).toEqual([]);
    const read = (client = customer()) =>
      client.GET('/v1/scheduling/bookings/{id}', { params: { path: { id } } });
    expect((await read()).data).toMatchObject({ id, status: 'rescheduled', type: 'site_visit' });
    expect((await read(h.client('household-owner'))).response.status).toBe(404);
  });
});

describe('no double booking (S1), the plan’s verify', () => {
  it('lets exactly one of twenty concurrent requests take a slot', async () => {
    const id = await staffCalendar(STAFF_1);
    const attempts = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        admin().POST('/admin/scheduling/bookings', {
          body: {
            type: 'site_visit',
            startsAt: at(660),
            resourceId: id,
            locationRef: ADDRESS,
            subject: {
              kind: 'user',
              ref: `usr_01M4T0000000000000000000${String(i).padStart(2, '0')}`.slice(0, 30),
            },
          },
        }),
      ),
    );
    const statuses = attempts.map((a) => a.response.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    for (const failed of attempts.filter((a) => a.response.status !== 201)) {
      expect(['SLOT_TAKEN', 'SLOT_UNAVAILABLE']).toContain(failed.error?.error.code);
    }
    const [{ n }] = (
      await h.service.db.execute(
        sql`select count(*)::int as n from scheduling_bookings where status = 'confirmed'`,
      )
    ).rows as [{ n: number }];
    expect(n).toBe(1);
  });

  it('is enforced by the database whatever the code path', async () => {
    const id = await staffCalendar(STAFF_1);
    const row = (minute: number) => ({
      id: newId('bkg'),
      resourceId: id,
      type: 'site_visit' as const,
      status: 'confirmed' as const,
      startsAt: istInstant(tomorrow(), minute),
      endsAt: istInstant(tomorrow(), minute + 60),
      blockedFrom: istInstant(tomorrow(), minute - 30),
      blockedUntil: istInstant(tomorrow(), minute + 90),
      subjectKind: 'user' as const,
      subjectRef: CUSTOMER,
      createdBy: 'test',
      createdAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });
    await h.service.db.insert(schedulingBookings).values(row(600));
    await expect(h.service.db.insert(schedulingBookings).values(row(690))).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '23P01' }),
    });
    await h.service.db.insert(schedulingBookings).values(row(720));
    await expect(h.service.db.delete(schedulingBookings)).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/not deleted/) }),
    });
  });
});

describe('the consultation pool', () => {
  it('cancels the meeting of a booking that does not stand, and keeps the provider out of transactions', async () => {
    await staffCalendar(STAFF_1, ['consult']);
    const taken = await bookConsult(at(600));
    expect(taken.response.status).toBe(201);
    // The only colleague is busy at 10:00, so this booking fails after its meeting was made.
    const refused = await bookConsult(at(600), h.client('household-owner'));
    expect(refused.response.status).toBe(422);
    expect([...h.video.open]).toEqual([taken.data!.id]);

    const scheduling = createSchedulingService({
      db: h.service.db,
      clock: h.clock,
      video: h.video,
    });
    await expect(
      h.service.db.transaction((tx) =>
        scheduling.within(tx).bookConsult(STAFF_2, new Date(at(720)), undefined, {
          type: 'user',
          id: STAFF_2,
        }),
      ),
    ).rejects.toThrow('Prepare the meeting before the transaction');
  });

  it('books once for a double click carrying one Idempotency-Key, with two colleagues free', async () => {
    await staffCalendar(STAFF_1, ['consult']);
    await staffCalendar(STAFF_2, ['consult']);
    const click = () =>
      customer().POST('/v1/scheduling/bookings', {
        body: { type: 'consult', startsAt: at(600) },
        headers: { 'idempotency-key': 'test-key-customer-0001' },
      });
    const first = await click();
    const second = await click();
    expect([first.response.status, second.response.status]).toEqual([201, 201]);
    expect(second.data?.id).toBe(first.data?.id);
    expect(await h.service.db.select().from(schedulingBookings)).toHaveLength(1);
  });

  it('spreads bookings over free colleagues, and is full when they are', async () => {
    const one = await staffCalendar(STAFF_1, ['consult']);
    const two = await staffCalendar(STAFF_2, ['consult']);
    const a = await bookConsult(at(600));
    const b = await bookConsult(at(600), h.client('household-owner'));
    expect([a.response.status, b.response.status]).toEqual([201, 201]);
    const calendars = await Promise.all(
      [a.data!.id, b.data!.id].map(
        async (id) =>
          (
            await h.service.db
              .select()
              .from(schedulingBookings)
              .where(eq(schedulingBookings.id, id))
          )[0]?.resourceId,
      ),
    );
    expect(new Set(calendars)).toEqual(new Set([one, two]));
    expect((await bookConsult(at(600), h.client('org-owner'))).error?.error.code).toBe(
      'SLOT_UNAVAILABLE',
    );
    // The next booking goes to whoever has fewer that day.
    await admin().POST('/admin/scheduling/bookings', {
      body: {
        type: 'consult',
        startsAt: at(660),
        resourceId: one,
        subject: { kind: 'user', ref: STAFF_2 },
      },
    });
    const c = await bookConsult(at(720), h.client('org-owner'));
    const [placed] = await h.service.db
      .select()
      .from(schedulingBookings)
      .where(eq(schedulingBookings.id, c.data!.id));
    expect(placed?.resourceId).toBe(two);
  });

  it('books without a link when the video provider is down; the meeting sync makes it later', async () => {
    await staffCalendar(STAFF_1);
    h.video.down = true;
    const booked = await bookConsult(at(600));
    expect(booked.response.status, JSON.stringify(booked.error)).toBe(201);
    expect(booked.data?.joinUrl).toBeNull();
    const [{ n }] = (
      await h.service.db.execute(
        sql`select count(*)::int as n from scheduling_bookings where meeting_sync_at is not null`,
      )
    ).rows as [{ n: number }];
    expect(n).toBe(1);
  });
});

describe('calendars', () => {
  it('validates hours, and keeps time off clear of bookings', async () => {
    const id = await staffCalendar(STAFF_1);
    const bad = await admin().PUT('/admin/scheduling/resources/{id}/hours', {
      params: { path: { id } },
      body: { hours: [{ weekday: 1, startMinute: 545, endMinute: 600 }] },
    });
    expect(bad.error?.error.code).toBe('HOURS_INVALID');
    const booked = await bookConsult(at(600));
    const clash = await admin().POST('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
      body: { startsAt: at(570), endsAt: at(720), reason: 'Training' },
    });
    expect(clash.error?.error).toMatchObject({
      code: 'TIME_OFF_CLASHES',
      details: { bookings: [booked.data!.id] },
    });
    const off = await admin().POST('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
      body: { startsAt: at(720), endsAt: at(840), reason: 'Training' },
    });
    expect(off.response.status).toBe(201);
    const slots = await admin().GET('/admin/scheduling/resources/{id}/slots', {
      params: { path: { id }, query: { type: 'consult', from: tomorrow(), days: 1 } },
    });
    const starts = slots.data!.slots.map((s) => s.startsAt);
    expect(starts).not.toContain(at(720));
    expect(starts).not.toContain(at(600));
    expect(starts).toContain(at(840));
    const inverted = await admin().POST('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
      body: { startsAt: at(900), endsAt: at(840), reason: 'Oops' },
    });
    expect(inverted.error?.error.code).toBe('TIME_OFF_INVALID');
    const inactive = await admin().PUT('/admin/scheduling/resources/{id}', {
      params: { path: { id } },
      body: { name: 'Presales 1', skills: ['consult'], status: 'inactive' },
    });
    expect(inactive.data?.status).toBe('inactive');
    expect((await bookConsult(at(960))).error?.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('gives each vendor its own calendar for site visits and quick jobs', async () => {
    const owner = h.client('org-owner');
    expect(
      (await owner.GET('/v1/orgs/{orgId}/scheduling/hours', { params: { path: { orgId: ORG_A } } }))
        .data,
    ).toEqual({ hours: [] });
    const set = await owner.PUT('/v1/orgs/{orgId}/scheduling/hours', {
      params: { path: { orgId: ORG_A } },
      body: { hours: ALL_WEEK(540, 1080) },
    });
    expect(set.response.status).toBe(200);
    const [vendor] = (
      await admin().GET('/admin/scheduling/resources', { params: { query: { kind: 'vendor' } } })
    ).data!.resources;
    expect(vendor).toMatchObject({ ref: ORG_A, skills: ['site_visit', 'quick_job'] });

    const job = (minutes?: number, extra: Record<string, unknown> = {}) =>
      admin().POST('/admin/scheduling/bookings', {
        body: {
          type: 'quick_job',
          startsAt: at(600),
          resourceId: vendor!.id,
          locationRef: ADDRESS,
          subject: { kind: 'user', ref: NAMED },
          ...(minutes ? { minutes } : {}),
          ...extra,
        } as never,
      });
    const short = await job(45);
    expect(short.error?.error.code, JSON.stringify(short.error)).toBe('BOOKING_INVALID');
    expect((await job(90, { locationRef: undefined })).error?.error.code).toBe('BOOKING_INVALID');
    const consultOnVendor = await admin().POST('/admin/scheduling/bookings', {
      body: {
        type: 'consult',
        startsAt: at(600),
        resourceId: vendor!.id,
        subject: { kind: 'user', ref: NAMED },
      },
    });
    expect(consultOnVendor.error?.error.code).toBe('RESOURCE_UNSUITABLE');
    const visitWithoutCalendar = await admin().POST('/admin/scheduling/bookings', {
      body: {
        type: 'site_visit',
        startsAt: at(600),
        locationRef: ADDRESS,
        subject: { kind: 'user', ref: NAMED },
      },
    });
    expect(visitWithoutCalendar.error?.error.code).toBe('RESOURCE_REQUIRED');

    const booked = await job(90);
    expect(booked.data).toMatchObject({ endsAt: at(690) });
    expect(await events('scheduling.booking.confirmed.v1')).toEqual([
      expect.objectContaining({ type: 'quick_job', vendorRef: ORG_A, joinUrl: null }),
    ]);
    const listed = await h
      .client('org-member')
      .GET('/v1/orgs/{orgId}/scheduling/bookings', { params: { path: { orgId: ORG_A } } });
    expect(listed.data?.bookings.map((b) => b.id)).toEqual([booked.data!.id]);

    const complete = () =>
      owner.POST('/v1/orgs/{orgId}/scheduling/bookings/{id}/complete', {
        params: { path: { orgId: ORG_A, id: booked.data!.id } },
      });
    // A quick job's booking moves with its job (quick-jobs.md §8), never from the calendar.
    expect((await complete()).error?.error.code).toBe('QUICK_JOB_BOOKING');
    h.clock.set(new Date(Date.parse(at(700))));
    expect((await complete()).error?.error.code).toBe('QUICK_JOB_BOOKING');

    const timeOff = await owner.POST('/v1/orgs/{orgId}/scheduling/time-off', {
      params: { path: { orgId: ORG_A } },
      body: {
        startsAt: at(540, istDate(new Date(h.clock.now().getTime() + 5 * 86_400_000))),
        endsAt: at(1080, istDate(new Date(h.clock.now().getTime() + 5 * 86_400_000))),
        reason: 'Festival',
      },
    });
    expect(timeOff.response.status).toBe(201);
    // FS-06: the business lists its time off ahead, to remove what no longer stands.
    const timeOffListed = await h
      .client('org-member')
      .GET('/v1/orgs/{orgId}/scheduling/time-off', { params: { path: { orgId: ORG_A } } });
    expect(timeOffListed.data?.timeOff).toEqual([
      expect.objectContaining({ id: timeOff.data!.id, reason: 'Festival' }),
    ]);
    const elsewhere = await h
      .client('org-owner-elsewhere')
      .GET('/v1/orgs/{orgId}/scheduling/time-off', { params: { path: { orgId: ORG_A } } });
    expect(elsewhere.response.status).toBe(403);
    const removed = await owner.DELETE('/v1/orgs/{orgId}/scheduling/time-off/{timeOffId}', {
      params: { path: { orgId: ORG_A, timeOffId: timeOff.data!.id } },
    });
    expect(removed.response.status).toBe(204);
    const after = await owner.GET('/v1/orgs/{orgId}/scheduling/time-off', {
      params: { path: { orgId: ORG_A } },
    });
    expect(after.data?.timeOff).toEqual([]);
  });

  it('shows Ops a calendar’s week and time off, and lets them remove time off (FS-06)', async () => {
    const id = await staffCalendar(STAFF_1);
    const week = await admin().GET('/admin/scheduling/resources/{id}/hours', {
      params: { path: { id } },
    });
    expect(week.data?.hours).toHaveLength(7);
    expect(week.data?.hours[0]).toEqual({ weekday: 1, startMinute: 540, endMinute: 1080 });
    const off = await admin().POST('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
      body: { startsAt: at(720), endsAt: at(840), reason: 'Training' },
    });
    const listed = await admin().GET('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
    });
    expect(listed.data?.timeOff.map((t) => t.id)).toEqual([off.data!.id]);
    // Time off already over is not listed.
    h.clock.set(new Date(Date.parse(at(900))));
    const later = await admin().GET('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
    });
    expect(later.data?.timeOff).toEqual([]);
    const removed = await admin().DELETE('/admin/scheduling/resources/{id}/time-off/{timeOffId}', {
      params: { path: { id, timeOffId: off.data!.id } },
    });
    expect(removed.response.status).toBe(204);
    const again = await admin().DELETE('/admin/scheduling/resources/{id}/time-off/{timeOffId}', {
      params: { path: { id, timeOffId: off.data!.id } },
    });
    expect(again.response.status).toBe(404);
    const missing = await admin().GET('/admin/scheduling/resources/{id}/hours', {
      params: { path: { id: 'rsc_01M4T000000000000000000000' } },
    });
    expect(missing.response.status).toBe(404);
    // Reading calendars is Ops'; changing them takes scheduling:manage.
    const outsider = await customer().GET('/admin/scheduling/resources/{id}/time-off', {
      params: { path: { id } },
    });
    expect(outsider.response.status).toBe(403);
  });
});

describe('reminders (slice B)', () => {
  it('go once, 24 hours and 1 hour before the start', async () => {
    const scheduling = createSchedulingService({
      db: h.service.db,
      clock: h.clock,
      video: h.video,
    });
    await staffCalendar(STAFF_1);
    const dayAfter = istDate(new Date(h.clock.now().getTime() + 2 * 86_400_000));
    const booked = await bookConsult(at(600, dayAfter));
    const start = Date.parse(at(600, dayAfter));
    expect(await scheduling.remindDue()).toBe(0);
    h.clock.set(new Date(start - 23 * 3_600_000));
    expect(await scheduling.remindDue()).toBe(1);
    expect(await scheduling.remindDue()).toBe(0);
    h.clock.set(new Date(start - 50 * 60_000));
    expect(await scheduling.remindDue()).toBe(1);
    expect(
      (await events('scheduling.booking.reminder.v1')).map((e) => [e['bookingId'], e['lead']]),
    ).toEqual([
      [booked.data!.id, '24h'],
      [booked.data!.id, '1h'],
    ]);
  });

  it('skip the 24-hour reminder for a booking made inside that window', async () => {
    const scheduling = createSchedulingService({
      db: h.service.db,
      clock: h.clock,
      video: h.video,
    });
    await staffCalendar(STAFF_1);
    const booked = await bookConsult(at(600));
    expect(await scheduling.remindDue()).toBe(1);
    expect(await events('scheduling.booking.reminder.v1')).toEqual([]);
    h.clock.set(new Date(Date.parse(at(600)) - 30 * 60_000));
    await scheduling.remindDue();
    expect(await events('scheduling.booking.reminder.v1')).toEqual([
      expect.objectContaining({ bookingId: booked.data!.id, lead: '1h' }),
    ]);
  });
});
