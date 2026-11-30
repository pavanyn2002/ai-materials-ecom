// A project's bookings as Ops work them (scheduling.md §3, §4; G1, TP-12): each consultation and
// inspection with its calendar, what it replaced and why it ended, what Ops may do with it now,
// and the booking forms' values as core-api takes them. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istToIso, textOf } from './dispatch';
import { moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ProjectBooking = Json<'/admin/projects/{id}/bookings'>['bookings'][number];
export type BookingStatus = ProjectBooking['status'];
export type Calendar = Json<'/admin/scheduling/resources'>['resources'][number];
export type Slot = Json<'/admin/scheduling/resources/{id}/slots'>['slots'][number];

const BOOKING_ID = /^bkg_[0-9A-HJKMNP-TV-Z]{26}$/;
const CALENDAR_ID = /^rsc_[0-9A-HJKMNP-TV-Z]{26}$/;
/** A reason core-api takes for a cancel, which the customer is told (3 to 500 characters). */
export const BOOKING_REASON = { min: 3, max: 500 } as const;
/** How far ahead the forms offer free times, and how many at most. */
export const SLOT_DAYS = 7;
export const SLOTS_SHOWN = 80;

export const BOOKING_STATUS: Record<BookingStatus, { label: string; tone: Tone }> = {
  confirmed: { label: 'Confirmed', tone: 'success' },
  rescheduled: { label: 'Moved', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  completed: { label: 'Done', tone: 'info' },
  no_show: { label: 'No-show', tone: 'warning' },
};

const BOOKING_TYPE: Record<string, string> = {
  consult: 'Video consultation',
  site_visit: 'Inspection (site visit)',
  quick_job: 'Job',
  viewing: 'Viewing',
};

const CHANGED_BY: Record<string, string> = {
  customer: 'the customer',
  vendor: 'the vendor',
  staff: 'Ops',
  system: 'the system',
};

export const bookingType = (type: string) => BOOKING_TYPE[type] ?? type;

/** What Ops may do with a booking now: move or cancel it before it starts, close it after. */
export type BookingStep = 'change' | 'close' | 'none';

export interface BookingRow {
  id: string;
  type: string;
  when: string;
  calendar: string;
  status: { label: string; tone: Tone };
  /** What happened to it, or what it replaced, in words. */
  history: string | null;
  step: BookingStep;
  resourceId: string;
  /** For the forms: its type as Scheduling names it. */
  bookingType: string;
}

function historyOf(b: ProjectBooking, all: readonly ProjectBooking[]): string | null {
  const by = b.changedBy ? (CHANGED_BY[b.changedBy] ?? b.changedBy) : null;
  if (b.status === 'cancelled') {
    return `Cancelled${by ? ` by ${by}` : ''}${b.cancelReason ? `: ${b.cancelReason}` : ''}`;
  }
  if (b.status === 'rescheduled') return `Moved${by ? ` by ${by}` : ''} to a new time`;
  if (b.rescheduledFrom) {
    const before = all.find((x) => x.id === b.rescheduledFrom);
    return before ? `Moved here from ${moment(before.startsAt)}` : 'Moved here from another time';
  }
  return null;
}

/** The project's bookings, by start as core-api sends them. */
export function bookingRows(bookings: readonly ProjectBooking[], now: Date): BookingRow[] {
  return bookings.map((b) => {
    const started = Date.parse(b.startsAt) <= now.getTime();
    return {
      id: b.id,
      type: bookingType(b.type),
      when: moment(b.startsAt),
      calendar: b.resourceName ?? b.resourceId,
      status: BOOKING_STATUS[b.status],
      history: historyOf(b, bookings),
      step: b.status !== 'confirmed' ? 'none' : started ? 'close' : 'change',
      resourceId: b.resourceId,
      bookingType: b.type,
    };
  });
}

/** A project takes new bookings until its contract (core-api's `isOpen`). */
export const takesBookings = (status: string) =>
  status === 'requested' ||
  status === 'inspected' ||
  status === 'shortlisted' ||
  status === 'quoting';

/** A project booking's type as the slots read takes it; null for any other kind. */
export const movableType = (type: string): 'consult' | 'site_visit' | null =>
  type === 'consult' || type === 'site_visit' ? type : null;

/** Active staff calendars that take inspections: the field team's. */
export const fieldCalendars = (calendars: readonly Calendar[]) =>
  calendars.filter((c) => c.status === 'active' && c.skills.includes('site_visit'));

/** The calendar the inspection form books on: the one asked for, else the first. */
export function chosenCalendar(
  calendars: readonly Calendar[],
  asked: string | undefined,
): Calendar | null {
  return calendars.find((c) => c.id === asked) ?? calendars[0] ?? null;
}

/** Free times as the forms list them, soonest first and at most `SLOTS_SHOWN`. */
export const slotOptions = (slots: readonly Slot[]) =>
  slots.slice(0, SLOTS_SHOWN).map((s) => ({ value: s.startsAt, label: moment(s.startsAt) }));

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** A start: a free time picked from the list, else a time typed in India; after now. */
function startOf(form: FormData, now: Date): string | null {
  const slot = text(form, 'slot');
  const at = slot ? (Number.isNaN(Date.parse(slot)) ? null : new Date(slot).toISOString()) : null;
  const startsAt = at ?? istToIso(text(form, 'startsAt'));
  return startsAt && Date.parse(startsAt) > now.getTime() ? startsAt : null;
}

export type NewBooking =
  | { type: 'consult'; startsAt: string }
  | { type: 'site_visit'; startsAt: string; resourceId: string };

/** A consultation (the pool finds a colleague) or an inspection on a named field calendar. */
export function parseNewBooking(form: FormData, now: Date): Parsed<NewBooking> {
  const type = text(form, 'type');
  if (type !== 'consult' && type !== 'site_visit') return { ok: false, error: 'booking_type' };
  const startsAt = startOf(form, now);
  if (!startsAt) return { ok: false, error: 'booking_time' };
  if (type === 'consult') return { ok: true, value: { type, startsAt } };
  const resourceId = text(form, 'resourceId');
  if (!CALENDAR_ID.test(resourceId)) return { ok: false, error: 'booking_calendar' };
  return { ok: true, value: { type, startsAt, resourceId } };
}

/** The booking a form acts on. */
export function bookingIdOf(form: FormData): string | null {
  const id = text(form, 'bookingId');
  return BOOKING_ID.test(id) ? id : null;
}

/** A move to a new start. */
export function parseMove(form: FormData, now: Date): Parsed<{ id: string; startsAt: string }> {
  const id = bookingIdOf(form);
  if (!id) return { ok: false, error: 'form' };
  const startsAt = startOf(form, now);
  return startsAt ? { ok: true, value: { id, startsAt } } : { ok: false, error: 'booking_time' };
}

/** A cancel with the reason the customer is told. */
export function parseBookingCancel(form: FormData): Parsed<{ id: string; reason: string }> {
  const id = bookingIdOf(form);
  if (!id) return { ok: false, error: 'form' };
  const reason = textOf(text(form, 'reason'), BOOKING_REASON.min, BOOKING_REASON.max);
  return reason ? { ok: true, value: { id, reason } } : { ok: false, error: 'booking_reason' };
}

/** After the start: the visit happened, or nobody was there. */
export function parseClose(form: FormData): Parsed<{ id: string; to: 'complete' | 'no-show' }> {
  const id = bookingIdOf(form);
  const to = text(form, 'to');
  if (!id || (to !== 'complete' && to !== 'no-show')) return { ok: false, error: 'form' };
  return { ok: true, value: { id, to } };
}

/** Scheduling's refusals in this screen's words; the rest as they come. */
export function bookingError(code: string): string {
  if (code === 'INVALID_TRANSITION') return 'booking_changed';
  if (code === 'PROJECT_CLOSED') return 'project_closed';
  return code;
}
