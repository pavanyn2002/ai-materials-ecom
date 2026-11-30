// Shared transport over HTTP (docs/design/shared-transport.md §4; plan TD-24). A supplier
// turns sharing on or off for itself (`org:orders:manage`) and reads its own stop on its own order
// (`org:orders:read`), organisation-scoped: another seller's order looks absent and nothing of
// another supplier shows. The buyer reads the trip of their own checkout. Ops read every trip
// (city-scoped staff theirs) and change a trip's order and windows before it is under way.
import { type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { placeAllowedOf } from '../cities';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import { actorOf, Id } from './dto';
import { FULFILMENT_CHANGES } from './fulfilment-settings';
import type { SellerOrders } from './seller-orders';
import type { SharedTransport, TripView } from './shared-transport';
import {
  OptInBody,
  OptInDto,
  SequenceBody,
  SharedTripDto,
  sharedTripOut,
  SupplierTripDto,
  supplierTripOut,
} from './shared-transport-dto';
import { TRIP_STATUSES } from './shared-transport-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const STAFF_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const STAFF_MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const OrgParams = z.object({ orgId: Id('org') });
const SellerParams = OrgParams.extend({ id: Id('mto') });
const TripParams = z.object({ id: Id('trp') });
const TripRead = z.object({ trip: SharedTripDto.nullable() });

export function registerSharedTransportRoutes(
  app: ZodApp,
  deps: {
    sharedTransport: SharedTransport;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer'>;
    settings: SettingsReader;
  },
): void {
  const { sharedTransport, sellerOrders, checkouts, settings } = deps;
  /** A person's changes an hour, counted with their fulfilment changes. */
  const rateLimit = {
    max: () => settings.at(FULFILMENT_CHANGES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `fulfilment:${principal.userId}` : request.ip;
    },
  };

  // ---- The supplier ----
  app.get(
    '/v1/orgs/:orgId/shared-transport',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerSharedTransport',
        tags,
        params: OrgParams,
        response: { 200: OptInDto },
      },
    },
    async (request) => sharedTransport.optIn(request.params.orgId),
  );

  app.put(
    '/v1/orgs/:orgId/shared-transport',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'setSellerSharedTransport',
        tags,
        params: OrgParams,
        /** S2: on or off, naming the version read. 409 `OPT_IN_CHANGED`. */
        body: OptInBody,
        response: { 200: OptInDto },
      },
    },
    async (request) =>
      sharedTransport.setOptIn(request.params.orgId, request.body, actorOf(request)),
  );

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/shared-trip',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderSharedTrip',
        tags,
        params: SellerParams,
        response: { 200: SupplierTripDto },
      },
    },
    async (request) => {
      const order = await sellerOrders.ofSeller(request.params.orgId, request.params.id);
      return supplierTripOut(await sharedTransport.ofSupplierOrder(order.id));
    },
  );

  // ---- The buyer ----
  app.get(
    '/v1/checkouts/:id/shared-trip',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutSharedTrip',
        tags,
        params: z.object({ id: Id('chk') }),
        response: { 200: TripRead },
      },
    },
    async (request) => {
      const checkout = await checkouts.ofCustomer(actorOf(request).id, request.params.id);
      const view = await sharedTransport.ofCheckout(checkout.id);
      return { trip: view ? sharedTripOut(view) : null };
    },
  );

  // ---- Ops ----
  /** Staff scoped to cities see only theirs (cities.md C7); another is absent. */
  const assertPlace = (request: FastifyRequest, view: TripView) => {
    const mine = placeAllowedOf(request);
    if (mine && !mine({ city: view.trip.city, pincode: null })) {
      throw new AppError('NOT_FOUND', 404, 'No such trip.');
    }
  };

  app.get(
    '/admin/shared-trips',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminSharedTrips',
        tags,
        querystring: z.object({ status: z.enum(TRIP_STATUSES).optional() }),
        response: { 200: z.object({ trips: z.array(SharedTripDto) }) },
      },
    },
    async (request) => {
      const mine = placeAllowedOf(request);
      const views = await sharedTransport.list({
        status: request.query.status,
        allowed: mine ? (city) => mine({ city, pincode: null }) : undefined,
      });
      return { trips: views.map(sharedTripOut) };
    },
  );

  app.get(
    '/admin/shared-trips/:id',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminSharedTrip',
        tags,
        params: TripParams,
        response: { 200: SharedTripDto },
      },
    },
    async (request) => {
      const view = await sharedTransport.get(request.params.id);
      assertPlace(request, view);
      return sharedTripOut(view);
    },
  );

  app.post(
    '/admin/shared-trips/:id/sequence',
    {
      config: { ...STAFF_MANAGE, rateLimit },
      schema: {
        operationId: 'sequenceAdminSharedTrip',
        tags,
        params: TripParams,
        /**
         * S12: every stop once, in its new order with its window, and the version read. 409
         * `TRIP_CHANGED`, `TRIP_UNDER_WAY`; 422 `SEQUENCE_INVALID`.
         */
        body: SequenceBody,
        response: { 200: SharedTripDto },
      },
    },
    async (request) => {
      assertPlace(request, await sharedTransport.get(request.params.id));
      return sharedTripOut(
        await sharedTransport.sequence(request.params.id, request.body, actorOf(request)),
      );
    },
  );
}
