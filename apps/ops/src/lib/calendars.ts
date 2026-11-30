// Ops' calendars (docs/design/scheduling.md §4, FS-06): every staff and vendor calendar, its
// name, skills and status, its working week in India time, its time off and its bookings, and
// booking for someone on it. The forms' values as core-api takes them; core-api checks
// everything again (hours that overlap, time off over bookings, a free time). Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istToIso, textOf } from './dispatch';
import { moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type Calendar = Json<'/admin/scheduling/resources'>['resources'][number];
export type TimeOff = Json<'/admin/scheduling/resources/{id}/time-off'>['timeOff'][number];
export type CalendarBooking = Json<'/admin/scheduling/bookings'>['bookings'][number];
export type HoursWindow = Json<'/admin/scheduling/resources/{id}/hours'>['hours'][number];
export type BookingType = Calendar['skills'][number];

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const CALENDAR_ID = /^rsc_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TIME_OFF_ID = /^tof_[0-9A-HJKMNP-TV-Z]{26}$/;
const USER_ID = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;
const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;
const CONTEXT_REF = /^[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The booking types a calendar serves, as Ops read them. */
export const BOOKING_TYPES: Record<BookingType, string> = {
  consult: 'Video consultation',
  site_visit: 'Site visit',
  quick_job: 'Quick job',
  viewing: 'Viewing',
};
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** How far the calendar page lists bookings: from yesterday, two weeks ahead. */
export const BOOKINGS_DAYS = 14;
/** How far ahead the booking form offers free times, and how many at most. */
export const FREE_DAYS = 7;
export const FREE_SHOWN = 80;

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The calendars list: active first, then by name. */
export function calendarRows(calendars: readonly Calendar[]) {
  return [...calendars]
    .sort((a, b) =>
      a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'active' ? -1 : 1,
    )
    .map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind === 'staff' ? 'Staff' : 'Vendor',
      ref: c.ref,
      skills: c.skills.map((s) => BOOKING_TYPES[s]).join(', '),
      active: c.status === 'active',
    }));
}

export interface CalendarInput {
  name: string;
  skills: BookingType[];
  status: 'active' | 'inactive';
}

/** The edit form: a name of 2 to 120 characters, at least one type it serves, its status. */
export function parseCalendar(form: FormData): Parsed<CalendarInput> {
  const name = textOf(text(form, 'name'), 2, 120);
  if (!name) return { ok: false, error: 'calendar_name' };
  const skills = (Object.keys(BOOKING_TYPES) as BookingType[]).filter((s) =>
    form.getAll('skills').includes(s),
  );
  if (skills.length === 0) return { ok: false, error: 'calendar_skills' };
  const status = text(form, 'status') === 'inactive' ? 'inactive' : 'active';
  return { ok: true, value: { name, skills, status } };
}

/** A new calendar: a staff member's (a user id) or a vendor's (an organisation id). */
export function parseNewCalendar(
  form: FormData,
): Parsed<CalendarInput & { kind: 'staff' | 'vendor'; ref: string }> {
  const kind = text(form, 'kind');
  const ref = text(form, 'ref');
  if (kind !== 'staff' && kind !== 'vendor') return { ok: false, error: 'calendar_kind' };
  if (!(kind === 'staff' ? USER_ID : ORG_ID).test(ref)) return { ok: false, error: 'calendar_ref' };
  const rest = parseCalendar(form);
  return rest.ok ? { ok: true, value: { ...rest.value, kind, ref } } : rest;
}

/** 570 → "09:30". */
export const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

function minuteOf(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

const DAY_END = 24 * 60;

/** The week's editor: one row per weekday, its first saved window or 9 to 6 switched off. */
export function weekRows(saved: readonly HoursWindow[]) {
  return WEEKDAYS.map((label, i) => {
    const weekday = i + 1;
    const window = saved.find((w) => w.weekday === weekday);
    return {
      weekday,
      label,
      on: window !== undefined,
      start: hhmm(window?.startMinute ?? 9 * 60),
      end: hhmm((window?.endMinute ?? 18 * 60) % DAY_END),
    };
  });
}

/** The editor's fields (`d1_on`, `d1_start`, `d1_end` …) as windows; an error when one is wrong. */
export function parseWeek(form: FormData): Parsed<HoursWindow[]> {
  const hours: HoursWindow[] = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    if (text(form, `d${weekday}_on`) !== 'on') continue;
    const start = minuteOf(text(form, `d${weekday}_start`));
    const endField = minuteOf(text(form, `d${weekday}_end`));
    // An end of "00:00" is the end of the day.
    const end = endField === 0 ? DAY_END : endField;
    if (start === null || end === null || end <= start) return { ok: false, error: 'hours_form' };
    hours.push({ weekday, startMinute: start, endMinute: end });
  }
  return { ok: true, value: hours };
}

/** The week in one line per day it works: "Monday 09:00–18:00". */
export const weekSummary = (hours: readonly HoursWindow[]) =>
  hours.map((h) => `${WEEKDAYS[h.weekday - 1]} ${hhmm(h.startMinute)}–${hhmm(h.endMinute)}`);

/** Time off for whole IST days `from` to `to`, with a reason of 2 to 200 characters. */
export function parseTimeOff(
  form: FormData,
): Parsed<{ startsAt: string; endsAt: string; reason: string }> {
  const from = text(form, 'from');
  const to = text(form, 'to') || from;
  if (!DAY.test(from) || !DAY.test(to) || to < from) return { ok: false, error: 'time_off_days' };
  const reason = textOf(text(form, 'reason'), 2, 200);
  if (!reason) return { ok: false, error: 'time_off_reason' };
  const IST = 330 * 60_000;
  const startsAt = new Date(Date.parse(`${from}T00:00:00Z`) - IST).toISOString();
  const endsAt = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000 - IST).toISOString();
  return { ok: true, value: { startsAt, endsAt, reason } };
}

/** Time off as listed: "From … to …" in India time, and why. */
export const timeOffRows = (rows: readonly TimeOff[]) =>
  rows.map((t) => ({
    id: t.id,
    when: `${moment(t.startsAt)} to ${moment(t.endsAt)}`,
    reason: t.reason,
  }));

/** Today's date in India: where the free times start. */
export const istDay = (now: Date) =>
  new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** The bookings window the page lists: from a day ago, `BOOKINGS_DAYS` ahead. */
export function bookingsWindow(now: Date): { from: string; until: string } {
  return {
    from: new Date(now.getTime() - 86_400_000).toISOString(),
    until: new Date(now.getTime() + BOOKINGS_DAYS * 86_400_000).toISOString(),
  };
}

export interface BookFor {
  type: BookingType;
  startsAt: string;
  resourceId: string;
  subject: { kind: 'user' | 'org'; ref: string };
  minutes?: number;
  locationRef?: string;
  contextRef?: string;
}

/**
 * Booking for someone on this calendar: a type it serves, a free time picked (or a time typed in
 * India) after now, who it is for (a person or a business), and for a site visit or a job the
 * site's address; a job's length in minutes (30 to 480); what it is about, optionally.
 */
export function parseBookFor(
  form: FormData,
  calendar: Pick<Calendar, 'id' | 'skills'>,
  now: Date,
): Parsed<BookFor> {
  const type = text(form, 'type') as BookingType;
  if (!calendar.skills.includes(type)) return { ok: false, error: 'booking_type' };
  const slot = text(form, 'slot');
  const startsAt =
    slot && !Number.isNaN(Date.parse(slot))
      ? new Date(slot).toISOString()
      : istToIso(text(form, 'startsAt'));
  if (!startsAt || Date.parse(startsAt) <= now.getTime())
    return { ok: false, error: 'booking_time' };
  const ref = text(form, 'subjectRef');
  const kind = USER_ID.test(ref) ? 'user' : ORG_ID.test(ref) ? 'org' : null;
  if (!kind) return { ok: false, error: 'booking_subject' };
  const locationRef = text(form, 'locationRef');
  if (type !== 'consult' && !ADDRESS_ID.test(locationRef)) {
    return { ok: false, error: 'booking_location' };
  }
  const minutesText = text(form, 'minutes');
  const minutes = minutesText ? Number(minutesText) : undefined;
  if (
    minutes !== undefined &&
    (type !== 'quick_job' || !Number.isInteger(minutes) || minutes < 30 || minutes > 480)
  ) {
    return { ok: false, error: 'booking_minutes' };
  }
  const contextRef = text(form, 'contextRef');
  if (contextRef && !CONTEXT_REF.test(contextRef)) return { ok: false, error: 'booking_context' };
  return {
    ok: true,
    value: {
      type,
      startsAt,
      resourceId: calendar.id,
      subject: { kind, ref },
      ...(minutes !== undefined ? { minutes } : {}),
      ...(type !== 'consult' ? { locationRef } : {}),
      ...(contextRef ? { contextRef } : {}),
    },
  };
}
