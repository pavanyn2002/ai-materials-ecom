// Scheduling routes (docs/design/scheduling.md §4): customers book and change their own
// consultations, vendors keep their calendar, and Ops manages every calendar and booking.
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  BookingDto,
  BookingId,
  bookingOut,
  ContextRef,
  HoursDto,
  OrgParams,
  Reason,
  ResourceDto,
  ResourceId,
  resourceOut,
  SlotQuery,
  SlotsDto,
  slotsOut,
  StaffBookingDto,
  staffBookingOut,
  TimeOffBody,
  TimeOffId,
  TimeOffListDto,
  timeOffOut,
  Type,
  When,
} from './dto';
import { BOOKING_TYPES } from './rules';
import type { ChangedBy } from './schema';
import type { SchedulingService } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/**
 * Anti-automation (R1-52): consultations a person may book in an hour, far beyond real use (three
 * upcoming at most anyway). Per person, not per address: mobile networks share addresses.
 */
const CONSULT_LIMIT = {
  max: 60,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) =>
    request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
};
const OWNER_READ = {
  auth: { permission: 'org:scheduling:read', kinds: ['user'], orgScoped: true },
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:scheduling:manage', kinds: ['user'], orgScoped: true },
} as const;
const OPS_READ = { auth: { permission: 'scheduling:read', kinds: ['staff'] } } as const;
const OPS_MANAGE = { auth: { permission: 'scheduling:manage', kinds: ['staff'] } } as const;
const tags = ['scheduling'];

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

const BookingParams = z.object({ id: BookingId });
const Reschedule = z.object({ startsAt: When });
const Cancel = z.object({ reason: Reason });

function registerCustomerRoutes(app: ZodApp, scheduling: SchedulingService) {
  const { bookings } = scheduling;

  app.get(
    '/v1/scheduling/slots',
    {
      config: USER,
      schema: {
        operationId: 'consultationSlots',
        tags,
        querystring: SlotQuery.extend({ type: z.literal('consult') }),
        response: { 200: SlotsDto },
      },
    },
    async (request) =>
      slotsOut(await bookings.poolSlots('consult', request.query.from, request.query.days)),
  );

  app.post(
    '/v1/scheduling/bookings',
    {
      config: { ...USER, rateLimit: CONSULT_LIMIT },
      schema: {
        operationId: 'bookConsultation',
        tags,
        headers: IdempotencyHeaders,
        body: z.object({
          type: z.literal('consult'),
          startsAt: When,
          contextRef: ContextRef.optional(),
        }),
        response: { 201: BookingDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const startsAt = new Date(request.body.startsAt);
      // The video link first, then the booking and its idempotency record in one transaction.
      const result = await bookings.withMeeting(
        { type: 'consult', startsAt },
        (meeting) =>
          scheduling.idempotent(
            `bookConsultation:${actor.id}`,
            idempotencyKeyOf(request),
            request.body,
            async (tx) => {
              const booking = await scheduling
                .within(tx)
                .bookConsult(actor.id, startsAt, request.body.contextRef, actor, meeting);
              return { status: 201, body: bookingOut(booking) };
            },
          ),
        (result) => !result.replayed,
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/v1/scheduling/bookings',
    {
      config: USER,
      schema: {
        operationId: 'myBookings',
        tags,
        response: { 200: z.object({ bookings: z.array(BookingDto) }) },
      },
    },
    async (request) => ({
      bookings: (await bookings.upcomingFor(actorOf(request).id)).map(bookingOut),
    }),
  );

  // One of the customer's own bookings in any state, as a booking's messages link to it (S5).
  app.get(
    '/v1/scheduling/bookings/:id',
    {
      config: USER,
      schema: {
        operationId: 'myBooking',
        tags,
        params: BookingParams,
        response: { 200: BookingDto },
      },
    },
    async (request) => bookingOut(await scheduling.mine(actorOf(request).id, request.params.id)),
  );

  // Where the customer may move their booking to (S4, S5): what `reschedule` below would take.
  app.get(
    '/v1/scheduling/bookings/:id/slots',
    {
      config: USER,
      schema: {
        operationId: 'myBookingSlots',
        tags,
        params: BookingParams,
        querystring: SlotQuery,
        response: { 200: SlotsDto },
      },
    },
    async (request) => {
      const booking = await scheduling.own(actorOf(request).id, request.params.id);
      if (booking.status !== 'confirmed') return { slots: [] };
      return slotsOut(await bookings.moveSlots(booking, request.query.from, request.query.days));
    },
  );

  app.post(
    '/v1/scheduling/bookings/:id/reschedule',
    {
      config: USER,
      schema: {
        operationId: 'rescheduleMyBooking',
        tags,
        params: BookingParams,
        body: Reschedule,
        response: { 200: BookingDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await scheduling.own(actor.id, request.params.id);
      const moved = await bookings.reschedule(
        request.params.id,
        new Date(request.body.startsAt),
        'customer',
        actor,
      );
      return bookingOut(moved);
    },
  );

  app.post(
    '/v1/scheduling/bookings/:id/cancel',
    {
      config: USER,
      schema: {
        operationId: 'cancelMyBooking',
        tags,
        params: BookingParams,
        body: Cancel,
        response: { 200: BookingDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await scheduling.own(actor.id, request.params.id);
      return bookingOut(
        await bookings.cancel(request.params.id, request.body.reason, 'customer', actor),
      );
    },
  );
}

function registerVendorRoutes(app: ZodApp, scheduling: SchedulingService) {
  const { calendars, bookings } = scheduling;
  const calendarOf = async (orgId: string) => calendars.byRef('vendor', orgId);
  const required = async (orgId: string) => {
    const calendar = await calendarOf(orgId);
    if (!calendar) throw new AppError('NOT_FOUND', 404, 'Set your working hours first.');
    return calendar;
  };

  app.get(
    '/v1/orgs/:orgId/scheduling/hours',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'getVendorHours',
        tags,
        params: OrgParams,
        response: { 200: HoursDto },
      },
    },
    async (request) => {
      const calendar = await calendarOf(request.params.orgId);
      const hours = calendar ? await calendars.hoursOf(calendar.id) : [];
      return {
        hours: hours.map(({ weekday, startMinute, endMinute }) => ({
          weekday,
          startMinute,
          endMinute,
        })),
      };
    },
  );

  app.put(
    '/v1/orgs/:orgId/scheduling/hours',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'setVendorHours',
        tags,
        params: OrgParams,
        body: HoursDto,
        response: { 200: HoursDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const calendar = await calendars.ensureVendor(request.params.orgId, 'Vendor calendar', actor);
      return { hours: await calendars.setHours(calendar.id, request.body.hours, actor) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/scheduling/time-off',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'addVendorTimeOff',
        tags,
        params: OrgParams,
        body: TimeOffBody,
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const calendar = await required(request.params.orgId);
      const { startsAt, endsAt, reason } = request.body;
      const row = await calendars.addTimeOff(
        calendar.id,
        { startsAt: new Date(startsAt), endsAt: new Date(endsAt), reason },
        actorOf(request),
      );
      return reply.code(201).send({ id: row.id });
    },
  );

  app.get(
    '/v1/orgs/:orgId/scheduling/time-off',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'vendorTimeOff',
        tags,
        params: OrgParams,
        response: { 200: TimeOffListDto },
      },
    },
    async (request) => {
      // FS-06: the business's time off not yet over, to remove what no longer stands.
      const calendar = await calendarOf(request.params.orgId);
      return {
        timeOff: calendar ? (await calendars.upcomingTimeOff(calendar.id)).map(timeOffOut) : [],
      };
    },
  );

  app.delete(
    '/v1/orgs/:orgId/scheduling/time-off/:timeOffId',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'removeVendorTimeOff',
        tags,
        params: OrgParams.extend({ timeOffId: TimeOffId }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const calendar = await required(request.params.orgId);
      await calendars.removeTimeOff(calendar.id, request.params.timeOffId, actorOf(request));
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/orgs/:orgId/scheduling/bookings',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'vendorBookings',
        tags,
        params: OrgParams,
        response: { 200: z.object({ bookings: z.array(BookingDto) }) },
      },
    },
    async (request) => {
      const calendar = await calendarOf(request.params.orgId);
      if (!calendar) return { bookings: [] };
      return { bookings: (await bookings.upcomingOnCalendar(calendar.id)).map(bookingOut) };
    },
  );

  for (const action of ['cancel', 'complete'] as const) {
    app.post(
      `/v1/orgs/:orgId/scheduling/bookings/:id/${action}`,
      {
        config: OWNER_MANAGE,
        schema: {
          operationId: action === 'cancel' ? 'vendorCancelBooking' : 'vendorCompleteBooking',
          tags,
          params: OrgParams.extend({ id: BookingId }),
          ...(action === 'cancel' ? { body: Cancel } : {}),
          response: { 200: BookingDto },
        },
      },
      async (request) => {
        const actor = actorOf(request);
        const { orgId, id } = request.params as { orgId: string; id: string };
        await scheduling.onVendorCalendar(orgId, id);
        const booking =
          action === 'cancel'
            ? await bookings.cancel(
                id,
                (request.body as { reason: string }).reason,
                'vendor',
                actor,
              )
            : await bookings.close(id, 'completed', 'vendor', actor);
        return bookingOut(booking);
      },
    );
  }
}

function registerOpsRoutes(app: ZodApp, scheduling: SchedulingService) {
  const { calendars, bookings } = scheduling;
  const ResourceBody = z.object({
    name: z.string().trim().min(2).max(120),
    skills: z.array(Type).min(1).max(BOOKING_TYPES.length),
    status: z.enum(['active', 'inactive']).default('active'),
  });
  const ResourceParams = z.object({ id: ResourceId });

  app.get(
    '/admin/scheduling/resources',
    {
      config: OPS_READ,
      schema: {
        operationId: 'listCalendars',
        tags,
        querystring: z.object({ kind: z.enum(['staff', 'vendor']).optional() }),
        response: { 200: z.object({ resources: z.array(ResourceDto) }) },
      },
    },
    async (request) => ({ resources: (await calendars.list(request.query)).map(resourceOut) }),
  );

  app.post(
    '/admin/scheduling/resources',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'createCalendar',
        tags,
        body: ResourceBody.extend({
          kind: z.enum(['staff', 'vendor']),
          ref: z.string().regex(/^(usr|org)_[0-9A-HJKMNP-TV-Z]{26}$/),
        }),
        response: { 201: ResourceDto },
      },
    },
    async (request, reply) => {
      const { kind, ref, ...input } = request.body;
      if ((kind === 'staff') !== ref.startsWith('usr_')) {
        throw new AppError(
          'CALENDAR_INVALID',
          422,
          'Staff calendars name a user; vendor ones an organisation.',
        );
      }
      const row = await calendars.create(kind, ref, input, actorOf(request));
      return reply.code(201).send(resourceOut(row));
    },
  );

  app.put(
    '/admin/scheduling/resources/:id',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'updateCalendar',
        tags,
        params: ResourceParams,
        body: ResourceBody,
        response: { 200: ResourceDto },
      },
    },
    async (request) =>
      resourceOut(await calendars.update(request.params.id, request.body, actorOf(request))),
  );

  app.put(
    '/admin/scheduling/resources/:id/hours',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'setCalendarHours',
        tags,
        params: ResourceParams,
        body: HoursDto,
        response: { 200: HoursDto },
      },
    },
    async (request) => ({
      hours: await calendars.setHours(request.params.id, request.body.hours, actorOf(request)),
    }),
  );

  app.get(
    '/admin/scheduling/resources/:id/hours',
    {
      config: OPS_READ,
      schema: {
        operationId: 'getCalendarHours',
        tags,
        params: ResourceParams,
        response: { 200: HoursDto },
      },
    },
    async (request) => {
      // FS-06: the week as set, for Ops' hours form (404 for no such calendar).
      await calendars.byId(request.params.id);
      const hours = await calendars.hoursOf(request.params.id);
      return {
        hours: hours.map(({ weekday, startMinute, endMinute }) => ({
          weekday,
          startMinute,
          endMinute,
        })),
      };
    },
  );

  app.get(
    '/admin/scheduling/resources/:id/time-off',
    {
      config: OPS_READ,
      schema: {
        operationId: 'calendarTimeOff',
        tags,
        params: ResourceParams,
        response: { 200: TimeOffListDto },
      },
    },
    async (request) => {
      await calendars.byId(request.params.id);
      return { timeOff: (await calendars.upcomingTimeOff(request.params.id)).map(timeOffOut) };
    },
  );

  app.delete(
    '/admin/scheduling/resources/:id/time-off/:timeOffId',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'removeCalendarTimeOff',
        tags,
        params: ResourceParams.extend({ timeOffId: TimeOffId }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await calendars.removeTimeOff(request.params.id, request.params.timeOffId, actorOf(request));
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/admin/scheduling/resources/:id/time-off',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'addCalendarTimeOff',
        tags,
        params: ResourceParams,
        body: TimeOffBody,
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const { startsAt, endsAt, reason } = request.body;
      const row = await calendars.addTimeOff(
        request.params.id,
        { startsAt: new Date(startsAt), endsAt: new Date(endsAt), reason },
        actorOf(request),
      );
      return reply.code(201).send({ id: row.id });
    },
  );

  app.get(
    '/admin/scheduling/resources/:id/slots',
    {
      config: OPS_READ,
      schema: {
        operationId: 'calendarSlots',
        tags,
        params: ResourceParams,
        querystring: SlotQuery.extend({
          type: Type,
          minutes: z.coerce.number().int().min(30).max(480).optional(),
        }),
        response: { 200: SlotsDto },
      },
    },
    async (request) => {
      const { type, from, days, minutes } = request.query;
      const resource = await calendars.byId(request.params.id);
      return slotsOut(await bookings.freeSlots(resource, type, from, days, minutes));
    },
  );

  app.get(
    '/admin/scheduling/bookings',
    {
      config: OPS_READ,
      schema: {
        operationId: 'listCalendarBookings',
        tags,
        querystring: z.object({ resourceId: ResourceId, from: When, until: When }),
        response: { 200: z.object({ bookings: z.array(StaffBookingDto) }) },
      },
    },
    async (request) => {
      const { resourceId, from, until } = request.query;
      const rows = await bookings.onCalendar(resourceId, new Date(from), new Date(until));
      return { bookings: rows.map(staffBookingOut) };
    },
  );

  app.post(
    '/admin/scheduling/bookings',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'bookForSomeone',
        tags,
        headers: IdempotencyHeaders,
        body: z.object({
          type: Type,
          startsAt: When,
          minutes: z.number().int().min(30).max(480).optional(),
          resourceId: ResourceId.optional(),
          subject: z.object({
            kind: z.enum(['user', 'org']),
            ref: z.string().regex(/^(usr|org)_[0-9A-HJKMNP-TV-Z]{26}$/),
          }),
          contextRef: ContextRef.optional(),
          locationRef: z
            .string()
            .regex(/^adr_[0-9A-HJKMNP-TV-Z]{26}$/)
            .optional(),
        }),
        response: { 201: StaffBookingDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const input = { ...request.body, startsAt: new Date(request.body.startsAt) };
      const result = await bookings.withMeeting(
        input,
        (meeting) =>
          scheduling.idempotent(
            `bookForSomeone:${actor.id}`,
            idempotencyKeyOf(request),
            request.body,
            async (tx) => {
              const booking = await scheduling
                .within(tx)
                .bookings.book({ ...input, meeting }, actor);
              return { status: 201, body: staffBookingOut(booking) };
            },
          ),
        (result) => !result.replayed,
      );
      return reply.code(201).send(result.body);
    },
  );

  const ops = (
    name: string,
    operationId: string,
    body: z.ZodObject | undefined,
    run: (
      id: string,
      body: Record<string, string>,
      by: ChangedBy,
      request: FastifyRequest,
    ) => Promise<unknown>,
  ) =>
    app.post(
      `/admin/scheduling/bookings/:id/${name}`,
      {
        config: OPS_MANAGE,
        schema: {
          operationId,
          tags,
          params: BookingParams,
          ...(body ? { body } : {}),
          response: { 200: StaffBookingDto },
        },
      },
      async (request) => {
        const { id } = request.params as { id: string };
        await scheduling.direct(id);
        const booking = await run(
          id,
          (request.body ?? {}) as Record<string, string>,
          'staff',
          request,
        );
        return staffBookingOut(booking as Parameters<typeof staffBookingOut>[0]);
      },
    );

  ops('reschedule', 'staffRescheduleBooking', Reschedule, (id, body, by, request) =>
    bookings.reschedule(id, new Date(body['startsAt'] ?? ''), by, actorOf(request)),
  );
  ops('cancel', 'staffCancelBooking', Cancel, (id, body, by, request) =>
    bookings.cancel(id, body['reason'] ?? '', by, actorOf(request)),
  );
  ops('complete', 'staffCompleteBooking', undefined, (id, _body, by, request) =>
    bookings.close(id, 'completed', by, actorOf(request)),
  );
  ops('no-show', 'staffNoShowBooking', undefined, (id, _body, by, request) =>
    bookings.close(id, 'no_show', by, actorOf(request)),
  );
}

export function registerSchedulingRoutes(app: ZodApp, scheduling: SchedulingService): void {
  registerCustomerRoutes(app, scheduling);
  registerVendorRoutes(app, scheduling);
  registerOpsRoutes(app, scheduling);
}
