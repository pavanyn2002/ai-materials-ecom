// Ops' calendars (scheduling.md §4, FS-06): the list, the edit and new-calendar forms, the week's
// editor, time off in whole IST days, and booking for someone, as core-api takes them.
import { describe, expect, it } from 'vitest';
import {
  bookingsWindow,
  calendarRows,
  istDay,
  parseBookFor,
  parseCalendar,
  parseNewCalendar,
  parseTimeOff,
  parseWeek,
  weekRows,
  weekSummary,
  type Calendar,
} from '../src/lib/calendars';

const CAL: Calendar = {
  id: 'rsc_01J9Z8Y7X6W5V4T3S2R1Q0P9AA',
  kind: 'staff',
  ref: 'usr_01J9Z8Y7X6W5V4T3S2R1Q0P9AA',
  name: 'Presales',
  skills: ['consult', 'site_visit'],
  status: 'active',
};
const USER = 'usr_01J9Z8Y7X6W5V4T3S2R1Q0P9BB';
const ORG = 'org_01J9Z8Y7X6W5V4T3S2R1Q0P9BB';
const ADDRESS = 'adr_01J9Z8Y7X6W5V4T3S2R1Q0P9BB';
const NOW = new Date('2026-11-26T06:00:00.000Z');

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) f.append(k, value);
  }
  return f;
};

describe('the list', () => {
  it('shows active calendars first, then by name, with what they take', () => {
    const rows = calendarRows([
      { ...CAL, id: 'b', name: 'Zed', status: 'active' },
      { ...CAL, id: 'a', name: 'Alpha', status: 'inactive' },
      { ...CAL, id: 'c', name: 'Beta', kind: 'vendor', skills: ['quick_job'] },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'a']);
    expect(rows[0]).toMatchObject({ kind: 'Vendor', skills: 'Quick job', active: true });
  });
});

describe('the calendar forms', () => {
  it('take a name, at least one type and a status', () => {
    expect(
      parseCalendar(form({ name: 'Field team', skills: ['site_visit'], status: 'inactive' })),
    ).toEqual({
      ok: true,
      value: { name: 'Field team', skills: ['site_visit'], status: 'inactive' },
    });
    expect(parseCalendar(form({ name: 'F', skills: ['consult'] }))).toMatchObject({
      error: 'calendar_name',
    });
    expect(parseCalendar(form({ name: 'Field', skills: [] }))).toMatchObject({
      error: 'calendar_skills',
    });
    expect(parseCalendar(form({ name: 'Field', skills: ['bogus'] }))).toMatchObject({
      error: 'calendar_skills',
    });
  });

  it('name a user for staff and a business for a vendor', () => {
    const base = { name: 'Crew', skills: ['quick_job'] };
    expect(parseNewCalendar(form({ ...base, kind: 'vendor', ref: ORG }))).toMatchObject({
      ok: true,
      value: { kind: 'vendor', ref: ORG, status: 'active' },
    });
    expect(parseNewCalendar(form({ ...base, kind: 'staff', ref: ORG }))).toMatchObject({
      error: 'calendar_ref',
    });
    expect(parseNewCalendar(form({ ...base, kind: 'robot', ref: USER }))).toMatchObject({
      error: 'calendar_kind',
    });
  });
});

describe('the week', () => {
  it('shows saved days and suggests 9 to 6 for the rest', () => {
    const rows = weekRows([{ weekday: 2, startMinute: 570, endMinute: 1440 }]);
    expect(rows[1]).toMatchObject({ label: 'Tuesday', on: true, start: '09:30', end: '00:00' });
    expect(rows[0]).toMatchObject({ on: false, start: '09:00', end: '18:00' });
    expect(weekSummary([{ weekday: 1, startMinute: 540, endMinute: 1080 }])).toEqual([
      'Monday 09:00–18:00',
    ]);
  });

  it('takes the days switched on, an end of 00:00 as midnight, and refuses an end before a start', () => {
    expect(
      parseWeek(form({ d1_on: 'on', d1_start: '09:00', d1_end: '00:00', d2_start: '09:00' })),
    ).toEqual({
      ok: true,
      value: [{ weekday: 1, startMinute: 540, endMinute: 1440 }],
    });
    expect(parseWeek(form({ d3_on: 'on', d3_start: '18:00', d3_end: '09:00' }))).toMatchObject({
      error: 'hours_form',
    });
  });
});

describe('time off', () => {
  it('runs whole IST days, one day when no end is given', () => {
    expect(parseTimeOff(form({ from: '2026-12-01', to: '2026-12-02', reason: 'Diwali' }))).toEqual({
      ok: true,
      value: {
        startsAt: '2026-11-30T18:30:00.000Z',
        endsAt: '2026-12-02T18:30:00.000Z',
        reason: 'Diwali',
      },
    });
    expect(parseTimeOff(form({ from: '2026-12-01', reason: 'Off' }))).toMatchObject({
      ok: true,
      value: { endsAt: '2026-12-01T18:30:00.000Z' },
    });
    expect(
      parseTimeOff(form({ from: '2026-12-02', to: '2026-12-01', reason: 'Off' })),
    ).toMatchObject({
      error: 'time_off_days',
    });
    expect(parseTimeOff(form({ from: '2026-12-01', reason: 'x' }))).toMatchObject({
      error: 'time_off_reason',
    });
  });
});

describe('booking for someone', () => {
  it('takes a free time, who it is for and, for a site visit, the address', () => {
    const slot = '2026-11-27T05:30:00.000Z';
    expect(parseBookFor(form({ type: 'consult', slot, subjectRef: USER }), CAL, NOW)).toEqual({
      ok: true,
      value: {
        type: 'consult',
        startsAt: slot,
        resourceId: CAL.id,
        subject: { kind: 'user', ref: USER },
      },
    });
    expect(
      parseBookFor(
        form({
          type: 'site_visit',
          startsAt: '2026-11-27T11:00',
          subjectRef: ORG,
          locationRef: ADDRESS,
        }),
        CAL,
        NOW,
      ),
    ).toMatchObject({
      ok: true,
      value: {
        startsAt: '2026-11-27T05:30:00.000Z',
        subject: { kind: 'org', ref: ORG },
        locationRef: ADDRESS,
      },
    });
  });

  it('refuses a type the calendar does not take, the past, no subject, a visit without an address', () => {
    const slot = '2026-11-27T05:30:00.000Z';
    expect(
      parseBookFor(form({ type: 'quick_job', slot, subjectRef: USER }), CAL, NOW),
    ).toMatchObject({ error: 'booking_type' });
    expect(
      parseBookFor(
        form({ type: 'consult', slot: '2026-11-25T05:30:00.000Z', subjectRef: USER }),
        CAL,
        NOW,
      ),
    ).toMatchObject({ error: 'booking_time' });
    expect(
      parseBookFor(form({ type: 'consult', slot, subjectRef: 'someone' }), CAL, NOW),
    ).toMatchObject({ error: 'booking_subject' });
    expect(
      parseBookFor(form({ type: 'site_visit', slot, subjectRef: USER }), CAL, NOW),
    ).toMatchObject({ error: 'booking_location' });
    expect(
      parseBookFor(form({ type: 'consult', slot, subjectRef: USER, minutes: '60' }), CAL, NOW),
    ).toMatchObject({ error: 'booking_minutes' });
    expect(
      parseBookFor(form({ type: 'consult', slot, subjectRef: USER, contextRef: 'x' }), CAL, NOW),
    ).toMatchObject({ error: 'booking_context' });
  });

  it('lists from a day ago to two weeks ahead, and free times from today in India', () => {
    expect(bookingsWindow(NOW)).toEqual({
      from: '2026-11-25T06:00:00.000Z',
      until: '2026-12-10T06:00:00.000Z',
    });
    expect(istDay(new Date('2026-11-26T19:00:00.000Z'))).toBe('2026-11-27');
  });
});
