// The customer's own booking (scheduling.md S4, S5; G1, TP-12): whether they may move or cancel it
// here, and the forms' values as core-api takes them. core-api checks again, and refuses a change
// inside the type's cutoff (TOO_LATE_TO_CHANGE). Pure: unit-tested.

/** Consultations and inspections change here; a job or a viewing changes through its own page. */
const CHANGEABLE = new Set(['consult', 'site_visit']);

/** A cancel's reason (core-api: 3 to 500 characters). */
export const CANCEL_REASON = { min: 3, max: 500 } as const;
/** How far ahead the move form offers free times (core-api: at most 21 days). */
export const MOVE_DAYS = 14;
/** Free times listed at most. */
export const MOVES_SHOWN = 60;

const BOOKING_ID = /^bkg_[0-9A-HJKMNP-TV-Z]{26}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

/**
 * A booking held as a video call: only a consultation (core-api's scheduling rules). A site visit
 * is in person, though its calendar invite carries a meeting link, so it offers no call to join.
 */
export const isCall = (type: string) => type === 'consult';

/** A kind of booking the customer changes here. */
export const changeableType = (type: string) => CHANGEABLE.has(type);

/** The customer may still try to move or cancel it: confirmed, not started, a kind changed here. */
export const changeable = (
  booking: { type: string; status: string; startsAt: string },
  now: Date,
): boolean =>
  booking.status === 'confirmed' &&
  changeableType(booking.type) &&
  Date.parse(booking.startsAt) > now.getTime();

/** The booking a form names; null when it is not a booking id. */
export function bookingIdOf(form: FormData): string | null {
  const id = String(form.get('bookingId') ?? '');
  return BOOKING_ID.test(id) ? id : null;
}

/** The new start picked from the free times; null when it is not one. */
export function newStartOf(form: FormData): string | null {
  const at = String(form.get('startsAt') ?? '');
  return ISO_INSTANT.test(at) && !Number.isNaN(Date.parse(at)) ? at : null;
}

/** The reason for a cancel, trimmed; null when too short or too long. */
export function cancelReasonOf(form: FormData): string | null {
  const reason = String(form.get('reason') ?? '').trim();
  return reason.length >= CANCEL_REASON.min && reason.length <= CANCEL_REASON.max ? reason : null;
}

/** The customer's bookings list (FS-06). */
export const BOOKINGS_PATH = '/account/bookings';
/** How far ahead the consultation form offers free times (core-api: at most 21 days). */
export const CONSULT_DAYS = 14;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The submit's idempotency key, made when the form was drawn; null when absent or malformed. */
export function submitKeyOf(form: FormData): string | null {
  const key = String(form.get('submitKey') ?? '');
  return UUID.test(key) ? key : null;
}

/** A booking's state as a tone: booked is safe, missed a problem, the rest done or neutral. */
export function bookingTone(status: string): 'safe' | 'problem' | 'done' | 'neutral' {
  if (status === 'confirmed') return 'safe';
  if (status === 'no_show') return 'problem';
  if (status === 'completed') return 'done';
  return 'neutral';
}

/** Soonest first. */
export const soonestFirst = <B extends { startsAt: string }>(bookings: readonly B[]): B[] =>
  [...bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
