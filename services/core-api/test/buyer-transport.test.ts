// Buyer-chosen transport (docs/design/buyer-transport.md; TD-30): off by default and nothing
// changes without a seller's card; a card is its seller's own, versioned; the cart shows each
// carded consignment's ways with price, slot and check, priced with the buyer's choice or the
// default; a checkout names the way and its total, refused when it changed or is not on offer, and
// keeps it with the order; the supplier's queue and dispatch follow the chosen truck; shared trips
// take only courier consignments; a change after placement needs the supplier's agreement.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceOrderTransport,
  commerceSharedTransportSuppliers,
  commerceSiteFacts,
  commerceTransportCards,
  configValues,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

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
  // Cards, opt-ins, site facts and whom a cart buys for go with no order: the reset leaves them.
  await h.service.db.delete(commerceTransportCards);
  await h.service.db.delete(commerceSharedTransportSuppliers);
  await h.service.db.delete(commerceSiteFacts);
  await h.service.db.delete(commerceCartBuyers);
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
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams },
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
const choiceOn = () => setting('commerce.transport_choice.enabled', true);

const rates = (city: string | null, local: string | null = city) => ({
  local,
  city,
  region: null,
  outstation: null,
});
/** The tile seller's card: courier, its own delivery at ₹300 in the city, a mini truck and a truck. */
const CARD = {
  active: true,
  courier: true,
  pickup: false,
  ownRates: rates('30000'),
  trucks: [
    { vehicleClass: 'mini_truck', rates: rates('150000') },
    { vehicleClass: 'truck', rates: rates('400000') },
  ],
  prepDays: 1,
  windowFrom: 9,
  windowTo: 18,
};
type Card = typeof CARD & { version: number };
const saveCard = (body: Record<string, unknown>, who: Client = seller(), orgId = SELLER) =>
  call<Card>(who, 'PUT', '/v1/orgs/{orgId}/transport-card', { orgId }, body);
async function carded(card: Record<string, unknown> = CARD) {
  const res = await saveCard({ ...card, version: 0 });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

type Option = {
  mode: string;
  vehicleClass: string | null;
  available: boolean;
  reasons: string[];
  freightPaise: string | null;
  gstPaise: string | null;
  totalPaise: string | null;
  earliestDate: string | null;
  windowFrom: string | null;
  check: string | null;
};
type Consignment = {
  sellerOrgId: string;
  locationId: string | null;
  deliveryMode: string;
  pickupOffered: boolean;
  freightPaise: string;
  freightGstPaise: string;
  promisedDate: string | null;
  transport?: {
    band: string;
    options: Option[];
    chosen: { mode: string; vehicleClass: string | null } | null;
    asked: { mode: string; vehicleClass: string | null } | null;
  };
};
type Cart = { consignments: Consignment[]; sharedTrip?: { status: string } | null };

const cart = async (query: Record<string, string> = {}) => {
  const res = await buyer().GET('/v1/cart', {
    params: { query: { addressId: SITE, ...query } as never },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data as unknown as Cart;
};
const tilesOf = (c: Cart) => c.consignments.find((x) => x.sellerOrgId === SELLER)!;
const optionOf = (c: Consignment, mode: string, vehicleClass: string | null = null) =>
  c.transport!.options.find((o) => o.mode === mode && o.vehicleClass === vehicleClass)!;

/** The market with `boxes` 20 kg boxes of tiles from the tile seller's location in the cart. */
async function tiles(boxes: number) {
  const set = await m.market();
  await m.addToCart(set.tiles, boxes, set.tileOffer);
  return set;
}

const checkOut = (body: Record<string, unknown>) =>
  buyer().POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT, ...body } as never,
  });

/** A paid checkout of ten boxes coming on the tile seller's mini truck. */
async function truckOrder() {
  await choiceOn();
  await carded();
  const set = await tiles(10);
  const shown = tilesOf(await cart({ transport: `${SELLER}~${set.blr1}~truck~mini_truck` }));
  const mini = optionOf(shown, 'truck', 'mini_truck');
  const res = await checkOut({
    transport: [
      {
        sellerOrgId: SELLER,
        locationId: set.blr1,
        mode: 'truck',
        vehicleClass: 'mini_truck',
        totalPaise: mini.totalPaise,
      },
    ],
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  const checkout = (res.data as { checkout: { id: string; orders: { id: string }[] } }).checkout;
  await m.pay(checkout);
  return { ...set, checkout, id: checkout.orders[0]!.id, mini };
}

const sold = (id: string, orgId = SELLER) => ({ orgId, id });
const accept = async (id: string) => {
  const res = await call(seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/accept', sold(id), {
    promisedDate: (await m.order(id)).promisedDate,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
};
type Way = {
  transport: {
    mode: string;
    vehicleClass: string | null;
    version: number;
    changes: { id: string; status: string; toMode: string; note: string | null }[];
  } | null;
};
const buyerWay = (checkoutId: string, orderId: string, who: Client = buyer()) =>
  call<Way>(who, 'GET', '/v1/checkouts/{id}/orders/{orderId}/transport', {
    id: checkoutId,
    orderId,
  });
const ask = (checkoutId: string, orderId: string, body: Record<string, unknown>) =>
  call<Way>(
    buyer(),
    'POST',
    '/v1/checkouts/{id}/orders/{orderId}/transport/changes',
    { id: checkoutId, orderId },
    body,
  );
const decide = (
  id: string,
  changeId: string,
  decision: 'agree' | 'decline',
  body: Record<string, unknown> = {},
  who: Client = seller(),
  orgId = SELLER,
) =>
  call<Way>(
    who,
    'POST',
    `/v1/orgs/{orgId}/seller-orders/{id}/transport/changes/{changeId}/${decision}`,
    { orgId, id, changeId },
    body,
  );

describe('off by default; nothing changes without a card (T1, T2)', () => {
  it('prices every consignment as before', async () => {
    await carded();
    await tiles(2);
    // The card saved, the switch off: as before.
    const off = tilesOf(await cart());
    expect(off.transport).toBeUndefined();
    expect(off.deliveryMode).toBe('platform');
    // The switch on, the card taken out of force: as before.
    await choiceOn();
    const res = await saveCard({ ...CARD, active: false, version: 1 });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const inactive = tilesOf(await cart());
    expect(inactive.transport).toBeUndefined();
    expect(inactive.pickupOffered).toBe(true);
  });
});

describe('a seller’s card (T2)', () => {
  it('is read at version 0, saved by its own managers only, versioned and checked', async () => {
    const empty = await call<Card>(seller(), 'GET', '/v1/orgs/{orgId}/transport-card', {
      orgId: SELLER,
    });
    expect(empty.data).toMatchObject({ active: false, version: 0, trucks: [] });
    expect(code(await saveCard({ ...CARD, version: 0 }, sellerMember()))).toBe('FORBIDDEN');
    expect((await saveCard({ ...CARD, version: 0 }, sellerTwo())).response.status).toBe(403);
    const saved = await saveCard({ ...CARD, version: 0 });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    expect(saved.data).toMatchObject({ version: 1, ownRates: { city: '30000' } });
    expect(code(await saveCard({ ...CARD, version: 0 }))).toBe('CARD_CHANGED');
    const nothing = { ...CARD, courier: false, ownRates: null, trucks: [], version: 1 };
    expect(code(await saveCard(nothing))).toBe('CARD_INVALID');
    const twice = {
      ...CARD,
      trucks: [CARD.trucks[0], CARD.trucks[0]],
      version: 1,
    };
    expect(code(await saveCard(twice))).toBe('CARD_INVALID');
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.transport_card.saved'));
    expect(audits).toHaveLength(1);
  });
});

describe('the cart’s ways (T3–T10)', () => {
  it('offers the courier for parcels, the seller’s rates per band, each truck checked', async () => {
    await choiceOn();
    await carded();
    await tiles(2);
    const light = tilesOf(await cart());
    expect(light.transport!.band).toBe('city');
    expect(light.transport!.options.map((o) => `${o.mode}:${o.vehicleClass ?? ''}`)).toEqual([
      'courier:',
      'seller:',
      'truck:mini_truck',
      'truck:truck',
    ]);
    expect(optionOf(light, 'courier').available).toBe(true);
    expect(optionOf(light, 'seller')).toMatchObject({
      available: true,
      freightPaise: '30000',
      gstPaise: '5400',
      totalPaise: '35400',
      windowFrom: '09:00',
    });
    // The default is the cheapest way delivered.
    const totals = light
      .transport!.options.filter((o) => o.available)
      .map((o) => BigInt(o.totalPaise!));
    const least = totals.reduce((a, b) => (b < a ? b : a));
    const chosen = light.transport!.chosen!;
    expect(BigInt(optionOf(light, chosen.mode, chosen.vehicleClass).totalPaise!)).toBe(least);
    // No store pickup on this card.
    expect(light.pickupOffered).toBe(false);
  });

  it('takes a heavy load off the courier and prices the choice asked', async () => {
    await choiceOn();
    await carded();
    const set = await tiles(10);
    const heavy = tilesOf(await cart());
    expect(optionOf(heavy, 'courier')).toMatchObject({ available: false, reasons: ['not_parcel'] });
    expect(heavy.transport!.chosen).toEqual({ mode: 'seller', vehicleClass: null });
    expect(heavy).toMatchObject({
      deliveryMode: 'seller',
      freightPaise: '30000',
      freightGstPaise: '5400',
    });
    const truck = tilesOf(await cart({ transport: `${SELLER}~${set.blr1}~truck~truck` }));
    expect(truck.transport!.chosen).toEqual({ mode: 'truck', vehicleClass: 'truck' });
    expect(truck.freightPaise).toBe('400000');
    // A way not on offer: the default priced, the ask said.
    const courier = tilesOf(await cart({ transport: `${SELLER}~${set.blr1}~courier` }));
    expect(courier.transport!.asked).toEqual({ mode: 'courier', vehicleClass: null });
    expect(courier.transport!.chosen!.mode).toBe('seller');
    // A malformed choice is refused.
    const bad = await buyer().GET('/v1/cart', {
      params: { query: { addressId: SITE, transport: `${SELLER}~city~truck` } as never },
    });
    expect(bad.response.status).toBe(400);
  });

  it('checks a truck against the site', async () => {
    await choiceOn();
    await carded();
    const set = await m.market();
    const facts = await buyer().PUT('/v1/addresses/{addressId}/site-facts', {
      params: { path: { addressId: SITE } },
      body: {
        unloadingBy: 'buyer',
        floor: 0,
        lift: 'goods',
        largestVehicle: 'mini_truck',
        version: 0,
      } as never,
    });
    expect(facts.response.status, JSON.stringify(facts.error)).toBe(200);
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const shown = tilesOf(await cart());
    expect(optionOf(shown, 'truck', 'truck')).toMatchObject({
      available: false,
      check: 'unsuitable',
    });
    expect(optionOf(shown, 'truck', 'truck').reasons).toContain('vehicle_too_large_for_site');
    expect(optionOf(shown, 'truck', 'mini_truck')).toMatchObject({
      available: true,
      check: 'fits',
    });
  });
});

describe('a checkout names the way (T11, T12)', () => {
  it('places the order with the truck’s freight, kept with it', async () => {
    const { id, checkout, mini } = await truckOrder();
    const order = await m.order(id);
    expect(order).toMatchObject({
      deliveryMode: 'seller',
      freightPaise: 150_000n,
      freightGstPaise: 27_000n,
      promisedDate: mini.earliestDate,
    });
    const [kept] = await db()
      .select()
      .from(commerceOrderTransport)
      .where(eq(commerceOrderTransport.orderId, id));
    expect(kept).toMatchObject({
      checkoutId: checkout.id,
      mode: 'truck',
      vehicleClass: 'mini_truck',
      band: 'city',
      freightPaise: 150_000n,
      checkStatus: 'review',
      version: 1,
    });
    expect(kept!.options).toHaveLength(4);
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.seller_order.transport_chosen'));
    expect(audits.map((a) => a.after)).toEqual([
      expect.objectContaining({ mode: 'truck', vehicleClass: 'mini_truck', totalPaise: '177000' }),
    ]);
    // The buyer reads it; another buyer and another seller do not.
    expect((await buyerWay(checkout.id, id)).data!.transport).toMatchObject({
      mode: 'truck',
      vehicleClass: 'mini_truck',
    });
    expect((await buyerWay(checkout.id, id, outsider())).response.status).toBe(404);
    const theirs = await call(
      sellerTwo(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/transport',
      sold(id, SELLER_TWO),
    );
    expect(theirs.response.status).toBe(404);
    const own = await call<{ transport: { carriagePaise: string | null } }>(
      seller(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/transport',
      sold(id),
    );
    expect(own.data!.transport.carriagePaise).toBe('150000');
  });

  it('refuses a changed total, a way not on offer, a seller without a card and a pickup it does not offer', async () => {
    await choiceOn();
    await carded();
    const set = await tiles(10);
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    const pick = (over: Record<string, unknown>) => ({
      sellerOrgId: SELLER,
      locationId: set.blr1,
      mode: 'truck',
      vehicleClass: 'mini_truck',
      totalPaise: '177000',
      ...over,
    });
    expect(code(await checkOut({ transport: [pick({ totalPaise: '1' })] }))).toBe(
      'TRANSPORT_CHANGED',
    );
    expect(
      code(await checkOut({ transport: [pick({ mode: 'courier', vehicleClass: undefined })] })),
    ).toBe('TRANSPORT_UNAVAILABLE');
    expect(
      code(
        await checkOut({
          transport: [
            pick({
              sellerOrgId: SELLER_TWO,
              locationId: set.blr2,
              mode: 'seller',
              vehicleClass: undefined,
            }),
          ],
        }),
      ),
    ).toBe('TRANSPORT_INVALID');
    expect(code(await checkOut({ transport: [pick({}), pick({})] }))).toBe('TRANSPORT_INVALID');
    expect(code(await checkOut({ pickupLocationIds: [set.blr1] }))).toBe('PICKUP_NOT_OFFERED');
    // The adhesive seller has no card: its consignment goes as before.
    const adhesive = (await cart()).consignments.find((c) => c.sellerOrgId === SELLER_TWO)!;
    expect(adhesive.transport).toBeUndefined();
    expect(adhesive.deliveryMode).toBe('platform');
  });
});

describe('the choice flows to the supplier (T13)', () => {
  it('shows in the queue, and the chosen truck is the vehicle checked at dispatch', async () => {
    const { id } = await truckOrder();
    await accept(id);
    const queue = await call<{
      items: { orderId: string; transport: Record<string, unknown> | null }[];
    }>(seller(), 'GET', '/v1/orgs/{orgId}/seller-orders/queue', { orgId: SELLER });
    expect(queue.data!.items.find((i) => i.orderId === id)!.transport).toMatchObject({
      mode: 'truck',
      vehicleClass: 'mini_truck',
      changeAsked: false,
    });
    const dispatch = (body: Record<string, unknown>) =>
      call(seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/dispatch', sold(id), body);
    expect(code(await dispatch({ vehicleClass: 'truck' }))).toBe('VEHICLE_NOT_CHOSEN');
    const sent = await dispatch({});
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    const checked = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.seller_order.vehicle_checked'));
    expect(checked.map((a) => a.after)).toEqual([
      expect.objectContaining({ vehicle: 'mini_truck' }),
    ]);
  });

  it('shares a trip only for a courier consignment', async () => {
    await choiceOn();
    // The tile seller's own ways cost more than the courier, so the courier is its default.
    await carded({ ...CARD, ownRates: rates('500000'), trucks: [] });
    await setting('commerce.shared_transport.enabled', true);
    await setting('commerce.shared_transport.stop_charge_paise', 0);
    await setting('commerce.shared_transport.min_saving_bps', 0);
    for (const [who, orgId] of [
      [seller(), SELLER],
      [sellerTwo(), SELLER_TWO],
    ] as const) {
      const res = await call(
        who,
        'PUT',
        '/v1/orgs/{orgId}/shared-transport',
        { orgId },
        {
          optedIn: true,
          version: 0,
        },
      );
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    }
    const set = await tiles(2);
    await m.addToCart(set.adhesive, 1, set.adhesiveOffer);
    const byCourier = await cart();
    expect(tilesOf(byCourier).transport!.chosen!.mode).toBe('courier');
    expect(byCourier.sharedTrip?.status).toBe('offered');
    // Its own delivery: one consignment left for the carrier, no trip.
    const own = await cart({ transport: `${SELLER}~${set.blr1}~seller` });
    expect(tilesOf(own).transport!.chosen!.mode).toBe('seller');
    expect(own.sharedTrip ?? null).toBeNull();
  });
});

describe('a change after placement needs the supplier (T14)', () => {
  it('is asked by the buyer and agreed or declined by the supplier only', async () => {
    const { id, checkout } = await truckOrder();
    const asked = await ask(checkout.id, id, { mode: 'seller', version: 1 });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    const changeId = asked.data!.transport!.changes[0]!.id;
    expect(asked.data!.transport!.changes[0]).toMatchObject({ status: 'asked', toMode: 'seller' });
    expect(
      code(await ask(checkout.id, id, { mode: 'truck', vehicleClass: 'truck', version: 1 })),
    ).toBe('TRANSPORT_CHANGE_OPEN');
    // Another seller cannot decide; the queue says a change waits.
    expect((await decide(id, changeId, 'agree', {}, sellerTwo(), SELLER_TWO)).response.status).toBe(
      404,
    );
    expect((await decide(id, changeId, 'agree', {}, sellerMember())).response.status).toBe(403);
    const declined = await decide(id, changeId, 'decline', {
      note: 'Our tempo is booked that day.',
    });
    expect(declined.response.status, JSON.stringify(declined.error)).toBe(200);
    expect(declined.data!.transport!.changes[0]).toMatchObject({
      status: 'declined',
      note: 'Our tempo is booked that day.',
    });
    expect(code(await decide(id, changeId, 'agree'))).toBe('TRANSPORT_CHANGE_DECIDED');
    // Asked again for the big truck, and agreed: the order now goes by it, its money unchanged.
    const second = await ask(checkout.id, id, { mode: 'truck', vehicleClass: 'truck', version: 1 });
    expect(second.response.status, JSON.stringify(second.error)).toBe(200);
    const agreed = await decide(id, second.data!.transport!.changes[1]!.id, 'agree');
    expect(agreed.response.status, JSON.stringify(agreed.error)).toBe(200);
    expect(agreed.data!.transport).toMatchObject({
      mode: 'truck',
      vehicleClass: 'truck',
      version: 2,
    });
    expect((await m.order(id)).freightPaise).toBe(150_000n);
    // A stale version, the courier, and past the limit are refused.
    expect(code(await ask(checkout.id, id, { mode: 'seller', version: 1 }))).toBe(
      'TRANSPORT_VERSION_CHANGED',
    );
    const third = await ask(checkout.id, id, { mode: 'seller', version: 2 });
    expect(third.response.status, JSON.stringify(third.error)).toBe(200);
    const withdrawn = await call<Way>(
      buyer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/transport/changes/{changeId}/withdraw',
      { id: checkout.id, orderId: id, changeId: third.data!.transport!.changes[2]!.id },
    );
    expect(withdrawn.data!.transport!.changes[2]!.status).toBe('withdrawn');
    expect(code(await ask(checkout.id, id, { mode: 'seller', version: 2 }))).toBe(
      'TRANSPORT_CHANGE_LIMIT',
    );
  });

  it('refuses once the goods left, and another buyer', async () => {
    const { id, checkout } = await truckOrder();
    const other = await call(
      outsider(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/transport/changes',
      { id: checkout.id, orderId: id },
      { mode: 'seller', version: 1 },
    );
    expect(other.response.status).toBe(404);
    await accept(id);
    const sent = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/dispatch',
      sold(id),
      {},
    );
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    expect(code(await ask(checkout.id, id, { mode: 'seller', version: 1 }))).toBe(
      'ORDER_INVALID_STATE',
    );
  });
});
