// The owner's side of equipment rental (docs/design/equipment-rental.md §4): machines, blocks and
// the bookings made of them, through `org:rentals:manage`, organisation-scoped (another owner's
// machine or booking looks absent, 404). Nothing here is public.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import type { WriteLimit } from './limit';
import type { Booking } from './schema';
import {
  actorOf,
  BlockBody,
  BlockDto,
  blockInput,
  blockOut,
  BookingDto,
  BookingsDto,
  BookingsQuery,
  bookingOut,
  DetailDto,
  disputeOut,
  EquipmentBody,
  EquipmentDto,
  EquipmentEditBody,
  equipmentInput,
  equipmentOut,
  HandoverBody,
  Id,
  ReasonBody,
  recordInput,
  recordOut,
  ReturnBody,
  returnInput,
  StatusBody,
} from './dto';
import type { Rentals } from './service';

const OWNER = {
  auth: { permission: 'org:rentals:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['rentals'];

const OrgParams = z.object({ orgId: Id('org') });
const MachineParams = OrgParams.extend({ id: Id('rqe') });
const BlockParams = MachineParams.extend({ blockId: Id('rqk') });
const BookingParams = OrgParams.extend({ id: Id('rqb') });

export function registerOwnerRoutes(app: ZodApp, rentals: Rentals, rateLimit: WriteLimit): void {
  const { equipment, bookings, lifecycle } = rentals;
  const write = { ...OWNER, rateLimit } as const;

  async function detail(booking: Booking, checked = true) {
    const [records, dispute] = await Promise.all([
      lifecycle.records(booking.id),
      lifecycle.disputeOf(booking.id),
    ]);
    return {
      booking: bookingOut(booking, { checked, checkout: null }),
      records: records.map(recordOut),
      dispute: dispute ? disputeOut(dispute) : null,
    };
  }

  app.get(
    '/v1/orgs/:orgId/rentals/equipment',
    {
      config: OWNER,
      schema: {
        operationId: 'ownerRentalEquipment',
        tags,
        params: OrgParams,
        response: { 200: z.object({ equipment: z.array(EquipmentDto) }) },
      },
    },
    async (request) => ({
      equipment: (await equipment.ofOwner(request.params.orgId)).map(equipmentOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/equipment',
    {
      config: write,
      schema: {
        operationId: 'createRentalEquipment',
        tags,
        params: OrgParams,
        /** 409 `RENTALS_OFF`; 422 `RENTAL_KIND_UNKNOWN`. */
        body: EquipmentBody,
        response: { 201: EquipmentDto },
      },
    },
    async (request, reply) => {
      const row = await equipment.create(
        request.params.orgId,
        equipmentInput(request.body),
        actorOf(request),
      );
      return reply.code(201).send(equipmentOut(row));
    },
  );

  app.put(
    '/v1/orgs/:orgId/rentals/equipment/:id',
    {
      config: write,
      schema: {
        operationId: 'editRentalEquipment',
        tags,
        params: MachineParams,
        /** 409 `RENTAL_CHANGED`, `RENTAL_RETIRED`, `RENTAL_UNITS_IN_USE`; 422 `RENTAL_NOT_LISTABLE`. */
        body: EquipmentEditBody,
        response: { 200: EquipmentDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      const { version, ...fields } = request.body;
      return equipmentOut(
        await equipment.edit(orgId, id, version, equipmentInput(fields), actorOf(request)),
      );
    },
  );

  app.post(
    '/v1/orgs/:orgId/rentals/equipment/:id/status',
    {
      config: write,
      schema: {
        operationId: 'setRentalEquipmentStatus',
        tags,
        params: MachineParams,
        /** 409 `RENTALS_OFF`, `RENTAL_IN_USE`, `RENTAL_RETIRED`; 422 `RENTAL_NOT_LISTABLE`. */
        body: StatusBody,
        response: { 200: EquipmentDto },
      },
    },
    async (request) =>
      equipmentOut(
        await equipment.setStatus(
          request.params.orgId,
          request.params.id,
          request.body.status,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/rentals/equipment/:id/blocks',
    {
      config: OWNER,
      schema: {
        operationId: 'listRentalBlocks',
        tags,
        params: MachineParams,
        response: { 200: z.object({ blocks: z.array(BlockDto) }) },
      },
    },
    async (request) => ({
      blocks: (await equipment.blocksOf(request.params.orgId, request.params.id)).map(blockOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/equipment/:id/blocks',
    {
      config: write,
      schema: {
        operationId: 'addRentalBlock',
        tags,
        params: MachineParams,
        /** 409 `RENTAL_UNITS_TAKEN`; 422 `RENTAL_PERIOD_INVALID`, `RENTAL_UNITS_INVALID`. */
        body: BlockBody,
        response: { 201: BlockDto },
      },
    },
    async (request, reply) => {
      const block = await equipment.addBlock(
        request.params.orgId,
        request.params.id,
        blockInput(request.body),
        actorOf(request),
      );
      return reply.code(201).send(blockOut(block));
    },
  );

  app.delete(
    '/v1/orgs/:orgId/rentals/equipment/:id/blocks/:blockId',
    {
      config: write,
      schema: {
        operationId: 'removeRentalBlock',
        tags,
        params: BlockParams,
        response: { 200: z.object({ removed: z.literal(true) }) },
      },
    },
    async (request) => {
      const { orgId, id, blockId } = request.params;
      await equipment.removeBlock(orgId, id, blockId, actorOf(request));
      return { removed: true as const };
    },
  );

  app.get(
    '/v1/orgs/:orgId/rentals/bookings',
    {
      config: OWNER,
      schema: {
        operationId: 'ownerRentalBookings',
        tags,
        params: OrgParams,
        querystring: BookingsQuery,
        response: { 200: BookingsDto },
      },
    },
    async (request) => ({
      bookings: (
        await bookings.ofOwner(
          request.params.orgId,
          request.query.status ? [request.query.status] : undefined,
        )
      ).map((b) => bookingOut(b)),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/rentals/bookings/:id',
    {
      config: OWNER,
      schema: {
        operationId: 'ownerRentalBooking',
        tags,
        params: BookingParams,
        /** A read reconciles the deposit with Payments first. */
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const { booking, view } = await bookings.readForOwner(
        request.params.orgId,
        request.params.id,
      );
      return detail(booking, view.checked);
    },
  );

  app.post(
    '/v1/orgs/:orgId/rentals/bookings/:id/confirm',
    {
      config: write,
      schema: {
        operationId: 'confirmRentalBooking',
        tags,
        params: BookingParams,
        /** I2: 409 `RENTAL_UNITS_TAKEN`, `RENTALS_OFF`, `INVALID_TRANSITION`; 503 Payments down. */
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(await bookings.confirm(request.params.orgId, request.params.id, actorOf(request))),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/bookings/:id/decline',
    {
      config: write,
      schema: {
        operationId: 'declineRentalBooking',
        tags,
        params: BookingParams,
        body: ReasonBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await bookings.decline(
          request.params.orgId,
          request.params.id,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/bookings/:id/cancel',
    {
      config: write,
      schema: {
        operationId: 'cancelRentalBookingAsOwner',
        tags,
        params: BookingParams,
        /** A deposit held is refunded in full. 409 `RENTAL_DEPOSIT_PAID`, `INVALID_TRANSITION`. */
        body: ReasonBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await bookings.cancel(
          { by: 'owner', orgId: request.params.orgId },
          request.params.id,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/bookings/:id/handover',
    {
      config: write,
      schema: {
        operationId: 'recordRentalHandover',
        tags,
        params: BookingParams,
        /** I7: 422 `RENTAL_PROOF_REQUIRED`, `RENTAL_PROOF_INVALID`, `RENTAL_PROOF_REUSED`. */
        body: HandoverBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await rentals.lifecycle.handover(
          request.params.orgId,
          request.params.id,
          recordInput(request.body),
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/bookings/:id/return',
    {
      config: write,
      schema: {
        operationId: 'recordRentalReturn',
        tags,
        params: BookingParams,
        /** I9: a claim of at most the deposit; with none the deposit is settled at once. */
        body: ReturnBody,
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await rentals.lifecycle.returned(
          request.params.orgId,
          request.params.id,
          returnInput(request.body),
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/rentals/bookings/:id/settle',
    {
      config: write,
      schema: {
        operationId: 'settleRentalBooking',
        tags,
        params: BookingParams,
        /** After the renter's window: 409 `RENTAL_WINDOW_OPEN`, `INVALID_TRANSITION`. */
        response: { 200: BookingDto },
      },
    },
    async (request) =>
      bookingOut(
        await rentals.lifecycle.settleAfterWindow(
          request.params.orgId,
          request.params.id,
          actorOf(request),
        ),
      ),
  );
}
