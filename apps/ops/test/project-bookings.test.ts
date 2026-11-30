// A project's bookings as Ops work them (scheduling.md §3; G1, TP-12): each booking with its
// history and what Ops may do now, the calendars and free times the forms offer, and the forms.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  bookingError,
  bookingIdOf,
  bookingRows,
  bookingType,
  chosenCalendar,
  fieldCalendars,
  movableType,
  parseBookingCancel,
  parseClose,
  parseMove,
  parseNewBooking,
  slotOptions,
  SLOTS_SHOWN,
  takesBookings,
  type Calendar,
  type ProjectBooking,
} from '../src/lib/project-bookings';

const NOW = new Date('2026-10-13T06:00:00Z'); // 11:30 IST
const id = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const [B1, B2, B3] = [id('bkg', 'A'), id('bkg', 'B'), id('bkg', 'C')];
const FIELD = id('rsc', 'F');

const booking = (over: Partial<ProjectBooking>): ProjectBooking => ({
  id: B1,
  type: 'site_visit',
  status: 'confirmed',
  startsAt: '2026-10-14T08:30:00.000Z',
  endsAt: '2026-10-14T09:30:00.000Z',
  joinUrl: null,
  resourceId: FIELD,
  resourceName: 'Field team',
  rescheduledFrom: null,
  changedBy: null,
  cancelReason: null,
  ...over,
});

const calendar = (over: Partial<Calendar>): Calendar => ({
  id: FIELD,
  kind: 'staff',
  ref: id('usr', 'S'),
  name: 'Field team',
  skills: ['site_visit'],
  status: 'active',
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('the bookings in words', () => {
  it('tells each booking’s history and what Ops may do with it now', () => {
    const rows = bookingRows(
      [
        booking({ status: 'rescheduled', changedBy: 'staff' }),
        booking({
          id: B2,
          status: 'cancelled',
          startsAt: '2026-10-14T10:30:00.000Z',
          rescheduledFrom: B1,
          changedBy: 'customer',
          cancelReason: 'Travelling',
        }),
        booking({
          id: B3,
          type: 'consult',
          startsAt: '2026-10-13T05:00:00.000Z',
          resourceName: null,
          rescheduledFrom: B1,
        }),
      ],
      NOW,
    );
    expect(rows.map((r) => [r.type, r.status.label, r.history, r.step])).toEqual([
      ['Inspection (site visit)', 'Moved', 'Moved by Ops to a new time', 'none'],
      ['Inspection (site visit)', 'Cancelled', 'Cancelled by the customer: Travelling', 'none'],
      ['Video consultation', 'Confirmed', 'Moved here from 14 Oct 2026, 2:00 pm', 'close'],
    ]);
    expect(rows[0]).toMatchObject({ when: '14 Oct 2026, 2:00 pm', calendar: 'Field team' });
    // A calendar gone shows its id.
    expect(rows[2]?.calendar).toBe(FIELD);
  });

  it('lets Ops change a booking before it starts, and says less when it knows less', () => {
    const [upcoming, moved, cancelled] = bookingRows(
      [
        booking({}),
        booking({ id: B2, rescheduledFrom: id('bkg', 'Z') }),
        booking({ id: B3, status: 'cancelled' }),
      ],
      NOW,
    );
    expect(upcoming).toMatchObject({ step: 'change', history: null, bookingType: 'site_visit' });
    expect(moved?.history).toBe('Moved here from another time');
    expect(cancelled?.history).toBe('Cancelled');
    expect(bookingType('quick_job')).toBe('Job');
    expect(bookingType('something')).toBe('something');
  });

  it('takes bookings only before the contract, and moves only what it can read slots for', () => {
    expect(['requested', 'inspected', 'shortlisted', 'quoting'].map(takesBookings)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(['contracted', 'completed', 'cancelled'].some(takesBookings)).toBe(false);
    expect(movableType('consult')).toBe('consult');
    expect(movableType('site_visit')).toBe('site_visit');
    expect(movableType('quick_job')).toBeNull();
  });
});

describe('calendars and free times', () => {
  it('offers active calendars that take inspections, the one asked for first', () => {
    const other = calendar({ id: id('rsc', 'G'), name: 'North team' });
    const calendars = fieldCalendars([
      calendar({}),
      other,
      calendar({ id: id('rsc', 'H'), skills: ['consult'] }),
      calendar({ id: id('rsc', 'I'), status: 'inactive' }),
    ]);
    expect(calendars.map((c) => c.name)).toEqual(['Field team', 'North team']);
    expect(chosenCalendar(calendars, other.id)).toBe(other);
    expect(chosenCalendar(calendars, 'rsc_unknown')?.id).toBe(FIELD);
    expect(chosenCalendar([], undefined)).toBeNull();
  });

  it('lists free times in India, soonest first and not too many', () => {
    const slots = Array.from({ length: SLOTS_SHOWN + 5 }, (_, i) => ({
      startsAt: new Date(Date.parse('2026-10-14T03:30:00.000Z') + i * 1_800_000).toISOString(),
      endsAt: new Date(Date.parse('2026-10-14T04:30:00.000Z') + i * 1_800_000).toISOString(),
    }));
    const options = slotOptions(slots);
    expect(options).toHaveLength(SLOTS_SHOWN);
    expect(options[0]).toEqual({
      value: '2026-10-14T03:30:00.000Z',
      label: '14 Oct 2026, 9:00 am',
    });
  });
});

describe('the forms', () => {
  it('books an inspection on a calendar at a free time, or a consultation at a typed time', () => {
    expect(
      parseNewBooking(
        form({ type: 'site_visit', slot: '2026-10-14T08:30:00.000Z', resourceId: FIELD }),
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: { type: 'site_visit', startsAt: '2026-10-14T08:30:00.000Z', resourceId: FIELD },
    });
    expect(parseNewBooking(form({ type: 'consult', startsAt: '2026-10-14T15:00' }), NOW)).toEqual({
      ok: true,
      value: { type: 'consult', startsAt: '2026-10-14T09:30:00.000Z' },
    });
  });

  it('refuses a kind, time or calendar it cannot book', () => {
    const refusal = (fields: Record<string, string>) => parseNewBooking(form(fields), NOW);
    expect(refusal({ type: 'quick_job' })).toEqual({ ok: false, error: 'booking_type' });
    expect(refusal({ type: 'consult', startsAt: '2026-10-13T09:00' })).toEqual({
      ok: false,
      error: 'booking_time',
    });
    expect(refusal({ type: 'consult', slot: 'soon' })).toEqual({
      ok: false,
      error: 'booking_time',
    });
    expect(refusal({ type: 'site_visit', slot: '2026-10-14T08:30:00.000Z' })).toEqual({
      ok: false,
      error: 'booking_calendar',
    });
  });

  it('moves, cancels with a reason, and closes a named booking', () => {
    expect(bookingIdOf(form({ bookingId: 'bkg_nope' }))).toBeNull();
    expect(parseMove(form({ bookingId: B1, slot: '2026-10-15T04:00:00.000Z' }), NOW)).toEqual({
      ok: true,
      value: { id: B1, startsAt: '2026-10-15T04:00:00.000Z' },
    });
    expect(parseMove(form({ bookingId: B1 }), NOW)).toEqual({ ok: false, error: 'booking_time' });
    expect(parseMove(form({}), NOW)).toEqual({ ok: false, error: 'form' });
    expect(parseBookingCancel(form({ bookingId: B1, reason: ' Customer called ' }))).toEqual({
      ok: true,
      value: { id: B1, reason: 'Customer called' },
    });
    expect(parseBookingCancel(form({ bookingId: B1, reason: 'no' }))).toEqual({
      ok: false,
      error: 'booking_reason',
    });
    expect(parseBookingCancel(form({ reason: 'Customer called' }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(parseClose(form({ bookingId: B1, to: 'no-show' }))).toEqual({
      ok: true,
      value: { id: B1, to: 'no-show' },
    });
    expect(parseClose(form({ bookingId: B1, to: 'cancel' }))).toEqual({ ok: false, error: 'form' });
  });

  it('puts Scheduling’s refusals in this screen’s words', () => {
    expect(bookingError('INVALID_TRANSITION')).toBe('booking_changed');
    expect(bookingError('PROJECT_CLOSED')).toBe('project_closed');
    expect(bookingError('SLOT_TAKEN')).toBe('SLOT_TAKEN');
    const codes = ['booking_changed', 'project_closed', 'booking_calendar', 'RESOURCE_UNSUITABLE'];
    for (const code of codes) expect(errorText(code)).not.toBe('That did not work; try again.');
    expect(noticeText('booking_moved')).toMatch(/old booking stays in the history/);
  });
});
