// Hiring a machine as a person (docs/design/equipment-rental.md §3, §4; TX-06 screens): the ask
// form read safely (India times to instants, whole units, a site for a delivery), what the renter
// may do on a booking in each state, and the paths. Pure: unit-tested. core-api prices the hire
// again (I3), checks the calendar under its lock at the owner's confirmation (I2) and holds the
// deposit through Payments (I4).
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Json<R> = R extends { content: { 'application/json': infer J } } ? J : never;
export type Machine = Json<CoreApiPaths['/v1/rentals/equipment/{id}']['get']['responses'][200]>;
export type QuoteBody = Json<
  NonNullable<CoreApiPaths['/v1/rentals/equipment/{id}/quote']['post']['requestBody']>
>;
export type Quote = Json<
  CoreApiPaths['/v1/rentals/equipment/{id}/quote']['post']['responses'][200]
>;
export type Detail = Json<CoreApiPaths['/v1/rentals/bookings/{id}']['get']['responses'][200]>;
export type Booking = Detail['booking'];
export type RentalRecord = Detail['records'][number];
export type BookingStatus = Booking['status'];
export type Segment = Json<
  CoreApiPaths['/v1/rentals/equipment/{id}/availability']['get']['responses'][200]
>['segments'][number];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const MACHINE_ID = new RegExp(`^rqe_${ULID}$`);
export const BOOKING_ID = new RegExp(`^rqb_${ULID}$`);
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RENTALS_PATH = '/account/rentals';
export const MACHINES_PATH = '/account/rentals/machines';
export const bookingPath = (id: string) => `${RENTALS_PATH}/${id}`;
export const machinePath = (id: string) => `${MACHINES_PATH}/${id}`;

/** core-api's limits (rentals/rules.ts). */
export const LIMITS = { units: 10_000, address: 300, note: 1000, reason: [3, 1000] } as const;

/** The fields the ask form sends, in the order of the page's query. */
export const ASK_FIELDS = [
  'unit',
  'startsAt',
  'endsAt',
  'quantity',
  'withOperator',
  'handoverMode',
  'siteAddress',
  'note',
] as const;

/** India time typed in a `datetime-local` field ("2026-12-01T09:00") as an instant; else null. */
export function istInstant(local: string): string | null {
  const m = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.exec(local);
  if (!m) return null;
  const at = new Date(`${local}:00+05:30`);
  if (Number.isNaN(at.getTime())) return null;
  // A date the calendar does not have (31 February) rolls over: refuse it.
  const back = new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
  return back === local ? at.toISOString() : null;
}

/** The billing units the machine has a rate for, smallest first. */
export function unitsOffered(
  m: Pick<Machine, 'rateHourPaise' | 'rateDayPaise' | 'rateMonthPaise'>,
) {
  return [
    ...(m.rateHourPaise ? (['hour'] as const) : []),
    ...(m.rateDayPaise ? (['day'] as const) : []),
    ...(m.rateMonthPaise ? (['month'] as const) : []),
  ];
}

type Read = (name: string) => string;

/**
 * The ask form (or the page's query) as core-api's quote and booking body, or a problem code.
 * Null when nothing was asked yet. A delivery needs the site's address; collecting needs none.
 */
export function askFrom(read: Read): QuoteBody | string | null {
  if (read('unit') === '' && read('startsAt') === '') return null;
  const unit = (['hour', 'day', 'month'] as const).find((u) => u === read('unit'));
  if (!unit) return 'rental_form';
  const startsAt = istInstant(read('startsAt'));
  const endsAt = istInstant(read('endsAt'));
  if (!startsAt || !endsAt || !(endsAt > startsAt)) return 'rental_period';
  const quantity = Number(read('quantity'));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMITS.units) {
    return 'rental_units';
  }
  const handoverMode = (['pickup', 'delivery'] as const).find((h) => h === read('handoverMode'));
  if (!handoverMode) return 'rental_form';
  const site = read('siteAddress').slice(0, LIMITS.address);
  if (handoverMode === 'delivery' && site.length < 5) return 'rental_site';
  return {
    unit,
    startsAt,
    endsAt,
    quantity,
    withOperator: read('withOperator') === 'on',
    handoverMode,
    siteAddress: handoverMode === 'delivery' ? site : null,
    note: read('note').slice(0, LIMITS.note) || null,
  };
}

/** An Idempotency-Key the page put in the form, or null. */
export const formKey = (value: unknown): string | null =>
  typeof value === 'string' && KEY.test(value) ? value : null;

/** A reason to cancel or dispute (3 to 1000 characters), or null. */
export function reasonFrom(value: unknown): string | null {
  const reason = typeof value === 'string' ? value.trim() : '';
  return reason.length >= LIMITS.reason[0] && reason.length <= LIMITS.reason[1] ? reason : null;
}

/** The return's claim on the deposit, when the owner made one. */
export const claimOf = (records: readonly RentalRecord[]): RentalRecord | null =>
  records.find((r) => r.kind === 'return' && r.claimPaise !== null) ?? null;

export interface RenterMoves {
  pay: boolean;
  cancel: boolean;
  answerClaim: boolean;
}

/**
 * What the renter may do now (§3): pay the deposit while it is due, cancel before the machine
 * goes out (a deposit held is refunded in full), accept or dispute the owner's claim after the
 * return (core-api holds the window).
 */
export function renterMoves(b: Pick<Booking, 'status' | 'deposit'>, claim: boolean): RenterMoves {
  return {
    pay:
      b.status === 'awaiting_deposit' && b.deposit.checkout !== null && b.deposit.paidAt === null,
    cancel: b.status === 'requested' || b.status === 'awaiting_deposit' || b.status === 'confirmed',
    answerClaim: b.status === 'returned' && claim,
  };
}

/** A booking's tone for its badge: the renter's turn, waiting, a problem or done. */
export function bookingTone(status: BookingStatus): 'waiting' | 'safe' | 'problem' | 'done' {
  if (status === 'awaiting_deposit' || status === 'returned') return 'waiting';
  if (status === 'disputed') return 'problem';
  if (status === 'confirmed' || status === 'on_hire' || status === 'requested') return 'safe';
  return 'done';
}

/** The periods of the weeks shown when fewer than all its units are free: what is taken. */
export const busyPeriods = (segments: readonly Segment[], units: number): Segment[] =>
  segments.filter((s) => s.free < units);
