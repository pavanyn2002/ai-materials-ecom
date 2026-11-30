// Shared transport (docs/design/shared-transport.md; plan TD-24): a pilot, off by default; a
// supplier opts in itself; the cart shows the trip on offer with its allocation before the buyer
// opts in, and prices the order with it when asked; a checkout opting in keeps each order's share
// as its freight, frozen, refused when the trip changed or vanished; each stop's own shipment is
// booked for the trip's day; a supplier sees its own stop only; a stop cancelled refunds its own
// share and leaves the others' as they were; Ops reorder a trip before it is under way.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceSharedTransportSuppliers,
  commerceSharedTripStops,
  commerceSharedTrips,
  commerceSiteFacts,
  configValues,
  logisticsShipments,
  materialsOrders,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
  // A site's facts, a supplier's opt-in and whom a cart buys for go with no order: the harness's
  // reset leaves them (the trips go with their checkouts and orders).
  await h.service.db.delete(commerceSiteFacts);
  await h.service.db.delete(commerceCartBuyers);
  await h.service.db.delete(commerceSharedTransportSuppliers);
});

type Client = ReturnType<Harness['client']>;
type Res<T = Record<string, unknown>> = { response: Response; error?: unknown; data?: T };
const buyer = () => m.customer();
const outsider = () => h.client('outsider');
const seller = () => h.client('seller-owner');
const sellerMember = () => h.client('seller-member');
const sellerTwo = () => h.client('seller-two-owner');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

const call = <T = Record<string, unknown>>(
  who: Client,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  query?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(query ? { query } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

/** A value of the register from a minute ago, as an activation leaves it; `scope` as given. */
async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}

/** The pilot on, every saving counted (the mock carrier's base charge is all one trip saves). */
async function pilot() {
  await setting('commerce.shared_transport.enabled', true);
  await setting('commerce.shared_transport.stop_charge_paise', 0);
  await setting('commerce.shared_transport.min_saving_bps', 0);
}

const optIn = (who: Client, orgId: string, optedIn: boolean, version: number) =>
  call<{ optedIn: boolean; version: number }>(
    who,
    'PUT',
    '/v1/orgs/{orgId}/shared-transport',
    { orgId },
    { optedIn, version },
  );

/** Both suppliers opted in. */
async function bothIn() {
  expect((await optIn(seller(), SELLER, true, 0)).response.status).toBe(200);
  expect((await optIn(sellerTwo(), SELLER_TWO, true, 0)).response.status).toBe(200);
}

type Stop = {
  sellerOrgId: string;
  seq: number;
  windowFrom: string;
  windowTo: string;
  sharePaise: string;
  shareGstPaise: string;
  ownFreightPaise: string;
};
type Offer = {
  status: string;
  reasons: string[];
  allocation: string;
  vehicleClass: string | null;
  tripFreightPaise: string | null;
  tripGstPaise: string | null;
  ownFreightPaise: string | null;
  savingPaise: string | null;
  pickupDate: string | null;
  stops: Stop[];
};
type Cart = {
  sharedTrip?: Offer | null;
  consignments: { sellerOrgId: string; freightPaise: string; freightGstPaise: string }[];
  totals: { freightPaise: string } | null;
  payPaise?: string | null;
};

/** The market's two platform consignments in the cart: 10 boxes of tiles and 5 bags of adhesive. */
async function twoSuppliers() {
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  return set;
}

const cart = async (shared = false) => {
  const res = await buyer().GET('/v1/cart', {
    params: { query: { addressId: SITE, ...(shared ? { shared: '1' } : {}) } as never },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data as unknown as Cart;
};

async function checkOutShared(tripFreightPaise: string) {
  return buyer().POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      addressId: SITE,
      contact: CONTACT,
      sharedTrip: { tripFreightPaise },
    } as never,
  });
}

/** A paid checkout sharing one vehicle, with each supplier's order. */
async function sharedCheckout() {
  await pilot();
  await bothIn();
  await twoSuppliers();
  const offer = (await cart()).sharedTrip!;
  const res = await checkOutShared(offer.tripFreightPaise!);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  const checkout = res.data!.checkout as { id: string; orders: { id: string }[] };
  await m.pay(checkout);
  const ids = checkout.orders.map((o) => o.id);
  const bySeller = Object.fromEntries(
    await Promise.all(ids.map(async (id) => [(await m.order(id)).sellerOrgId, id] as const)),
  );
  return {
    offer,
    checkout,
    tileOrder: bySeller[SELLER]!,
    adhesiveOrder: bySeller[SELLER_TWO]!,
  };
}

const buyerTrip = (checkoutId: string, who: Client = buyer()) =>
  call<{ trip: Record<string, unknown> | null }>(who, 'GET', '/v1/checkouts/{id}/shared-trip', {
    id: checkoutId,
  });
const sellerTrip = (orderId: string, orgId = SELLER, who: Client = seller()) =>
  call<{ trip: Record<string, unknown> | null }>(
    who,
    'GET',
    '/v1/orgs/{orgId}/seller-orders/{id}/shared-trip',
    { orgId, id: orderId },
  );

describe('a supplier’s own opt-in (S2)', () => {
  it('is off until its own members turn it on, each change naming the version read', async () => {
    await m.market();
    const read = await call(seller(), 'GET', '/v1/orgs/{orgId}/shared-transport', {
      orgId: SELLER,
    });
    expect(read.data).toEqual({ optedIn: false, version: 0 });
    expect((await optIn(seller(), SELLER, true, 0)).data).toEqual({ optedIn: true, version: 1 });
    // The same change again, from a stale read.
    const stale = await optIn(seller(), SELLER, false, 0);
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('OPT_IN_CHANGED');
    // Reading orders is not managing them; another supplier and a buyer are refused.
    expect((await optIn(sellerMember(), SELLER, false, 1)).response.status).toBe(403);
    expect([403, 404]).toContain((await optIn(sellerTwo(), SELLER, false, 1)).response.status);
    expect([403, 404]).toContain((await optIn(outsider(), SELLER, false, 1)).response.status);
    expect((await optIn(seller(), SELLER, false, 1)).data).toEqual({ optedIn: false, version: 2 });
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.shared_transport.opted'));
    expect(audits).toHaveLength(2);
  });
});

describe('the trip on offer, disclosed before the buyer opts in (S1, S3–S10)', () => {
  it('offers nothing while the pilot is off, even with both suppliers in', async () => {
    await bothIn();
    await twoSuppliers();
    expect((await cart()).sharedTrip ?? null).toBeNull();
  });

  it('says why not while fewer than two suppliers opted in', async () => {
    await pilot();
    expect((await optIn(seller(), SELLER, true, 0)).response.status).toBe(200);
    await twoSuppliers();
    const offer = (await cart()).sharedTrip!;
    expect(offer).toMatchObject({ status: 'unavailable', reasons: ['too_few_suppliers'] });
    expect(offer.stops).toEqual([]);
  });

  it('shows each supplier’s share against its own freight, adding up to the trip’s exactly', async () => {
    await pilot();
    await bothIn();
    await twoSuppliers();
    const before = await cart();
    const offer = before.sharedTrip!;
    expect(offer).toMatchObject({
      status: 'offered',
      reasons: [],
      allocation: 'weight',
      vehicleClass: 'three_wheeler',
    });
    // The adhesive's store (560068) is further from the site (560038): it is collected first.
    expect(offer.stops.map((s) => [s.sellerOrgId, s.seq, s.windowFrom, s.windowTo])).toEqual([
      [SELLER_TWO, 1, '09:00', '10:00'],
      [SELLER, 2, '10:00', '11:00'],
    ]);
    const shares = offer.stops.map((s) => BigInt(s.sharePaise));
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(BigInt(offer.tripFreightPaise!));
    for (const s of offer.stops) {
      expect(BigInt(s.sharePaise) <= BigInt(s.ownFreightPaise)).toBe(true);
    }
    expect(BigInt(offer.tripFreightPaise!) <= BigInt(offer.ownFreightPaise!)).toBe(true);
    expect(BigInt(offer.savingPaise!)).toBe(
      BigInt(offer.ownFreightPaise!) - BigInt(offer.tripFreightPaise!),
    );
    // Not opted in: each consignment's freight is still its own.
    const own = (orgId: string) =>
      before.consignments.find((c) => c.sellerOrgId === orgId)!.freightPaise;
    expect(own(SELLER)).toBe(offer.stops.find((s) => s.sellerOrgId === SELLER)!.ownFreightPaise);

    // Asked for, the cart is priced with the shares.
    const shared = await cart(true);
    expect(shared.sharedTrip!.status).toBe('applied');
    for (const s of shared.sharedTrip!.stops) {
      const c = shared.consignments.find((x) => x.sellerOrgId === s.sellerOrgId)!;
      expect(c.freightPaise).toBe(s.sharePaise);
      expect(c.freightGstPaise).toBe(s.shareGstPaise);
    }
    expect(shared.totals!.freightPaise).toBe(offer.tripFreightPaise);
  });

  it('is not offered when the site takes no vehicle that carries it all', async () => {
    await pilot();
    await bothIn();
    await twoSuppliers();
    const facts = await buyer().PUT('/v1/addresses/{addressId}/site-facts', {
      params: { path: { addressId: SITE } },
      body: {
        unloadingBy: 'buyer',
        floor: 0,
        lift: 'goods',
        largestVehicle: 'two_wheeler',
        version: 0,
      } as never,
    });
    expect(facts.response.status, JSON.stringify(facts.error)).toBe(200);
    expect((await cart()).sharedTrip).toMatchObject({
      status: 'unavailable',
      reasons: ['site_too_small'],
    });
  });
});

describe('a buying business’s own choices (S1, S9)', () => {
  /** The same person as the buyer, as a member of their firm. */
  const designer = () => h.client('trade-owner');

  it('is on, with its own rule, for the business it is set for and for nobody else', async () => {
    await setting('commerce.shared_transport.enabled', true, `party:${ORG_T}`);
    await setting('commerce.shared_transport.allocation', 'equal', `party:${ORG_T}`);
    await setting('commerce.shared_transport.stop_charge_paise', 0);
    await setting('commerce.shared_transport.min_saving_bps', 0);
    await bothIn();
    await twoSuppliers();
    // Buying for themselves, the pilot is off: the business's choice is not theirs.
    expect((await cart()).sharedTrip ?? null).toBeNull();

    // The firm verified by Ops, and the cart bought for it.
    const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: {
        tier: 'gold',
        scope: 'default',
        discountBps: 1000,
        effectiveFrom: h.clock.now().toISOString(),
      },
    });
    expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
    const firm = { params: { path: { orgId: ORG_T } } };
    const saved = await designer().PUT('/v1/orgs/{orgId}/network', {
      ...firm,
      body: DESIGN_FIRM as never,
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    await designer().POST('/v1/orgs/{orgId}/network/submit', firm);
    const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...firm,
      body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
    });
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    const chosen = await designer().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
    const res = await designer().GET('/v1/cart', {
      params: { query: { addressId: SITE } as never },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    // Weighed for the firm, by the firm's rule (offered, or not for a reason of its own).
    const offer = (res.data as unknown as Cart).sharedTrip;
    expect(offer).not.toBeNull();
    expect(offer).toMatchObject({ allocation: 'equal' });
  });
});

describe('a checkout opting in (S3, S11)', () => {
  it('keeps each order’s share as its freight, frozen with the trip as shown', async () => {
    const { offer, checkout, tileOrder, adhesiveOrder } = await sharedCheckout();
    for (const [orderId, orgId] of [
      [tileOrder, SELLER],
      [adhesiveOrder, SELLER_TWO],
    ] as const) {
      const row = await m.order(orderId);
      const stop = offer.stops.find((s) => s.sellerOrgId === orgId)!;
      expect(String(row.freightPaise)).toBe(stop.sharePaise);
      expect(String(row.freightGstPaise)).toBe(stop.shareGstPaise);
    }
    const trip = (await buyerTrip(checkout.id)).data!.trip as {
      status: string;
      freightPaise: string;
      vehicleClass: string;
      stops: (Stop & { orderId: string; status: string; sellerName: string | null })[];
    };
    expect(trip).toMatchObject({
      status: 'planned',
      freightPaise: offer.tripFreightPaise,
      vehicleClass: 'three_wheeler',
    });
    expect(trip.stops.map((s) => [s.orderId, s.seq, s.status])).toEqual([
      [adhesiveOrder, 1, 'awaiting_acceptance'],
      [tileOrder, 2, 'awaiting_acceptance'],
    ]);
    // Another buyer's look finds nothing.
    expect((await buyerTrip(checkout.id, outsider())).response.status).toBe(404);
    // A share is kept as written; only the order and windows may change.
    await expect(
      db()
        .update(commerceSharedTripStops)
        .set({ sharePaise: 1n })
        .where(eq(commerceSharedTripStops.orderId, tileOrder)),
    ).rejects.toThrow();
    await expect(
      db().delete(commerceSharedTripStops).where(eq(commerceSharedTripStops.orderId, tileOrder)),
    ).rejects.toThrow();
    const planned = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.shared_trip.planned'));
    expect(planned).toHaveLength(1);
  });

  it('refuses a trip that changed or is no longer on offer, holding nothing', async () => {
    await pilot();
    await bothIn();
    await twoSuppliers();
    const offer = (await cart()).sharedTrip!;
    const changed = await checkOutShared(String(BigInt(offer.tripFreightPaise!) + 1n));
    expect(changed.response.status).toBe(409);
    expect(code(changed)).toBe('SHARED_TRIP_CHANGED');
    expect((await optIn(sellerTwo(), SELLER_TWO, false, 1)).response.status).toBe(200);
    const gone = await checkOutShared(offer.tripFreightPaise!);
    expect(gone.response.status).toBe(409);
    expect(code(gone)).toBe('SHARED_TRIP_UNAVAILABLE');
    expect(await db().select().from(materialsOrders)).toHaveLength(0);
    expect(await db().select().from(commerceSharedTrips)).toHaveLength(0);
  });
});

describe('each supplier’s own order, booking and view (S12, S14)', () => {
  it('books each stop’s own shipment for the trip’s day, its stop in the carrier’s note', async () => {
    const { checkout, tileOrder, adhesiveOrder } = await sharedCheckout();
    const [trip] = await db()
      .select()
      .from(commerceSharedTrips)
      .where(eq(commerceSharedTrips.checkoutId, checkout.id));
    for (const id of [tileOrder, adhesiveOrder]) {
      const order = await m.accept(id);
      const [shipment] = await db()
        .select()
        .from(logisticsShipments)
        .where(eq(logisticsShipments.id, order.shipmentId!));
      expect(shipment!.pickupDate).toBe(trip!.pickupDate);
      expect(shipment!.deliveryAddress.note).toContain('Shared trip');
    }
    const view = (await buyerTrip(checkout.id)).data!.trip as { stops: { status: string }[] };
    expect(view.stops.map((s) => s.status)).toEqual(['booked', 'booked']);
  });

  it('books a stop that cannot be ready on the trip’s day alone, without the trip in its note', async () => {
    const { checkout, tileOrder, adhesiveOrder } = await sharedCheckout();
    // The trip's day has gone by the time the suppliers accept.
    await db()
      .update(commerceSharedTrips)
      .set({ readyDate: '2000-01-03', pickupDate: '2000-01-04' })
      .where(eq(commerceSharedTrips.checkoutId, checkout.id));
    for (const id of [tileOrder, adhesiveOrder]) {
      const order = await m.accept(id);
      const [shipment] = await db()
        .select()
        .from(logisticsShipments)
        .where(eq(logisticsShipments.id, order.shipmentId!));
      expect(shipment!.pickupDate > '2000-01-04').toBe(true);
      expect(shipment!.deliveryAddress.note ?? '').not.toContain('Shared trip');
    }
    const view = (await buyerTrip(checkout.id)).data!.trip as { stops: { status: string }[] };
    expect(view.stops.map((s) => s.status)).toEqual(['off_trip', 'off_trip']);
  });

  it('shows a supplier its own stop only, and another supplier nothing', async () => {
    const { tileOrder, adhesiveOrder } = await sharedCheckout();
    const mine = await sellerTrip(tileOrder);
    expect(mine.response.status, JSON.stringify(mine.error)).toBe(200);
    expect(mine.data!.trip).toMatchObject({
      stop: 2,
      stops: 2,
      windowFrom: '10:00',
      windowTo: '11:00',
      vehicleClass: 'three_wheeler',
    });
    const text = JSON.stringify(mine.data);
    expect(text).not.toContain(SELLER_TWO);
    expect(text).not.toContain(adhesiveOrder);
    expect(text).not.toMatch(/Paise/);
    // The second supplier's order is not the anchor seller's to read.
    expect((await sellerTrip(adhesiveOrder)).response.status).toBe(404);
    expect((await sellerTrip(tileOrder, SELLER_TWO, sellerTwo())).response.status).toBe(404);
  });

  it('shows no trip on an order that does not share one', async () => {
    const { tileOrder } = await m.paidCheckout();
    expect((await sellerTrip(tileOrder)).data).toEqual({ trip: null });
  });
});

describe('a stop cancelled refunds its own share only (S13)', () => {
  it('leaves the other stop’s share as it was, the trip going on', async () => {
    const { checkout, tileOrder, adhesiveOrder } = await sharedCheckout();
    const before = await db().select().from(commerceSharedTripStops);
    const declined = await call(
      sellerTwo(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/decline',
      { orgId: SELLER_TWO, id: adhesiveOrder },
      { reason: 'Out of stock today' },
    );
    expect(declined.response.status, JSON.stringify(declined.error)).toBe(200);
    const cancelled = await m.order(adhesiveOrder);
    expect(['refunding', 'refunded']).toContain(cancelled.status);
    // Its whole hold, its own share and GST with it, goes back.
    const started = (await m.events('commerce.seller_order.refund_started.v1')).find(
      (e) => e['orderId'] === adhesiveOrder,
    );
    expect(BigInt(started!['amountPaise'] as string)).toBe(
      cancelled.amountPaise + cancelled.freightPaise + cancelled.freightGstPaise,
    );
    const after = await db().select().from(commerceSharedTripStops);
    expect(after.map((s) => [s.orderId, s.sharePaise])).toEqual(
      before.map((s) => [s.orderId, s.sharePaise]),
    );
    const tiles = await m.order(tileOrder);
    expect(String(tiles.freightPaise)).toBe(
      String(before.find((s) => s.orderId === tileOrder)!.sharePaise),
    );
    const view = (await buyerTrip(checkout.id)).data!.trip as {
      status: string;
      stops: { orderId: string; status: string }[];
    };
    expect(view.status).toBe('planned');
    expect(view.stops.find((s) => s.orderId === adhesiveOrder)!.status).toBe('cancelled');
  });
});

describe('Ops reorder a trip before it is under way (S12)', () => {
  it('changes the order and windows with the version read, never once a stop left', async () => {
    const { checkout, tileOrder, adhesiveOrder } = await sharedCheckout();
    const list = await call<{ trips: { id: string; checkoutId: string }[] }>(
      m.admin(),
      'GET',
      '/admin/shared-trips',
      {},
    );
    const trips = list.data!.trips;
    const trip = trips.find((t) => t.checkoutId === checkout.id)!;
    const sequence = (body: unknown) =>
      call<{ version: number; stops: { orderId: string; seq: number }[] }>(
        m.admin(),
        'POST',
        '/admin/shared-trips/{id}/sequence',
        { id: trip.id },
        body,
      );
    const moved = await sequence({
      version: 1,
      stops: [
        { orderId: tileOrder, windowFrom: '09:30', windowTo: '10:15' },
        { orderId: adhesiveOrder, windowFrom: '10:30', windowTo: '11:30' },
      ],
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    expect(moved.data!.version).toBe(2);
    expect(moved.data!.stops.map((s) => [s.orderId, s.seq])).toEqual([
      [tileOrder, 1],
      [adhesiveOrder, 2],
    ]);
    // A stale version, a missing stop and windows out of order are refused.
    const stale = await sequence({
      version: 1,
      stops: [
        { orderId: adhesiveOrder, windowFrom: '09:00', windowTo: '10:00' },
        { orderId: tileOrder, windowFrom: '10:00', windowTo: '11:00' },
      ],
    });
    expect(code(stale)).toBe('TRIP_CHANGED');
    const missing = await sequence({
      version: 2,
      stops: [{ orderId: tileOrder, windowFrom: '09:00', windowTo: '10:00' }],
    });
    expect(code(missing)).toBe('SEQUENCE_INVALID');
    const overlapping = await sequence({
      version: 2,
      stops: [
        { orderId: tileOrder, windowFrom: '09:00', windowTo: '10:00' },
        { orderId: adhesiveOrder, windowFrom: '09:30', windowTo: '10:30' },
      ],
    });
    expect(code(overlapping)).toBe('SEQUENCE_INVALID');
    // A supplier sees its new place.
    expect((await sellerTrip(tileOrder)).data!.trip).toMatchObject({
      stop: 1,
      windowFrom: '09:30',
    });
    // Once a stop has left, the trip is under way.
    await db()
      .update(materialsOrders)
      .set({
        status: 'dispatched',
        promisedDate: '2026-12-01',
        confirmedAt: h.clock.now(),
        invoiceId: 'inv_shared_trip_test',
        invoiceNumber: 'TEST/1',
        ewayBillNumber: '123456789012',
        dispatchedAt: h.clock.now(),
      })
      .where(eq(materialsOrders.id, tileOrder));
    const late = await sequence({
      version: 2,
      stops: [
        { orderId: adhesiveOrder, windowFrom: '09:00', windowTo: '10:00' },
        { orderId: tileOrder, windowFrom: '10:00', windowTo: '11:00' },
      ],
    });
    expect(code(late)).toBe('TRIP_UNDER_WAY');
    // Sellers and buyers are not Ops.
    expect(
      (await call(seller(), 'GET', '/admin/shared-trips/{id}', { id: trip.id })).response.status,
    ).toBe(403);
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.shared_trip.sequenced'));
    expect(audits).toHaveLength(1);
  });
});
