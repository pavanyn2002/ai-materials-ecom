// Equipment rental events (core-api rentals module, docs/design/equipment-rental.md §5, FG-10).
// Ids, states and paise only: never a site address, a note, a reason or a vehicle number.
import { z } from 'zod';
import { defineEvent } from './define-event';

export const RENTAL_BOOKING_STATES = [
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
] as const;

const Paise = z.string().regex(/^\d+$/);

/**
 * A rental booking moved (handoff-notifications.md H1): asked for, accepted, confirmed, out,
 * back, disputed, settled, or ended. Written in the move's transaction, once per move. The owner
 * hears of a request and a dispute; the renter of everything the owner or the platform decided.
 */
export const RentalBookingMovedV1 = defineEvent(
  'rentals.booking.moved.v1',
  z.object({
    bookingId: z.string().startsWith('rqb_'),
    equipmentId: z.string().startsWith('rqe_'),
    ownerOrgId: z.string().startsWith('org_'),
    renterId: z.string().startsWith('usr_'),
    /** Null for a new request. */
    from: z.enum(RENTAL_BOOKING_STATES).nullable(),
    to: z.enum(RENTAL_BOOKING_STATES),
    /** Who cancelled, for `cancelled`; null otherwise. */
    cancelledBy: z.enum(['renter', 'owner']).nullable(),
    /** The owner's damage claim on the deposit, for `returned`; null when none. */
    claimPaise: Paise.nullable(),
    /** For `settled`: what went back to the renter and what was kept for the owner. */
    refundedPaise: Paise,
    retainedPaise: Paise,
  }),
);
