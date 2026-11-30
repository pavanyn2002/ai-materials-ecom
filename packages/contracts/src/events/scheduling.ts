// Scheduling events (core-api scheduling module, docs/design/scheduling.md §5). Ids, the type and
// times only (S6); Comms routes them to the subject and the vendor (ADR-0013).
import { z } from 'zod';
import { defineEvent } from './define-event';

const Booking = {
  bookingId: z.string().startsWith('bkg_'),
  /** `viewing`: an enquiry's visit to a partner's offering (adaptability.md §5.2). */
  type: z.enum(['consult', 'site_visit', 'quick_job', 'viewing']),
  /** Who it is for: a user or an organisation. */
  subjectRef: z.string().regex(/^(usr|org)_/),
  /** The vendor organisation booked, when a vendor is. */
  vendorRef: z.string().startsWith('org_').nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** Consultations only: the video link. */
  joinUrl: z.url().nullable(),
};

export const BookingConfirmedV1 = defineEvent('scheduling.booking.confirmed.v1', z.object(Booking));

export const BookingRescheduledV1 = defineEvent(
  'scheduling.booking.rescheduled.v1',
  z.object({ ...Booking, previousBookingId: z.string().startsWith('bkg_') }),
);

export const BookingCancelledV1 = defineEvent(
  'scheduling.booking.cancelled.v1',
  z.object({ ...Booking, cancelledBy: z.enum(['customer', 'vendor', 'staff', 'system']) }),
);

/** Sent 24 hours and 1 hour before the start, once each (slice B). */
export const BookingReminderV1 = defineEvent(
  'scheduling.booking.reminder.v1',
  z.object({ ...Booking, lead: z.enum(['24h', '1h']) }),
);
