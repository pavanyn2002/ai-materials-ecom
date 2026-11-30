// Vehicle checks, store pickup bookings and proof of handover over HTTP (docs/design/handover.md
// §4; plan TD-19). The supplier checks a load against a vehicle before it leaves, reads an
// order's booking and handovers, and reports a pickup that did not happen, through Seller Hub's
// order permissions, organisation-scoped (another seller's order looks absent). The buyer books
// the slot of an order of their own checkout, names who collects, reads its handovers and
// disputes one. Ops read an order's handovers.
import { type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { placeAllowedOf } from '../cities';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import { actorOf, Id } from './dto';
import {
  BookingBody,
  BookingDto,
  bookingOut,
  DisputeBody,
  HandoversDto,
  handoverOut,
  PickupFailedBody,
  VehicleCheckBody,
  VehicleCheckDto,
  vehicleCheckOut,
} from './handover-dto';
import type { Handovers } from './handovers';
import type { Orders } from './orders';
import type { MaterialsOrder } from './schema';
import type { PickupBooking } from './schema-handovers';
import type { SellerOrders } from './seller-orders';
import type { Vehicles } from './vehicles';
import { HANDOVER_WRITES } from './vehicle-settings';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
/** The counter's staff, as for the buyer's code (pickup-otp.md Q2). */
const SELLER_PICKUP = { auth: { permission: 'org:pickups:confirm', orgScoped: true } } as const;
const STAFF_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const tags = ['marketplace'];

const SellerParams = z.object({ orgId: Id('org'), id: Id('mto') });
const BuyerParams = z.object({ id: Id('chk'), orderId: Id('mto') });
const BuyerHandoverParams = BuyerParams.extend({ handoverId: Id('hov') });
const BookingRead = z.object({ booking: BookingDto.nullable() });

export function registerHandoverRoutes(
  app: ZodApp,
  deps: {
    vehicles: Pick<Vehicles, 'preview'>;
    handovers: Handovers;
    orders: Pick<Orders, 'ofKind'>;
    sellerOrders: Pick<SellerOrders, 'ofSeller'>;
    checkouts: Pick<Checkouts, 'ofCustomer' | 'ordersOf'>;
    settings: SettingsReader;
  },
): void {
  const { vehicles, handovers, orders, sellerOrders, checkouts, settings } = deps;
  /**
   * A person's pickup and handover changes an hour, in force at the request; their vehicle
   * checks (reads) are counted in a bucket of their own, so checking never uses up a change.
   */
  const limitOf = (bucket: string) => ({
    max: () => settings.at(HANDOVER_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `${bucket}:${principal.userId}` : `${bucket}:${request.ip}`;
    },
  });
  const rateLimit = limitOf('handover');

  const handoversOf = async (orderId: string) => ({
    handovers: (await handovers.of(orderId)).map((h) => handoverOut(h.handover, h.dispute)),
  });

  /** P1: the booking with what the buyer's vehicle makes of the load (V6). */
  async function bookingView(order: MaterialsOrder, row: PickupBooking | undefined) {
    if (!row) return { booking: null };
    const vehicle = row.vehicleClass ? await vehicles.preview(order, null, row.vehicleClass) : null;
    return { booking: bookingOut(row, handovers.changesLeft(row), vehicle) };
  }

  // ---- The supplier ----
  const sellerOrder = (params: { orgId: string; id: string }) =>
    sellerOrders.ofSeller(params.orgId, params.id);

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/handovers',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderHandovers',
        tags,
        params: SellerParams,
        response: { 200: HandoversDto },
      },
    },
    async (request) => handoversOf((await sellerOrder(request.params)).id),
  );

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/pickup-booking',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderPickupBooking',
        tags,
        params: SellerParams,
        response: { 200: BookingRead },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      return bookingView(order, await handovers.booking(order.id));
    },
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/vehicle-check',
    {
      config: { ...SELLER_READ, rateLimit: limitOf('vehicle-check') },
      schema: {
        operationId: 'checkSellerOrderVehicle',
        tags,
        params: SellerParams,
        /** V8: what would leave (a part's lines, or the whole order) against a vehicle; no record. */
        body: VehicleCheckBody,
        response: { 200: z.object({ check: VehicleCheckDto }) },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      const check = await vehicles.preview(
        order,
        request.body.lines ?? null,
        request.body.vehicleClass ?? null,
      );
      return { check: vehicleCheckOut(check) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/pickup-failed',
    {
      config: { ...SELLER_PICKUP, rateLimit },
      schema: {
        operationId: 'reportSellerOrderPickupFailed',
        tags,
        params: SellerParams,
        /** P5. 409 `NOT_A_PICKUP`, `ORDER_INVALID_STATE`; 422 `REASON_INVALID`. */
        body: PickupFailedBody,
        response: { 200: z.object({ orderId: z.string(), reported: z.boolean() }) },
      },
    },
    async (request) => {
      const order = await sellerOrder(request.params);
      await handovers.pickupFailed(order, request.body, actorOf(request));
      return { orderId: order.id, reported: true };
    },
  );

  // ---- The buyer ----
  /** The order of the customer's own checkout; another's, or another checkout's, looks absent. */
  async function buyerOrder(customerId: string, params: { id: string; orderId: string }) {
    const checkout = await checkouts.ofCustomer(customerId, params.id);
    const order = (await checkouts.ordersOf(checkout.id)).find((o) => o.id === params.orderId);
    if (!order) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }

  app.get(
    '/v1/checkouts/:id/orders/:orderId/handovers',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderHandovers',
        tags,
        params: BuyerParams,
        response: { 200: HandoversDto },
      },
    },
    async (request) => handoversOf((await buyerOrder(actorOf(request).id, request.params)).id),
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/handovers/:handoverId/dispute',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'disputeMyCheckoutOrderHandover',
        tags,
        params: BuyerHandoverParams,
        /** H6. 404 another order's handover; 409 `DISPUTE_WINDOW_CLOSED`; 422 `REASON_INVALID`. */
        body: DisputeBody,
        response: { 200: HandoversDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      await handovers.dispute(order, request.params.handoverId, request.body.reason, actor);
      return handoversOf(order.id);
    },
  );

  app.get(
    '/v1/checkouts/:id/orders/:orderId/pickup-booking',
    {
      config: USER,
      schema: {
        operationId: 'myCheckoutOrderPickupBooking',
        tags,
        params: BuyerParams,
        response: { 200: BookingRead },
      },
    },
    async (request) => {
      const order = await buyerOrder(actorOf(request).id, request.params);
      return bookingView(order, await handovers.booking(order.id));
    },
  );

  app.put(
    '/v1/checkouts/:id/orders/:orderId/pickup-booking',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'bookMyCheckoutOrderPickup',
        tags,
        params: BuyerParams,
        /**
         * P1, P2, P6. 409 `NOT_A_PICKUP`, `ORDER_INVALID_STATE`, `BOOKING_CHANGED`,
         * `BOOKING_CHANGES_USED`; 422 `BOOKING_INVALID`, `ID_INVALID`.
         */
        body: BookingBody,
        response: { 200: BookingRead },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      const row = await handovers.book(order, request.body, actor);
      return bookingView(order, row);
    },
  );

  app.delete(
    '/v1/checkouts/:id/orders/:orderId/pickup-booking',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'cancelMyCheckoutOrderPickup',
        tags,
        params: BuyerParams,
        /** P6. 404 when not booked; 409 `NOT_A_PICKUP`, `ORDER_INVALID_STATE`. */
        response: { 200: BookingRead },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await buyerOrder(actor.id, request.params);
      return bookingView(order, await handovers.cancelBooking(order, actor));
    },
  );

  // ---- Ops ----
  app.get(
    '/admin/seller-orders/:id/handovers',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'adminSellerOrderHandovers',
        tags,
        params: z.object({ id: Id('mto') }),
        response: { 200: HandoversDto },
      },
    },
    async (request) => {
      const order = await orders.ofKind(request.params.id, 'marketplace');
      // Staff scoped to cities see only theirs (cities.md C7).
      const mine = placeAllowedOf(request);
      if (mine && !mine({ city: order.city, pincode: order.pincode })) {
        throw new AppError('NOT_FOUND', 404, 'No such order.');
      }
      return handoversOf(order.id);
    },
  );
}
