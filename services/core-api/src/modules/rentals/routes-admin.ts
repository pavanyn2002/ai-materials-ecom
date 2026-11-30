// Ops' side of equipment rental (docs/design/equipment-rental.md §4): every booking and open
// dispute are read with `commerce:read`; a dispute is decided with `commerce:claims:resolve`,
// between nothing and the deposit kept for the owner (I9).
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  actorOf,
  BookingDto,
  BookingsDto,
  BookingsQuery,
  bookingOut,
  DecideBody,
  decision,
  DetailDto,
  DisputeDto,
  disputeOut,
  Id,
  recordOut,
} from './dto';
import type { WriteLimit } from './limit';
import type { Rentals } from './service';

const STAFF_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const STAFF_DECIDE = {
  auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] },
} as const;
const tags = ['rentals'];

const BookingParams = z.object({ id: Id('rqb') });
const DisputeParams = z.object({ id: Id('rqd') });

export function registerAdminRoutes(app: ZodApp, rentals: Rentals, rateLimit: WriteLimit): void {
  const { bookings, lifecycle } = rentals;

  app.get(
    '/admin/rentals/bookings',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminRentalBookings',
        tags,
        querystring: BookingsQuery,
        response: { 200: BookingsDto },
      },
    },
    async (request) => ({
      bookings: (await bookings.all(request.query.status ? [request.query.status] : undefined)).map(
        (b) => bookingOut(b),
      ),
    }),
  );

  app.get(
    '/admin/rentals/bookings/:id',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminRentalBooking',
        tags,
        params: BookingParams,
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const booking = await bookings.get(request.params.id);
      const [records, dispute] = await Promise.all([
        lifecycle.records(booking.id),
        lifecycle.disputeOf(booking.id),
      ]);
      return {
        booking: bookingOut(booking),
        records: records.map(recordOut),
        dispute: dispute ? disputeOut(dispute) : null,
      };
    },
  );

  app.get(
    '/admin/rentals/disputes',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminRentalDisputes',
        tags,
        response: { 200: z.object({ disputes: z.array(DisputeDto) }) },
      },
    },
    async () => ({ disputes: (await lifecycle.openDisputes()).map(disputeOut) }),
  );

  app.post(
    '/admin/rentals/disputes/:id/decide',
    {
      config: { ...STAFF_DECIDE, rateLimit },
      schema: {
        operationId: 'adminDecideRentalDispute',
        tags,
        params: DisputeParams,
        /** 404 not open; 422 `RENTAL_AMOUNT_INVALID`. The amount kept stays held for Finance. */
        body: DecideBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await lifecycle.decide(request.params.id, decision(request.body), actorOf(request)),
      ),
  );
}
