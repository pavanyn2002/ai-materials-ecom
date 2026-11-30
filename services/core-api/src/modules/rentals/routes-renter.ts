// The renter's side of equipment rental (docs/design/equipment-rental.md §4): any signed-in person
// browses listed machines (of owners with hire switched on), reads their calendar as free units
// only, is quoted, asks for a booking and manages their own. Another person's booking looks absent
// (404, I8). Nothing is public: browsing without signing in is left (design §7).
import { idempotent } from '@platform/db-kit';
import { IdempotencyHeaders, idempotencyKeyOf, type ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import {
  actorOf,
  AvailabilityDto,
  AvailabilityQuery,
  BookingDto,
  BookingsDto,
  BookingsQuery,
  bookingOut,
  bookingRequest,
  DetailDto,
  DisputeBody,
  disputeOut,
  EquipmentDto,
  equipmentOut,
  Id,
  orgIdsOf,
  QuoteBody,
  QuoteDto,
  quoteOut,
  ReasonBody,
  recordOut,
  userIdOf,
} from './dto';
import type { WriteLimit } from './limit';
import type { Booking } from './schema';
import type { Rentals } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['rentals'];
/** The longest period of availability asked for at once. */
const AVAILABILITY_MAX_MS = 366 * 24 * 3_600_000;

const MachineParams = z.object({ id: Id('rqe') });
const BookingParams = z.object({ id: Id('rqb') });
const BrowseQuery = z.object({
  kind: z.string().max(40).optional(),
  city: z.string().max(80).optional(),
});

interface DepositShown {
  checked: boolean;
  checkout: Record<string, unknown> | null;
}

export function registerRenterRoutes(
  app: ZodApp,
  deps: { db: Db; clock: Clock; rentals: Rentals; rateLimit: WriteLimit },
): void {
  const { db, clock, rentals, rateLimit } = deps;
  const { equipment, bookings, lifecycle } = rentals;
  const write = { ...USER, rateLimit } as const;

  async function detail(booking: Booking, view: DepositShown) {
    const [records, dispute] = await Promise.all([
      lifecycle.records(booking.id),
      lifecycle.disputeOf(booking.id),
    ]);
    return {
      booking: bookingOut(booking, view),
      records: records.map(recordOut),
      dispute: dispute ? disputeOut(dispute) : null,
    };
  }

  app.get(
    '/v1/rentals/equipment',
    {
      config: USER,
      schema: {
        operationId: 'browseRentalEquipment',
        tags,
        querystring: BrowseQuery,
        response: { 200: z.object({ equipment: z.array(EquipmentDto) }) },
      },
    },
    async (request) => ({ equipment: (await equipment.browse(request.query)).map(equipmentOut) }),
  );

  app.get(
    '/v1/rentals/equipment/:id',
    {
      config: USER,
      schema: {
        operationId: 'getRentalEquipment',
        tags,
        params: MachineParams,
        response: { 200: EquipmentDto },
      },
    },
    async (request) => equipmentOut(await equipment.listed(request.params.id)),
  );

  app.get(
    '/v1/rentals/equipment/:id/availability',
    {
      config: USER,
      schema: {
        operationId: 'getRentalAvailability',
        tags,
        params: MachineParams,
        querystring: AvailabilityQuery,
        response: { 200: AvailabilityDto },
      },
    },
    async (request) => {
      const from = new Date(request.query.from);
      const to = new Date(request.query.to);
      if (!(to > from) || to.getTime() - from.getTime() > AVAILABILITY_MAX_MS) {
        throw new AppError('RENTAL_PERIOD_INVALID', 422, 'Ask for a period of up to a year.');
      }
      const segments = await equipment.availability(request.params.id, from, to);
      return {
        segments: segments.map((s) => ({
          from: s.from.toISOString(),
          to: s.to.toISOString(),
          free: s.free,
        })),
      };
    },
  );

  app.post(
    '/v1/rentals/equipment/:id/quote',
    {
      config: USER,
      schema: {
        operationId: 'quoteRental',
        tags,
        params: MachineParams,
        /** I3: 422 `RENTAL_UNIT_NOT_OFFERED`, `RENTAL_NOTICE_TOO_SHORT`, `RENTAL_TOO_LONG`, … */
        body: QuoteBody,
        response: { 200: QuoteDto },
      },
    },
    async (request) =>
      quoteOut(await bookings.quote(request.params.id, bookingRequest(request.body))),
  );

  app.post(
    '/v1/rentals/equipment/:id/bookings',
    {
      config: write,
      schema: {
        operationId: 'requestRentalBooking',
        tags,
        headers: IdempotencyHeaders,
        params: MachineParams,
        /**
         * 403 `RENTAL_OWN_EQUIPMENT`; 409 `RENTAL_UNITS_TAKEN`; 422 `RENTAL_HANDOVER_UNAVAILABLE`,
         * `RENTAL_SITE_REQUIRED`, `IDEMPOTENCY_KEY_REQUIRED` and the quote's.
         */
        body: QuoteBody,
        response: { 201: BookingDto },
      },
    },
    async (request, reply) => {
      const key = idempotencyKeyOf(request);
      if (!key) {
        throw new AppError(
          'IDEMPOTENCY_KEY_REQUIRED',
          422,
          'Send an Idempotency-Key header: a retry must not book twice.',
        );
      }
      const userId = userIdOf(request);
      const actor = actorOf(request);
      const orgs = orgIdsOf(request);
      const first = await idempotent(
        db,
        {
          scope: `requestRentalBooking:${userId}:${request.params.id}`,
          key,
          request: request.body,
          clock,
        },
        async (tx) => ({
          status: 201,
          body: bookingOut(
            await bookings.requestIn(
              tx,
              request.params.id,
              userId,
              orgs,
              bookingRequest(request.body),
              actor,
            ),
          ),
        }),
      );
      // With auto-confirm on for the owner, the confirmation follows; a replay finds it done.
      const followed = await bookings.autoConfirm(first.body.id);
      return reply.code(201).send(bookingOut(followed));
    },
  );

  app.get(
    '/v1/rentals/bookings',
    {
      config: USER,
      schema: {
        operationId: 'myRentalBookings',
        tags,
        querystring: BookingsQuery,
        response: { 200: BookingsDto },
      },
    },
    async (request) => ({
      bookings: (
        await bookings.ofRenter(
          userIdOf(request),
          request.query.status ? [request.query.status] : undefined,
        )
      ).map((b) => bookingOut(b)),
    }),
  );

  app.get(
    '/v1/rentals/bookings/:id',
    {
      config: USER,
      schema: {
        operationId: 'myRentalBooking',
        tags,
        params: BookingParams,
        /** A read reconciles the deposit with Payments and says how to pay while it is due. */
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const { booking, view } = await bookings.readForRenter(userIdOf(request), request.params.id);
      return detail(booking, view);
    },
  );

  app.post(
    '/v1/rentals/bookings/:id/cancel',
    {
      config: write,
      schema: {
        operationId: 'cancelMyRentalBooking',
        tags,
        params: BookingParams,
        /** Before the machine goes out; a deposit held is refunded in full. */
        body: ReasonBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await bookings.cancel(
          { by: 'renter', userId: userIdOf(request) },
          request.params.id,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/rentals/bookings/:id/accept-claim',
    {
      config: write,
      schema: {
        operationId: 'acceptRentalClaim',
        tags,
        params: BookingParams,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await lifecycle.acceptClaim(userIdOf(request), request.params.id, actorOf(request)),
      ),
  );

  app.post(
    '/v1/rentals/bookings/:id/dispute',
    {
      config: write,
      schema: {
        operationId: 'disputeRentalClaim',
        tags,
        params: BookingParams,
        /** I9: within the window; 409 `RENTAL_WINDOW_CLOSED`. Ops decide. */
        body: DisputeBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await lifecycle.dispute(
          userIdOf(request),
          request.params.id,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );
}
