// Equipment hire as Ops see it (docs/design/equipment-rental.md §3, §4, I9; TX-06 screens): every
// booking by its state, one booking's records, and a renter's dispute of the owner's damage claim,
// which Ops decide once: all of the deposit back to the renter, the claim kept for the owner, or a
// split kept for the owner between nothing and the deposit. Pure: unit-tested; core-api decides
// again and audits it.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Tone } from '../components/kit';
import { paiseFromRupees } from './money';

type Json<R> = R extends { content: { 'application/json': infer J } } ? J : never;
export type Detail = Json<CoreApiPaths['/admin/rentals/bookings/{id}']['get']['responses'][200]>;
export type Booking = Detail['booking'];
export type RentalRecord = Detail['records'][number];
export type Dispute = NonNullable<Detail['dispute']>;
export type BookingStatus = Booking['status'];
export type Outcome = NonNullable<Dispute['outcome']>;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const BOOKING_ID = new RegExp(`^rqb_${ULID}$`);
export const DISPUTE_ID = new RegExp(`^rqd_${ULID}$`);

export const BOOKING_STATUSES: readonly BookingStatus[] = [
  'requested',
  'awaiting_deposit',
  'confirmed',
  'on_hire',
  'returned',
  'disputed',
  'settled',
  'declined',
  'cancelled',
  'expired',
];

export const BOOKING_STATE: Readonly<Record<BookingStatus, { label: string; tone: Tone }>> = {
  requested: { label: 'Asked for', tone: 'info' },
  awaiting_deposit: { label: 'Waiting for the deposit', tone: 'warning' },
  confirmed: { label: 'Confirmed', tone: 'info' },
  on_hire: { label: 'On hire', tone: 'info' },
  returned: { label: 'Returned, claim open', tone: 'warning' },
  disputed: { label: 'Disputed: Ops decide', tone: 'danger' },
  settled: { label: 'Settled', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  expired: { label: 'Expired unpaid', tone: 'neutral' },
};

export const OUTCOME: Readonly<Record<Outcome, string>> = {
  renter: 'All of the deposit back to the renter',
  owner: 'The owner keeps the amount claimed',
  split: 'The owner keeps part of it',
};

/** The state the list shows, from the query: one of the booking's states or every one. */
export const statusOf = (raw: string | undefined): BookingStatus | undefined =>
  BOOKING_STATUSES.find((s) => s === raw);

/** The return's claim on the deposit, when the owner made one. */
export const claimOf = (records: readonly RentalRecord[]): RentalRecord | null =>
  records.find((r) => r.kind === 'return' && r.claimPaise !== null) ?? null;

export interface DecisionInput {
  id: string;
  bookingId: string;
  body: { outcome: Outcome; splitPaise: string | null; note: string | null };
}

/**
 * The decision form, or a problem code: the dispute and booking it is about, the outcome, and for
 * a split the rupees kept for the owner (more than nothing, less than the deposit; core-api holds
 * it to the deposit again). A note is the reason the owner and renter read.
 */
export function readDecision(form: FormData, depositPaise: string): DecisionInput | string {
  const read = (name: string) => String(form.get(name) ?? '').trim();
  const id = read('disputeId');
  const bookingId = read('bookingId');
  if (!DISPUTE_ID.test(id) || !BOOKING_ID.test(bookingId)) return 'form';
  const outcome = (['renter', 'owner', 'split'] as const).find((o) => o === read('outcome'));
  if (!outcome) return 'form';
  const note = read('note');
  if (note.length < 3 || note.length > 1000) return 'rental_note';
  let splitPaise: string | null = null;
  if (outcome === 'split') {
    splitPaise = paiseFromRupees(read('split'));
    if (
      splitPaise === null ||
      BigInt(splitPaise) <= 0n ||
      BigInt(splitPaise) >= BigInt(depositPaise)
    ) {
      return 'rental_split';
    }
  }
  return { id, bookingId, body: { outcome, splitPaise, note } };
}
