// Shared transport, a pilot (docs/design/shared-transport.md; plan TD-24): a supplier's own
// opt-in; the trip on offer for a cart (the consignments that may share, one vehicle within its
// fill, the timing, the pickup order and windows, the carrier's freight for the combined load
// shared by the disclosed rule); the trip kept as chosen at checkout; each stop's own shipment
// booked for the trip's day with its place in the carrier's note; the trip as the buyer, the
// supplier (its own stop only) and Ops see it; and Ops' order and windows before it is under way.
import { sameCity } from '@platform/contracts/cities';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { addWorkingDays, capacitiesOf, VEHICLE_CAPACITIES, type VehicleClass } from '../logistics';
import type { SettingsReader } from '../settings';
import type { MarketplaceLogistics } from './logistics-port';
import { materialsOrders, type MaterialsOrder } from './schema';
import {
  commerceSharedTransportSuppliers,
  commerceSharedTripStops,
  commerceSharedTrips,
  type SharedTrip,
  type SharedTripStop,
} from './schema-shared-transport';
import {
  priceTrip,
  shapeTrip,
  stopStatus,
  tripStatus,
  underWay,
  windowsInOrder,
  type StopCandidate,
  type StopStatus,
  type TripPrice,
  type TripReason,
  type TripRules,
  type TripShape,
  type TripStatus,
} from './shared-transport-rules';
import { sharedTransportOn, tripRules } from './shared-transport-settings';
import type { Actor, OrderStore } from './store';

/** A platform consignment of a cart, as the trip on offer weighs it (S4). */
export interface ConsignmentForTrip extends StopCandidate {
  items: readonly { variantId: string; quantity: number }[];
}

/** S10: the trip on offer for a cart, or why not; `applied` when the cart is priced with it. */
export interface SharedTripOffer {
  status: 'offered' | 'applied' | 'unavailable';
  reasons: TripReason[];
  rules: TripRules;
  shape: TripShape | null;
  price: TripPrice | null;
  readyDate: string | null;
  pickupDate: string | null;
  promisedDate: string | null;
}

/** A stop as the buyer and Ops see it: every supplier's, with its money. */
export interface TripStopView {
  stop: SharedTripStop;
  status: StopStatus;
  sellerName: string | null;
}
export interface TripView {
  trip: SharedTrip;
  status: TripStatus;
  stops: TripStopView[];
}

/** S14: what a supplier sees of a trip, on its own order: its own stop, nobody else's. */
export interface SupplierTripView {
  pickupDate: string;
  stop: number;
  stops: number;
  windowFrom: string;
  windowTo: string;
  vehicleClass: VehicleClass;
  status: TripStatus;
  stopStatus: StopStatus;
}

/** The longest a stop's lead days are stretched to meet the trip's day (S12). */
const MAX_STRETCH_DAYS = 30;
/** The carrier's note is at most this long (as TD-09's site note). */
const NOTE_MAX = 500;

const VEHICLE_WORDS: Record<VehicleClass, string> = {
  two_wheeler: 'two-wheeler',
  three_wheeler: 'three-wheeler',
  mini_truck: 'mini truck',
  pickup_truck: 'pickup truck',
  truck: 'truck',
};

/** S12: the carrier's note gains the trip: this stop of how many, its window, the day, the vehicle. */
export function tripNote(
  note: string | null,
  trip: Pick<SharedTrip, 'id' | 'stops' | 'pickupDate' | 'vehicleClass'>,
  stop: Pick<SharedTripStop, 'seq' | 'windowFrom' | 'windowTo'>,
): string {
  const text = `Shared trip ${trip.id}: stop ${stop.seq} of ${trip.stops}, collect ${stop.windowFrom}-${stop.windowTo} on ${trip.pickupDate}, one ${VEHICLE_WORDS[trip.vehicleClass]} for every stop`;
  const joined = [note, text].filter((p): p is string => Boolean(p)).join('. ');
  return joined.length > NOTE_MAX ? `${joined.slice(0, NOTE_MAX - 1)}…` : joined;
}

const tripChanged = () =>
  new AppError('TRIP_CHANGED', 409, 'The trip changed since you read it; read it again.');
const notFound = () => new AppError('NOT_FOUND', 404, 'No such trip.');

export function createSharedTransport(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  logistics?: MarketplaceLogistics | undefined;
  /** Network: suppliers' names as buyers see them. */
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
}) {
  const { db, clock, settings, store } = deps;

  async function optedIn(sellerOrgIds: readonly string[]): Promise<Set<string>> {
    if (sellerOrgIds.length === 0) return new Set();
    const rows = await db
      .select({ id: commerceSharedTransportSuppliers.sellerOrgId })
      .from(commerceSharedTransportSuppliers)
      .where(
        and(
          inArray(commerceSharedTransportSuppliers.sellerOrgId, [...new Set(sellerOrgIds)]),
          eq(commerceSharedTransportSuppliers.optedIn, true),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /** A trip's stops in their order, each with its order's state (§4). */
  async function viewOf(trip: SharedTrip, withNames: boolean): Promise<TripView> {
    const stops = await db
      .select()
      .from(commerceSharedTripStops)
      .where(eq(commerceSharedTripStops.tripId, trip.id))
      .orderBy(asc(commerceSharedTripStops.seq));
    const orders = new Map(
      (
        await db
          .select({
            id: materialsOrders.id,
            status: materialsOrders.status,
            cancelReason: materialsOrders.cancelReason,
            shipmentId: materialsOrders.shipmentId,
          })
          .from(materialsOrders)
          .where(
            inArray(
              materialsOrders.id,
              stops.map((s) => s.orderId),
            ),
          )
      ).map((o) => [o.id, o]),
    );
    const pickupOf = async (shipmentId: string | null): Promise<string | null> => {
      if (!shipmentId || !deps.logistics) return null;
      const shipment = await deps.logistics.shipments.get(shipmentId).catch(() => undefined);
      return shipment?.pickupDate ?? null;
    };
    const names = withNames
      ? await deps.names(stops.map((s) => s.sellerOrgId))
      : new Map<string, string>();
    const shown: TripStopView[] = [];
    for (const stop of stops) {
      const order = orders.get(stop.orderId);
      const status = order
        ? stopStatus(order, await pickupOf(order.shipmentId), trip.pickupDate)
        : 'cancelled';
      shown.push({ stop, status, sellerName: names.get(stop.sellerOrgId) ?? null });
    }
    return { trip, status: tripStatus(shown.map((s) => s.status)), stops: shown };
  }

  async function tripOf(id: string): Promise<SharedTrip> {
    const [row] = await db
      .select()
      .from(commerceSharedTrips)
      .where(eq(commerceSharedTrips.id, id))
      .limit(1);
    if (!row) throw notFound();
    return row;
  }

  async function stopOf(orderId: string, exec: Db | Tx = db): Promise<SharedTripStop | undefined> {
    const [row] = await exec
      .select()
      .from(commerceSharedTripStops)
      .where(eq(commerceSharedTripStops.orderId, orderId))
      .limit(1);
    return row;
  }

  return {
    /** S2: whether a supplier shares vehicles; none is off, at version 0. */
    async optIn(sellerOrgId: string): Promise<{ optedIn: boolean; version: number }> {
      const [row] = await db
        .select()
        .from(commerceSharedTransportSuppliers)
        .where(eq(commerceSharedTransportSuppliers.sellerOrgId, sellerOrgId))
        .limit(1);
      return row ? { optedIn: row.optedIn, version: row.version } : { optedIn: false, version: 0 };
    },

    /** S2: the supplier's own choice, naming the version read (409 `OPT_IN_CHANGED`). */
    async setOptIn(
      sellerOrgId: string,
      input: { optedIn: boolean; version: number },
      actor: Actor,
    ): Promise<{ optedIn: boolean; version: number }> {
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [row] = await tx
          .select()
          .from(commerceSharedTransportSuppliers)
          .where(eq(commerceSharedTransportSuppliers.sellerOrgId, sellerOrgId))
          .for('update');
        const current = row?.version ?? 0;
        if (input.version !== current) {
          throw new AppError(
            'OPT_IN_CHANGED',
            409,
            'Shared transport was changed since you read it; read it again.',
            { version: current },
          );
        }
        const version = current + 1;
        const values = {
          optedIn: input.optedIn,
          version,
          updatedBy: actor.id,
          updatedAt: now,
        };
        // Two first choices at once: the second finds the first's row and is refused.
        const written = row
          ? await tx
              .update(commerceSharedTransportSuppliers)
              .set(values)
              .where(
                and(
                  eq(commerceSharedTransportSuppliers.sellerOrgId, sellerOrgId),
                  eq(commerceSharedTransportSuppliers.version, current),
                ),
              )
              .returning()
          : await tx
              .insert(commerceSharedTransportSuppliers)
              .values({ sellerOrgId, ...values, createdAt: now })
              .onConflictDoNothing()
              .returning();
        if (written.length === 0) throw new AppError('OPT_IN_CHANGED', 409, 'Read it again.');
        await store.audit(
          tx,
          actor,
          'commerce.shared_transport.opted',
          { type: 'org', id: sellerOrgId },
          { optedIn: input.optedIn, version },
        );
        return { optedIn: input.optedIn, version };
      });
    },

    /**
     * S1, S3–S10: the trip on offer for a cart's platform consignments to a site, or why not;
     * null while the pilot is off for the buyer or fewer than two consignments could share.
     */
    async offer(input: {
      site: { city: string; pincode: string; largestVehicle: VehicleClass | null };
      buyerOrgId: string | null;
      consignments: readonly ConsignmentForTrip[];
    }): Promise<SharedTripOffer | null> {
      const now = clock.now();
      if (!sharedTransportOn(settings, now, input.buyerOrgId)) return null;
      if (input.consignments.length < 2) return null;
      const rules = tripRules(settings, now, input.buyerOrgId);
      const none = (reasons: TripReason[]): SharedTripOffer => ({
        status: 'unavailable',
        reasons,
        rules,
        shape: null,
        price: null,
        readyDate: null,
        pickupDate: null,
        promisedDate: null,
      });
      const opted = await optedIn(input.consignments.map((c) => c.sellerOrgId));
      const candidates = input.consignments.filter((c) => opted.has(c.sellerOrgId));
      const shaped = shapeTrip({
        candidates,
        site: input.site,
        capacities: capacitiesOf(settings.at(VEHICLE_CAPACITIES, now)),
        rules,
        sameCity,
      });
      if (!shaped.ok) return none(shaped.reasons);
      const { shape } = shaped;
      if (!deps.logistics?.provider) return none(['not_serviceable']);
      const byKey = new Map(candidates.map((c) => [c.key, c]));
      // S8: the carrier's quote for the combined parcels from the first stop, as one consignment.
      const merged = new Map<string, number>();
      for (const stop of shape.stops) {
        for (const item of byKey.get(stop.key)!.items) {
          merged.set(item.variantId, (merged.get(item.variantId) ?? 0) + item.quantity);
        }
      }
      const first = shape.stops[0]!;
      let quoted: Awaited<ReturnType<MarketplaceLogistics['quotes']['quoteConsignment']>>;
      try {
        quoted = await deps.logistics.quotes.quoteConsignment(input.site.pincode, {
          sellerOrgId: first.sellerOrgId,
          pickupPincode: first.pincode,
          leadDays: shape.leadDays,
          declaredValuePaise: shape.stops.reduce((sum, s) => sum + s.valuePaise, 0n),
          items: [...merged].map(([variantId, quantity]) => ({ variantId, quantity })),
        });
      } catch (error) {
        if (error instanceof AppError) return none(['not_serviceable']);
        throw error;
      }
      if (!quoted.serviceable || !quoted.freight || !quoted.promise) {
        return none(['not_serviceable']);
      }
      const priced = priceTrip({
        shape,
        carriagePaise: quoted.freight.freightPaise,
        gstRateBps: Number(quoted.freight.gstRateBps),
        rules,
      });
      if (!priced.ok) return none(priced.reasons);
      return {
        status: 'offered',
        reasons: [],
        rules,
        shape,
        price: priced.price,
        readyDate: quoted.promise.readyDate,
        pickupDate: quoted.promise.pickupDate,
        promisedDate: quoted.promise.promisedDate,
      };
    },

    /**
     * S11: the trip kept as chosen, in the checkout's transaction: one row, and a stop per seller
     * order with its share as shown. Audited.
     */
    async placed(
      tx: Tx,
      input: {
        checkoutId: string;
        customerId: string;
        buyerOrgId: string | null;
        city: string;
        offer: SharedTripOffer;
        orderIds: ReadonlyMap<string, string>;
      },
      actor: Actor,
    ): Promise<void> {
      const { offer } = input;
      if (offer.status !== 'applied' || !offer.shape || !offer.price) return;
      const { shape, price } = offer;
      const now = clock.now();
      const id = newId('trp');
      await tx.insert(commerceSharedTrips).values({
        id,
        checkoutId: input.checkoutId,
        customerId: input.customerId,
        buyerOrgId: input.buyerOrgId,
        city: input.city,
        vehicleClass: shape.vehicle,
        allocation: offer.rules.allocation,
        stops: shape.stops.length,
        freightPaise: price.freightPaise,
        gstRateBps: price.gstRateBps,
        gstPaise: price.gstPaise,
        ownFreightPaise: price.ownFreightPaise,
        stopChargePaise: offer.rules.stopChargePaise,
        leadDays: shape.leadDays,
        readyDate: offer.readyDate!,
        pickupDate: offer.pickupDate!,
        promisedDate: offer.promisedDate!,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      const shareOf = new Map(price.shares.map((s) => [s.key, s]));
      await tx.insert(commerceSharedTripStops).values(
        shape.stops.map((stop) => {
          const share = shareOf.get(stop.key)!;
          const orderId = input.orderIds.get(stop.key);
          if (!orderId) throw new AppError('SHARED_TRIP_UNAVAILABLE', 409, 'A stop has no order.');
          return {
            orderId,
            tripId: id,
            sellerOrgId: stop.sellerOrgId,
            seq: stop.seq,
            windowFrom: stop.windowFrom,
            windowTo: stop.windowTo,
            basis: share.basis,
            weightGrams: stop.load.weightGrams,
            volumeLitres: stop.load.volumeLitres,
            sharePaise: share.sharePaise,
            shareGstPaise: share.shareGstPaise,
            ownFreightPaise: share.ownFreightPaise,
          };
        }),
      );
      await store.audit(
        tx,
        actor,
        'commerce.shared_trip.planned',
        { type: 'shared_trip', id },
        {
          checkoutId: input.checkoutId,
          stops: shape.stops.length,
          vehicleClass: shape.vehicle,
          allocation: offer.rules.allocation,
          freightPaise: String(price.freightPaise),
          ownFreightPaise: String(price.ownFreightPaise),
        },
      );
    },

    /**
     * S12: a stop's booking at its supplier's acceptance: ready on the trip's day (never before its
     * own lead days), its stop, window and the vehicle in the carrier's note; null for an order on
     * no trip, and for a stop that cannot be ready that day: it ships alone as its own booking
     * says (`off_trip`), the carrier told nothing of a vehicle it will not meet.
     */
    async forBooking(
      order: Pick<MaterialsOrder, 'id'>,
      ownLeadDays: number,
    ): Promise<{ leadDays: number; note: (note: string | null) => string } | null> {
      const stop = await stopOf(order.id);
      if (!stop) return null;
      const trip = await tripOf(stop.tripId);
      const today = istDate(clock.now());
      const holidays = deps.logistics
        ? await deps.logistics.settings.holidaysFrom(today)
        : new Set<string>();
      const readyOn = (days: number) => addWorkingDays(today, days, holidays);
      let leadDays = ownLeadDays;
      while (leadDays < ownLeadDays + MAX_STRETCH_DAYS && readyOn(leadDays) < trip.readyDate) {
        leadDays += 1;
      }
      if (readyOn(leadDays) !== trip.readyDate) return null;
      return { leadDays, note: (note) => tripNote(note, trip, stop) };
    },

    /** S14: the buyer's trip for their checkout; null when it shares none. */
    async ofCheckout(checkoutId: string): Promise<TripView | null> {
      const [trip] = await db
        .select()
        .from(commerceSharedTrips)
        .where(eq(commerceSharedTrips.checkoutId, checkoutId))
        .limit(1);
      return trip ? viewOf(trip, true) : null;
    },

    /** S14: a supplier's own stop on its own order: no other supplier, goods or money. */
    async ofSupplierOrder(orderId: string): Promise<SupplierTripView | null> {
      const stop = await stopOf(orderId);
      if (!stop) return null;
      const view = await viewOf(await tripOf(stop.tripId), false);
      const own = view.stops.find((s) => s.stop.orderId === orderId)!;
      return {
        pickupDate: view.trip.pickupDate,
        stop: own.stop.seq,
        stops: view.trip.stops,
        windowFrom: own.stop.windowFrom,
        windowTo: own.stop.windowTo,
        vehicleClass: view.trip.vehicleClass,
        status: view.status,
        stopStatus: own.status,
      };
    },

    /** Ops: trips by their pickup day, the latest first; city-scoped staff see theirs. */
    async list(filter: {
      status?: TripStatus | undefined;
      allowed?: ((city: string) => boolean) | undefined;
    }): Promise<TripView[]> {
      const trips = await db
        .select()
        .from(commerceSharedTrips)
        .orderBy(desc(commerceSharedTrips.pickupDate), desc(commerceSharedTrips.createdAt))
        .limit(200);
      const views: TripView[] = [];
      for (const trip of trips) {
        if (filter.allowed && !filter.allowed(trip.city)) continue;
        const view = await viewOf(trip, true);
        if (!filter.status || view.status === filter.status) views.push(view);
      }
      return views;
    },

    /** Ops: one trip with every stop. */
    async get(id: string): Promise<TripView> {
      return viewOf(await tripOf(id), true);
    },

    /**
     * S12: Ops' order and windows, every stop named once, each window after the one before, the
     * version read; refused once a stop has left (409 `TRIP_UNDER_WAY`). Audited.
     */
    async sequence(
      id: string,
      input: {
        version: number;
        stops: readonly { orderId: string; windowFrom: string; windowTo: string }[];
      },
      actor: Actor,
    ): Promise<TripView> {
      await db.transaction(async (tx) => {
        const [trip] = await tx
          .select()
          .from(commerceSharedTrips)
          .where(eq(commerceSharedTrips.id, id))
          .for('update');
        if (!trip) throw notFound();
        if (trip.version !== input.version) throw tripChanged();
        const stops = await tx
          .select()
          .from(commerceSharedTripStops)
          .where(eq(commerceSharedTripStops.tripId, id));
        const named = input.stops.map((s) => s.orderId);
        const valid =
          named.length === stops.length &&
          new Set(named).size === named.length &&
          stops.every((s) => named.includes(s.orderId)) &&
          windowsInOrder(input.stops.map((s) => ({ from: s.windowFrom, to: s.windowTo })));
        if (!valid) {
          throw new AppError(
            'SEQUENCE_INVALID',
            422,
            'Name every stop once, each window after the one before.',
          );
        }
        // Under the trip's lock: a stop that left since the read keeps the trip as it is.
        const orders = await tx
          .select({
            id: materialsOrders.id,
            status: materialsOrders.status,
            cancelReason: materialsOrders.cancelReason,
          })
          .from(materialsOrders)
          .where(inArray(materialsOrders.id, named));
        if (underWay(orders.map((o) => stopStatus(o, null, trip.pickupDate)))) {
          throw new AppError('TRIP_UNDER_WAY', 409, 'A stop has left: the trip is under way.');
        }
        const now = clock.now();
        for (const [index, s] of input.stops.entries()) {
          await tx
            .update(commerceSharedTripStops)
            .set({ seq: index + 1, windowFrom: s.windowFrom, windowTo: s.windowTo })
            .where(eq(commerceSharedTripStops.orderId, s.orderId));
        }
        const moved = await tx
          .update(commerceSharedTrips)
          .set({
            version: sql`${commerceSharedTrips.version} + 1`,
            sequencedBy: actor.id,
            sequencedAt: now,
            updatedAt: now,
          })
          .where(and(eq(commerceSharedTrips.id, id), eq(commerceSharedTrips.version, trip.version)))
          .returning({ id: commerceSharedTrips.id });
        if (moved.length === 0) throw tripChanged();
        await store.audit(
          tx,
          actor,
          'commerce.shared_trip.sequenced',
          { type: 'shared_trip', id },
          {
            version: trip.version + 1,
            stops: input.stops.map((s) => ({
              orderId: s.orderId,
              windowFrom: s.windowFrom,
              windowTo: s.windowTo,
            })),
          },
        );
      });
      return viewOf(await tripOf(id), true);
    },
  };
}

export type SharedTransport = ReturnType<typeof createSharedTransport>;
