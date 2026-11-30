// Supplier fulfilment (docs/design/supplier-fulfilment.md; plan TD-09): a site's own facts,
// set only by whose address it is; the freight explained with them before payment and frozen at
// placement; the supplier's work queue; a delay and a failed attempt it reports, each told to
// the buyer once and owned by Ops; extras owed only once the buyer approves; and the exception
// workspace: one owner, a next step, deadlines, escalation, reassignment, closure with evidence,
// a history kept as written, and a failed message shown. Other sellers, other buyers and staff
// of another city are refused throughout.
import type { KnownEvent } from '@platform/contracts';
import { newId } from '@platform/kernel';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCheckoutRecoveries,
  commerceOrderExceptionActions,
  commerceOrderExceptions,
  commerceOrderFulfilment,
  commercePurchaseOrders,
  commerceSiteFacts,
  configValues,
  logisticsShipments,
  outboxEvents,
} from './schema';
import type { CarrierStatus, TrackingEvent } from '../src/modules/logistics';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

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
  // A site's facts go with no order: the harness's reset leaves them.
  await h.service.db.delete(commerceSiteFacts);
  m.reset();
});

type Client = ReturnType<Harness['client']>;
const buyer = () => m.customer();
// Another person altogether (the trade owner is the household's owner too).
const otherBuyer = () => h.client('outsider');
const seller = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');
const support = () => h.client('staff-support');
const manager = () => h.client('staff-commerce-manager');
const admin = () => h.client('staff-admin');
const idOf = (name: keyof typeof PRINCIPALS) => (PRINCIPALS[name] as { userId: string }).userId;
const MANAGER = idOf('staff-commerce-manager');
const ADMIN = idOf('staff-admin');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const HOUR = 3_600_000;

const FACTS = {
  unloadingBy: 'supplier',
  floor: 2,
  lift: 'none',
  largestVehicle: 'two_wheeler',
  hoursFrom: '09:00',
  hoursTo: '18:00',
  instructions: 'Gate 2, behind the school.',
} as const;

const siteAt = (addressId: string = SITE) => ({ params: { path: { addressId } } });
const setFacts = (who: Client, body: Record<string, unknown>, addressId: string = SITE) =>
  who.PUT('/v1/addresses/{addressId}/site-facts', { ...siteAt(addressId), body: body as never });
const readFacts = (who: Client, addressId: string = SITE) =>
  who.GET('/v1/addresses/{addressId}/site-facts', siteAt(addressId));

const sold = (orgId: string, id: string) => ({ params: { path: { orgId, id } } });
const bought = (id: string, orderId: string) => ({ params: { path: { id, orderId } } });
const queue = async (who: Client = seller(), orgId: string = SELLER) => {
  const res = await who.GET('/v1/orgs/{orgId}/seller-orders/queue', {
    params: { path: { orgId } },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
};
const sellerStep = (
  who: Client,
  orgId: string,
  id: string,
  path: 'packed' | 'delay' | 'delivery-attempt' | 'extras',
  body?: Record<string, unknown>,
) =>
  who.POST(
    `/v1/orgs/{orgId}/seller-orders/{id}/${path}` as never,
    {
      ...sold(orgId, id),
      ...(body ? { body } : {}),
    } as never,
  ) as Promise<{
    response: Response;
    error?: unknown;
    data?: {
      packedAt: string | null;
      expectedDate: string | null;
      extras: { id: string; status: string; amountPaise: string }[];
      exceptions: { id: string; kind: string; nextStep: string; owned: boolean }[];
      handling: Record<string, unknown>;
      site: Record<string, unknown> | null;
    };
  }>;
const sellerView = (who: Client, orgId: string, id: string) =>
  who.GET('/v1/orgs/{orgId}/seller-orders/{id}/fulfilment', sold(orgId, id));
const buyerView = (who: Client, checkoutId: string, orderId: string) =>
  who.GET('/v1/checkouts/{id}/orders/{orderId}/fulfilment', bought(checkoutId, orderId));
const decide = (
  who: Client,
  checkoutId: string,
  orderId: string,
  extraId: string,
  decision: 'approve' | 'decline',
) =>
  who.POST(
    `/v1/checkouts/{id}/orders/{orderId}/extras/{extraId}/${decision}` as never,
    {
      params: { path: { id: checkoutId, orderId, extraId } },
      body: {},
    } as never,
  ) as Promise<{
    response: Response;
    error?: unknown;
    data?: { extras: { id: string; status: string }[] };
  }>;

const exceptions = async (who: Client = support(), query: Record<string, string> = {}) => {
  const res = await who.GET('/admin/order-exceptions', { params: { query } });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.exceptions;
};
const exception = (who: Client, id: string) =>
  who.GET('/admin/order-exceptions/{id}', { params: { path: { id } } });
const opsStep = (
  who: Client,
  id: string,
  path: 'take' | 'assign' | 'respond' | 'resolve',
  body: Record<string, unknown> = {},
) =>
  who.POST(
    `/admin/order-exceptions/{id}/${path}` as never,
    {
      params: { path: { id } },
      body,
    } as never,
  ) as Promise<{
    response: Response;
    error?: unknown;
    data?: {
      ownerId: string | null;
      status: string;
      nextStep: string;
      respondedAt: string | null;
      resolution: string | null;
      actions: { action: string; actorId: string | null; detail: Record<string, unknown> }[];
    };
  }>;
const sweep = () => m.commerce().orderExceptions.sweep();
const troubles = () => m.events('commerce.seller_order.trouble_raised.v1');
const audits = async (action: string) =>
  db().select().from(auditLog).where(eq(auditLog.action, action));

/** A value of the register from a minute ago, as an activation leaves it. */
async function setting(key: string, value: unknown) {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope: 'default',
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

/** The seller's own delivery: four boxes at its city-wide price, paid and accepted for the 14th. */
async function ownDelivery() {
  const set = await m.market();
  await m.addToCart(set.tiles, 4);
  const { checkout } = await m.checkOut();
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    ...sold(SELLER, id),
    body: { promisedDate: '2026-10-14' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { ...set, checkout, id };
}
const dispatchOwn = async (id: string) => {
  const sent = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    ...sold(SELLER, id),
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
};

/** The two-seller checkout, paid and both parts accepted (the pickups booked). */
async function accepted() {
  const set = await m.paidCheckout();
  await m.accept(set.tileOrder);
  await m.accept(set.adhesiveOrder);
  return set;
}
const delay = (id: string, expectedDate: string, who: Client = seller(), orgId: string = SELLER) =>
  sellerStep(who, orgId, id, 'delay', { expectedDate, reason: 'The kiln batch is late.' });

/** The mock carrier's updates for an order's shipment, signed and relayed. */
async function carrier(orderId: string, events: [CarrierStatus, string][]) {
  await m.handOver();
  const order = await m.order(orderId);
  const [shipment] = await db()
    .select()
    .from(logisticsShipments)
    .where(eq(logisticsShipments.id, order.shipmentId!));
  const updates: TrackingEvent[] = events.map(([status, at]) => ({
    eventId: `${shipment!.providerRef!}:${status}:${at}`,
    providerRef: shipment!.providerRef!,
    status,
    at: new Date(at),
    location: 'Bengaluru',
    note: status === 'failed' ? 'Site locked' : null,
  }));
  const { body, headers } = h.logistics.webhook(updates, h.clock.now());
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/webhooks/logistics/mock',
    payload: body,
    headers,
  });
  expect(res.statusCode, res.body).toBe(200);
  await m.relay();
  return shipment!.id;
}

describe('a site’s own facts (F1)', () => {
  it('are set and read by the person whose address it is, a stale or bad change refused', async () => {
    await m.market();
    expect((await readFacts(buyer())).data).toEqual({ facts: null });
    const set = await setFacts(buyer(), { ...FACTS, version: 0 });
    expect(set.response.status, JSON.stringify(set.error)).toBe(200);
    expect(set.data!.facts).toMatchObject({ ...FACTS, addressId: SITE, version: 1 });
    expect((await readFacts(buyer())).data!.facts).toMatchObject({ ...FACTS, version: 1 });
    // Read before another change: refused, nothing lost.
    const stale = await setFacts(buyer(), { ...FACTS, floor: 5, version: 0 });
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('SITE_FACTS_CHANGED');
    // A site opens before it closes; a floor is within the limit in force.
    const backwards = await setFacts(buyer(), {
      ...FACTS,
      hoursFrom: '18:00',
      hoursTo: '09:00',
      version: 1,
    });
    expect(code(backwards)).toBe('SITE_FACTS_INVALID');
    await setting('commerce.site.max_floor', 4);
    expect(code(await setFacts(buyer(), { ...FACTS, floor: 5, version: 1 }))).toBe(
      'SITE_FACTS_INVALID',
    );
    const changed = await setFacts(buyer(), { ...FACTS, unloadingBy: 'buyer', version: 1 });
    expect(changed.data!.facts).toMatchObject({ unloadingBy: 'buyer', version: 2 });
    // Audited without the buyer's words.
    const rows = await audits('commerce.site_facts.set');
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows.map((r) => r.after))).not.toContain('Gate 2');
  });

  it('look absent to anyone else, who can neither read nor set them', async () => {
    await m.market();
    await setFacts(buyer(), { ...FACTS, version: 0 });
    for (const who of [otherBuyer(), seller()]) {
      expect((await readFacts(who)).response.status).toBe(404);
      expect((await setFacts(who, { ...FACTS, floor: 9, version: 1 })).response.status).toBe(404);
    }
    expect((await readFacts(buyer())).data!.facts).toMatchObject({ floor: 2, version: 1 });
    // A signed-out caller is refused before anything is read.
    const anonymous = await h.app.inject({
      method: 'GET',
      url: `/v1/addresses/${SITE}/site-facts`,
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it('of a business’s site are read by its members and set by those who prepare its purchases', async () => {
    await m.market();
    const address = 'adr_01M4T000000000000000ADDR0T';
    h.addresses.set(address, {
      id: address,
      ownerId: ORG_T,
      line1: '7 Lavelle Road',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      contactName: null,
    });
    const at = { params: { path: { orgId: ORG_T, addressId: address } } };
    const purchaser = h.client('trade-purchaser');
    const member = h.client('trade-member');
    const set = await purchaser.PUT('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', {
      ...at,
      body: { ...FACTS, version: 0 } as never,
    });
    expect(set.response.status, JSON.stringify(set.error)).toBe(200);
    const read = await member.GET('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', at);
    expect(read.data!.facts).toMatchObject({ unloadingBy: 'supplier', version: 1 });
    // A member who only reads may not set; another business reaches neither.
    const byMember = await member.PUT('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', {
      ...at,
      body: { ...FACTS, version: 1 } as never,
    });
    expect(byMember.response.status).toBe(403);
    const stranger = h.client('org-owner');
    expect(
      (await stranger.GET('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', at)).response.status,
    ).toBe(403);
    // The business's address is not its member's own, nor the person's the business's.
    expect((await readFacts(purchaser, address)).response.status).toBe(404);
    const personal = { params: { path: { orgId: ORG_T, addressId: SITE } } };
    expect(
      (await purchaser.GET('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', personal)).response
        .status,
    ).toBe(404);
  });
});

describe('freight explained before payment and frozen with the order (F2, F3)', () => {
  const adhesiveCart = async () => {
    const res = await buyer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const part = res.data!.consignments.find((c) => c.sellerOrgId === SELLER_TWO)!;
    return { cart: res.data!, part };
  };

  it('adds unloading only when the site’s supplier unloads, shown apart, and keeps what was agreed', async () => {
    const set = await m.market();
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    // Nothing said of the site: the carrier's freight as quoted, unloading left out and said so.
    const plain = await adhesiveCart();
    expect(plain.part.freight).toMatchObject({
      deliveryMode: 'platform',
      unloading: 'not_stated',
      unloadingPaise: '0',
      carriagePaise: plain.part.freightPaise,
      vehicleFits: null,
    });
    const carriage = BigInt(plain.part.freightPaise);
    // The buyer's own people unload: still nothing added.
    await setFacts(buyer(), { ...FACTS, unloadingBy: 'buyer', version: 0 });
    expect((await adhesiveCart()).part).toMatchObject({
      freightPaise: String(carriage),
      freight: { unloading: 'buyer', unloadingPaise: '0' },
    });
    // The supplier unloads five 20 kg bags up two floors by hand: (150 + 40) × 1.5 = ₹285.
    await setFacts(buyer(), { ...FACTS, version: 1 });
    const { cart, part } = await adhesiveCart();
    const freight = carriage + 28_500n;
    const gst = (freight * 1800n + 5_000n) / 10_000n;
    expect(part).toMatchObject({
      freightPaise: String(freight),
      freightGstPaise: String(gst),
      freight: {
        unloading: 'included',
        carriagePaise: String(carriage),
        unloadingPaise: '28500',
        gstPaise: String(gst),
        totalPaise: String(freight + gst),
        weightGrams: 100_000,
        floorsCarried: 2,
        // 100 kg goes by three-wheeler; the site takes a two-wheeler at most.
        vehicleClass: 'three_wheeler',
        vehicleFits: false,
      },
    });
    expect(cart.totals!.freightPaise).toBe(String(freight));
    expect(part.totals!.totalPaise).toBe(String(200_000n + 36_000n + freight + gst));

    // Placed: the order's freight is that, and the explanation and the site's facts go with it.
    const { checkout } = await m.checkOut();
    const orderId = checkout.orders[0]!.id;
    expect(checkout.orders[0]!.money).toMatchObject({ freightPaise: String(freight) });
    await m.pay(checkout);
    // The site's facts change afterwards: the order keeps what it was quoted for.
    await setFacts(buyer(), { ...FACTS, unloadingBy: 'buyer', floor: 0, version: 2 });
    const mine = await buyerView(buyer(), checkout.id, orderId);
    expect(mine.response.status, JSON.stringify(mine.error)).toBe(200);
    expect(mine.data).toMatchObject({
      freight: {
        unloading: 'included',
        unloadingPaise: '28500',
        totalPaise: String(freight + gst),
      },
      site: { unloadingBy: 'supplier', floor: 2, instructions: 'Gate 2, behind the school.' },
      extras: [],
      troubles: [],
    });

    // Accepted: the carrier is told the site's facts; its own rate has no unloading in it, so
    // nothing is recorded as a freight difference.
    await m.accept(orderId);
    const [shipment] = await db()
      .select()
      .from(logisticsShipments)
      .where(eq(logisticsShipments.id, (await m.order(orderId)).shipmentId!));
    expect(shipment!.deliveryAddress.note).toContain('Unloading: by the delivery crew');
    expect(shipment!.deliveryAddress.note).toContain('Floor 2, no lift');
    expect(await audits('commerce.seller_order.freight_differs')).toEqual([]);

    // The supplier sees how the goods are handled and the site, never the buyer's freight money.
    const theirs = await sellerView(sellerTwo(), SELLER_TWO, orderId);
    expect(theirs.data).toMatchObject({
      handling: { unloading: 'included', floorsCarried: 2, vehicleFits: false },
      site: { unloadingBy: 'supplier', floor: 2, hoursFrom: '09:00' },
    });
    expect(JSON.stringify(theirs.data)).not.toContain('Paise');
    // Another seller and another buyer find nothing.
    expect((await sellerView(seller(), SELLER, orderId)).response.status).toBe(404);
    expect((await sellerView(seller(), SELLER_TWO, orderId)).response.status).toBe(403);
    expect((await buyerView(otherBuyer(), checkout.id, orderId)).response.status).toBe(404);
  });

  it('charges nothing here for a seller’s own delivery, and does not offer unloading when it is off', async () => {
    const set = await m.market();
    await setFacts(buyer(), { ...FACTS, version: 0 });
    await setting('commerce.freight.unloading.enabled', false);
    await m.addToCart(set.tiles, 4);
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    const res = await buyer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    const own = res.data!.consignments.find((c) => c.sellerOrgId === SELLER)!;
    const carried = res.data!.consignments.find((c) => c.sellerOrgId === SELLER_TWO)!;
    expect(own).toMatchObject({
      freightPaise: '0',
      freight: { deliveryMode: 'seller', unloading: 'with_seller', totalPaise: '0' },
    });
    expect(carried.freight).toMatchObject({ unloading: 'not_offered', unloadingPaise: '0' });
    expect(carried.freight!.carriagePaise).toBe(carried.freightPaise);
  });
});

describe('the supplier’s work queue (F4)', () => {
  it('shows what to accept by when, to pack and hand over, and what is late', async () => {
    const { tileOrder } = await m.paidCheckout();
    const first = await queue();
    expect(first.counts).toMatchObject({ accept: 1, pack: 0, late: 0 });
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({
      orderId: tileOrder,
      steps: ['accept'],
      late: false,
      dueAt: '2026-10-14T06:00:00.000Z',
      purchaseOrder: null,
    });
    // Three hours before the deadline it is urgent.
    h.clock.set(new Date('2026-10-14T03:00:00.000Z'));
    expect((await queue()).items[0]).toMatchObject({ steps: ['accept'], late: true });
    // Packing is for an accepted order.
    expect(code(await sellerStep(seller(), SELLER, tileOrder, 'packed'))).toBe(
      'ORDER_INVALID_STATE',
    );
    await m.accept(tileOrder);
    const toPack = await queue();
    expect(toPack.counts).toMatchObject({ accept: 0, pack: 1, dispatch: 0, late: 0 });
    expect(toPack.items[0]).toMatchObject({
      steps: ['pack', 'hand_over'],
      promisedDate: '2026-10-17',
      packedAt: null,
    });
    const packed = await sellerStep(seller(), SELLER, tileOrder, 'packed');
    expect(packed.response.status, JSON.stringify(packed.error)).toBe(200);
    const again = await sellerStep(seller(), SELLER, tileOrder, 'packed');
    expect(again.data!.packedAt).toBe(packed.data!.packedAt);
    expect(await audits('commerce.seller_order.packed')).toHaveLength(1);
    const toHandOver = await queue();
    expect(toHandOver.counts).toMatchObject({ pack: 0, dispatch: 1 });
    expect(toHandOver.items[0]!.steps).toEqual(['hand_over']);
    // Past the promised day it is late, whatever its step.
    h.clock.set(new Date('2026-10-20T06:00:00.000Z'));
    expect((await queue()).counts.late).toBe(1);

    // Another seller's queue never has it, and another seller packs nothing of it.
    expect((await queue(sellerTwo(), SELLER_TWO)).items.map((i) => i.orderId)).not.toContain(
      tileOrder,
    );
    expect((await sellerStep(sellerTwo(), SELLER_TWO, tileOrder, 'packed')).response.status).toBe(
      404,
    );
    expect((await sellerStep(sellerTwo(), SELLER, tileOrder, 'packed')).response.status).toBe(403);
    const refused = await sellerTwo().GET('/v1/orgs/{orgId}/seller-orders/queue', {
      params: { path: { orgId: SELLER } },
    });
    expect(refused.response.status).toBe(403);
  });

  it('leaves out a paid order its seller is not asked to accept (its stock had gone)', async () => {
    const { tileOrder, placed } = await m.paidCheckout();
    expect((await queue()).items.map((i) => i.orderId)).toEqual([tileOrder]);
    // TD-07 (marketplace-orders.md §11): a late payment found no stock; the system refunds it.
    const now = h.clock.now();
    await db()
      .insert(commerceCheckoutRecoveries)
      .values({
        orderId: tileOrder,
        checkoutId: placed.checkout.id,
        kind: 'stock_short',
        status: 'open',
        detail: { lines: [{ lineNo: 1, quantity: 10 }] },
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      } as never);
    const seen = await queue();
    expect(seen.items).toEqual([]);
    expect(seen.counts).toMatchObject({ accept: 0, acknowledge: 0, pack: 0 });
  });

  it('shows a purchase order whose terms wait for the supplier’s acknowledgment', async () => {
    const { tileOrder } = await accepted();
    const order = await m.order(tileOrder);
    const now = h.clock.now();
    await db()
      .insert(commercePurchaseOrders)
      .values({
        id: newId('cpo'),
        buyerOrgId: ORG_T,
        sellerOrgId: SELLER,
        orderId: tileOrder,
        checkoutId: order.checkoutId!,
        number: 'PO/2627/00001',
        status: 'issued',
        revision: 2,
        acknowledgedRevision: 1,
        placement: {} as never,
        issuedAt: now,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    const seen = await queue();
    expect(seen.counts.acknowledge).toBe(1);
    expect(seen.items[0]).toMatchObject({
      steps: ['acknowledge', 'pack', 'hand_over'],
      purchaseOrder: { number: 'PO/2627/00001', revision: 2, awaits: true },
    });
    await db()
      .update(commercePurchaseOrders)
      .set({ acknowledgedRevision: 2 })
      .where(eq(commercePurchaseOrders.orderId, tileOrder));
    expect((await queue()).items[0]).toMatchObject({
      steps: ['pack', 'hand_over'],
      purchaseOrder: { awaits: false },
    });
  });
});

describe('a delay or a failed attempt the supplier reports (F5, F7)', () => {
  it('keeps the promise, tells the buyer once per date and gives Ops the exception', async () => {
    const { tileOrder, placed } = await m.paidCheckout();
    // Only an accepted order is delayed.
    expect(code(await delay(tileOrder, '2026-10-19'))).toBe('ORDER_INVALID_STATE');
    await m.accept(tileOrder);
    const promised = (await m.order(tileOrder)).promisedDate!;
    // Not a delay unless it is after the promise.
    expect(code(await delay(tileOrder, promised))).toBe('DATE_INVALID');
    const late = await delay(tileOrder, '2026-10-19');
    expect(late.response.status, JSON.stringify(late.error)).toBe(200);
    expect(late.data).toMatchObject({
      expectedDate: '2026-10-19',
      exceptions: [{ kind: 'supplier_delay', nextStep: 'confirm_new_date', owned: false }],
    });
    expect((await m.order(tileOrder)).promisedDate).toBe(promised);
    expect(await troubles()).toEqual([
      expect.objectContaining({
        orderId: tileOrder,
        checkoutId: placed.checkout.id,
        kind: 'supplier_delay',
        expectedDate: '2026-10-19',
      }),
    ]);
    // The same date again says nothing new; a later date tells the buyer of it.
    await delay(tileOrder, '2026-10-19');
    expect(await troubles()).toHaveLength(1);
    await delay(tileOrder, '2026-10-21');
    expect((await troubles()).map((t) => t['expectedDate'])).toEqual(['2026-10-19', '2026-10-21']);
    // One exception for Ops, with its deadlines from the opening and nobody on it yet.
    const open = await exceptions();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      orderId: tileOrder,
      kind: 'supplier_delay',
      source: 'reported',
      status: 'open',
      ownerId: null,
      nextStep: 'confirm_new_date',
      buyerNotified: true,
      noticeFailedAt: null,
      escalationLevel: 0,
      note: 'The kiln batch is late.',
    });
    expect(new Date(open[0]!.respondBy).getTime() - new Date(open[0]!.openedAt).getTime()).toBe(
      4 * HOUR,
    );
    expect(new Date(open[0]!.resolveBy).getTime() - new Date(open[0]!.openedAt).getTime()).toBe(
      48 * HOUR,
    );
    // The buyer sees the delay on the order; another seller cannot report on it.
    const mine = await buyerView(buyer(), placed.checkout.id, tileOrder);
    expect(mine.data).toMatchObject({
      expectedDate: '2026-10-21',
      troubles: [{ kind: 'supplier_delay' }],
    });
    expect((await delay(tileOrder, '2026-10-22', sellerTwo(), SELLER_TWO)).response.status).toBe(
      404,
    );
  });

  // TD-20 (grounded-assistance.md §3.5): Ops' summary of an exception, from its own record.
  it('is summarised for Ops from its own record, each point citing it, and nothing is written', async () => {
    const { tileOrder } = await m.paidCheckout();
    await m.accept(tileOrder);
    await delay(tileOrder, '2026-10-19');
    const [open] = await exceptions();
    const before = (await exception(support(), open!.id)).data;
    const summary = (who: Client) =>
      who.POST('/admin/order-exceptions/{id}/summary', { params: { path: { id: open!.id } } });
    const res = await summary(support());
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const answer = res.data as {
      draft: { points: { text: string; cites: { text: string; source: { kind: string } }[] }[] };
      meta: { purpose: string };
    };
    expect(answer.meta.purpose).toBe('exception_summary');
    expect(answer.draft.points.length).toBeGreaterThan(0);
    const cites = answer.draft.points.flatMap((p) => p.cites);
    expect(cites.every((c) => ['order', 'exception', 'shipment'].includes(c.source.kind))).toBe(
      true,
    );
    expect(cites.some((c) => c.text.includes('"supplier delay"'))).toBe(true);
    // A1: the record's own words reach the model; no id does.
    const sent = JSON.stringify(h.ai.requests.at(-1)!.parts);
    expect(sent).toContain('The kiln batch is late.');
    expect(sent).not.toContain(tileOrder);
    expect(sent).not.toContain(open!.id);
    // A4, A5: a summary that judges is not shown.
    h.ai.answer({
      points: [{ text: 'We recommend cancelling the order.', cites: ['f1'] }],
    });
    expect((await summary(support())).data).toEqual({ draft: null, reason: 'ungrounded' });
    // §3.5: nor one that says whose fault it is or what must be done.
    h.ai.answer({ points: [{ text: 'The supplier is at fault.', cites: ['f1'] }] });
    expect((await summary(support())).data).toEqual({ draft: null, reason: 'ungrounded' });
    // A6, A8: nothing was written, and only staff who read exceptions may ask.
    expect((await exception(support(), open!.id)).data).toEqual(before);
    expect((await summary(sellerTwo())).response.status).toBe(403);
  });

  it('records a failed attempt of the seller’s own delivery, once, until the order is delivered', async () => {
    const { id, checkout } = await ownDelivery();
    const attempt = (outcome: string) =>
      sellerStep(seller(), SELLER, id, 'delivery-attempt', {
        outcome,
        note: 'Nobody at the gate at 11:00.',
      });
    // Nothing was attempted before it left.
    expect(code(await attempt('recipient_unavailable'))).toBe('ORDER_INVALID_STATE');
    await dispatchOwn(id);
    const failed = await attempt('recipient_unavailable');
    expect(failed.response.status, JSON.stringify(failed.error)).toBe(200);
    expect(failed.data!.exceptions).toMatchObject([
      { kind: 'recipient_unavailable', nextStep: 'arrange_redelivery' },
    ]);
    await attempt('recipient_unavailable');
    expect(await troubles()).toEqual([
      expect.objectContaining({ orderId: id, kind: 'recipient_unavailable', expectedDate: null }),
    ]);
    expect(await audits('commerce.seller_order.attempt_failed')).toHaveLength(1);
    expect((await m.order(id)).status).toBe('dispatched');
    expect((await buyerView(buyer(), checkout.id, id)).data!.troubles).toMatchObject([
      { kind: 'recipient_unavailable' },
    ]);
    // Delivered: the trouble ended by itself, closed by the system.
    const done = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
      ...sold(SELLER, id),
      body: { proofPhotoIds: [await m.proof()], receivedBy: 'Asha (site supervisor)' },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    await sweep();
    expect(await exceptions()).toEqual([]);
    const [closed] = await exceptions(support(), { status: 'resolved' });
    expect(closed).toMatchObject({ kind: 'recipient_unavailable', resolution: 'cleared' });
  });

  it('leaves a carrier’s attempts to the carrier', async () => {
    const { tileOrder } = await accepted();
    const res = await sellerStep(seller(), SELLER, tileOrder, 'delivery-attempt', {
      outcome: 'delivery_failed',
      note: 'The driver could not find it.',
    });
    expect(code(res)).toBe('PLATFORM_DELIVERY');
  });
});

describe('an extra charge after the order was placed (F6)', () => {
  const propose = (id: string, amountPaise: string, who: Client = seller(), org = SELLER) =>
    sellerStep(who, org, id, 'extras', {
      kind: 'unloading',
      amountPaise,
      reason: 'Carried to the 3rd floor by hand.',
    });

  it('is owed only once the buyer approves it, and is decided once', async () => {
    const { id, checkout } = await ownDelivery();
    const before = await m.order(id);
    const asked = await propose(id, '50000');
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    const extraId = asked.data!.extras[0]!.id;
    expect(asked.data!.extras).toMatchObject([{ status: 'proposed', amountPaise: '50000' }]);
    expect(await m.events('commerce.seller_order.extra_proposed.v1')).toEqual([
      expect.objectContaining({ orderId: id, extraId, amountPaise: '50000' }),
    ]);
    // Another buyer decides nothing of it; nor does the supplier approve its own charge.
    expect((await decide(otherBuyer(), checkout.id, id, extraId, 'approve')).response.status).toBe(
      404,
    );
    expect((await decide(seller(), checkout.id, id, extraId, 'approve')).response.status).toBe(404);
    const approved = await decide(buyer(), checkout.id, id, extraId, 'approve');
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    expect(approved.data!.extras).toMatchObject([{ id: extraId, status: 'approved' }]);
    // The same answer again is the same; another, or a withdrawal, is too late.
    expect((await decide(buyer(), checkout.id, id, extraId, 'approve')).response.status).toBe(200);
    expect(code(await decide(buyer(), checkout.id, id, extraId, 'decline'))).toBe('EXTRA_DECIDED');
    const withdrawn = await seller().POST(
      '/v1/orgs/{orgId}/seller-orders/{id}/extras/{extraId}/withdraw',
      { params: { path: { orgId: SELLER, id, extraId } } },
    );
    expect(code(withdrawn)).toBe('EXTRA_DECIDED');
    // The agreed charges are untouched: approving records the buyer's consent, no money moves.
    const after = await m.order(id);
    expect([after.amountPaise, after.freightPaise, after.freightGstPaise]).toEqual([
      before.amountPaise,
      before.freightPaise,
      before.freightGstPaise,
    ]);
    expect(await audits('commerce.seller_order.extra_approved')).toHaveLength(1);
  });

  it('is bounded: an accepted order, the supplier’s own, within the limits in force', async () => {
    const set = await m.paidCheckout();
    // Nothing to charge on an order not yet accepted.
    expect(code(await propose(set.tileOrder, '50000'))).toBe('ORDER_INVALID_STATE');
    await m.accept(set.tileOrder);
    expect((await propose(set.tileOrder, '50000', sellerTwo(), SELLER_TWO)).response.status).toBe(
      404,
    );
    expect(code(await propose(set.tileOrder, '2500001'))).toBe('EXTRA_INVALID');
    await setting('commerce.extras.per_order_limit', 2);
    const first = await propose(set.tileOrder, '50000');
    const firstId = first.data!.extras[0]!.id;
    // A withdrawn extra is no longer the buyer's to decide, and still counts towards the limit.
    const withdrawn = await seller().POST(
      '/v1/orgs/{orgId}/seller-orders/{id}/extras/{extraId}/withdraw',
      { params: { path: { orgId: SELLER, id: set.tileOrder, extraId: firstId } } },
    );
    expect(withdrawn.response.status, JSON.stringify(withdrawn.error)).toBe(200);
    const mine = await buyerView(buyer(), set.placed.checkout.id, set.tileOrder);
    expect(mine.data!.extras).toEqual([]);
    expect(
      code(await decide(buyer(), set.placed.checkout.id, set.tileOrder, firstId, 'approve')),
    ).toBe('EXTRA_DECIDED');
    expect((await propose(set.tileOrder, '60000')).response.status).toBe(200);
    expect(code(await propose(set.tileOrder, '70000'))).toBe('EXTRA_LIMIT');
    // An extra of one order is not found through another order of the same checkout.
    const crossed = await decide(
      buyer(),
      set.placed.checkout.id,
      set.adhesiveOrder,
      firstId,
      'approve',
    );
    expect(crossed.response.status).toBe(404);
  });
});

describe('the order exception workspace (F7 to F10)', () => {
  it('opens one exception per kind found, once, and closes those that end by themselves', async () => {
    const { tileOrder, adhesiveOrder } = await m.paidCheckout();
    h.clock.set(new Date('2026-10-14T03:00:00.000Z'));
    await sweep();
    await sweep();
    const due = await exceptions();
    expect(due.map((e) => [e.orderId, e.kind, e.source, e.occurrence]).sort()).toEqual(
      [
        [tileOrder, 'acceptance_due', 'derived', 1],
        [adhesiveOrder, 'acceptance_due', 'derived', 1],
      ].sort(),
    );
    expect(due[0]).toMatchObject({ nextStep: 'call_seller', buyerNotified: false });
    // Inside the warning the supplier has done nothing wrong yet: not a failing.
    expect(due.map((e) => e.sellerFaults)).toEqual([0, 0]);
    // Accepted: nothing left to chase; the system closes them, kept with their history.
    await m.accept(tileOrder);
    await m.accept(adhesiveOrder);
    await sweep();
    expect(await exceptions()).toEqual([]);
    const closed = await exceptions(support(), { status: 'resolved' });
    expect(closed.map((e) => e.resolution)).toEqual(['cleared', 'cleared']);
    const history = await db()
      .select()
      .from(commerceOrderExceptionActions)
      .where(eq(commerceOrderExceptionActions.exceptionId, closed[0]!.id))
      .orderBy(asc(commerceOrderExceptionActions.seq));
    expect(history.map((a) => [a.action, a.actorType])).toEqual([
      ['opened', 'system'],
      ['resolved', 'system'],
    ]);

    // The carrier fails at the site: Ops own it, with the carrier's note; the buyer is told once.
    const shipmentId = await carrier(tileOrder, [
      ['picked_up', '2026-10-15T05:00:00.000Z'],
      ['failed', '2026-10-16T06:30:00.000Z'],
    ]);
    h.clock.set(new Date('2026-10-16T07:00:00.000Z'));
    await sweep();
    await sweep();
    const failed = await exceptions(support(), { kind: 'delivery_failed' });
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      orderId: tileOrder,
      shipmentId,
      note: 'Site locked',
      nextStep: 'call_buyer',
      buyerNotified: true,
    });
    expect(await troubles()).toEqual([
      expect.objectContaining({ orderId: tileOrder, kind: 'delivery_failed' }),
    ]);
  });

  it('gives each one an owner who answers and closes it with evidence; the history is kept', async () => {
    const { tileOrder } = await accepted();
    await delay(tileOrder, '2026-10-19');
    const [open] = await exceptions();
    const id = open!.id;
    // Reading is not managing.
    expect((await opsStep(support(), id, 'take')).response.status).toBe(403);
    const taken = await opsStep(manager(), id, 'take');
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    expect(taken.data!.ownerId).toBe(MANAGER);
    expect(await exceptions(manager(), { owner: 'mine' })).toHaveLength(1);
    expect(await exceptions(manager(), { owner: 'unassigned' })).toEqual([]);
    // Only its owner answers or closes it.
    const body = { nextStep: 'call_buyer', note: 'Calling the site contact about the 19th.' };
    expect(code(await opsStep(admin(), id, 'respond', body))).toBe('NOT_EXCEPTION_OWNER');
    expect(
      code(
        await opsStep(admin(), id, 'resolve', {
          resolution: 'date_agreed',
          evidence: 'Agreed by phone with the buyer.',
        }),
      ),
    ).toBe('NOT_EXCEPTION_OWNER');
    const answered = await opsStep(manager(), id, 'respond', {
      ...body,
      dueAt: new Date(h.clock.now().getTime() + 2 * HOUR).toISOString(),
    });
    expect(answered.data).toMatchObject({ nextStep: 'call_buyer' });
    expect(answered.data!.respondedAt).not.toBeNull();
    // Changing hands needs the reason.
    expect(code(await opsStep(admin(), id, 'take'))).toBe('REASON_REQUIRED');
    const moved = await opsStep(admin(), id, 'take', { reason: 'The owner is on leave.' });
    expect(moved.data!.ownerId).toBe(ADMIN);
    // The system's own resolution is not a person's to give.
    const systems = await opsStep(admin(), id, 'resolve', {
      resolution: 'cleared',
      evidence: 'Agreed by phone with the buyer.',
    });
    expect(systems.response.status).toBeGreaterThanOrEqual(400);
    const closed = await opsStep(admin(), id, 'resolve', {
      resolution: 'date_agreed',
      evidence: 'Buyer agreed to the 19th by phone at 11:40.',
    });
    expect(closed.response.status, JSON.stringify(closed.error)).toBe(200);
    expect(closed.data).toMatchObject({ status: 'resolved', resolution: 'date_agreed' });
    expect(closed.data!.actions.map((a) => a.action)).toEqual([
      'opened',
      'buyer_notified',
      'assigned',
      'responded',
      'reassigned',
      'resolved',
    ]);
    expect(closed.data!.actions[4]).toMatchObject({
      actorId: ADMIN,
      detail: { from: MANAGER, to: ADMIN, reason: 'The owner is on leave.' },
    });
    // Closed is closed; and no line of its history can be rewritten or removed.
    expect(code(await opsStep(admin(), id, 'respond', body))).toBe('EXCEPTION_CLOSED');
    await expect(
      db()
        .update(commerceOrderExceptionActions)
        .set({ action: 'opened' })
        .where(eq(commerceOrderExceptionActions.exceptionId, id)),
    ).rejects.toThrow();
    await expect(
      db()
        .delete(commerceOrderExceptionActions)
        .where(eq(commerceOrderExceptionActions.exceptionId, id)),
    ).rejects.toThrow();
    // A person closed this delay: the same trouble is not opened again by the sweep.
    await sweep();
    expect(await exceptions(support(), { kind: 'supplier_delay' })).toEqual([]);
  });

  it('escalates a missed response once, naming an absent owner, then a missed resolution', async () => {
    const { tileOrder, adhesiveOrder } = await accepted();
    await delay(tileOrder, '2026-10-19');
    await delay(adhesiveOrder, '2026-10-19', sellerTwo(), SELLER_TWO);
    const open = await exceptions();
    const unowned = open.find((e) => e.orderId === tileOrder)!.id;
    const silent = open.find((e) => e.orderId === adhesiveOrder)!.id;
    // One has an owner who never answers; the other nobody at all.
    await opsStep(manager(), silent, 'take');
    const opened = h.clock.now().getTime();
    h.clock.set(new Date(opened + 4 * HOUR - 60_000));
    await sweep();
    expect((await exceptions()).map((e) => e.escalationLevel)).toEqual([0, 0]);
    h.clock.set(new Date(opened + 4 * HOUR + 60_000));
    await sweep();
    await sweep();
    const first = await exceptions(support(), { escalated: 'true' });
    expect(
      Object.fromEntries(first.map((e) => [e.id, [e.escalationLevel, e.escalationReason]])),
    ).toEqual({ [unowned]: [1, 'unassigned'], [silent]: [1, 'no_response'] });
    const escalations = async (id: string) =>
      (await exception(support(), id)).data!.actions.filter((a) => a.action === 'escalated');
    expect(await escalations(unowned)).toHaveLength(1);
    // Answered late, it is not escalated again until its resolve deadline passes unclosed.
    await opsStep(manager(), silent, 'respond', {
      nextStep: 'call_seller',
      note: 'Asked the seller for a firm date.',
    });
    h.clock.set(new Date(opened + 48 * HOUR + 60_000));
    await sweep();
    await sweep();
    const second = await exceptions(support(), { escalated: 'true' });
    expect(second.map((e) => [e.escalationLevel, e.escalationReason])).toEqual([
      [2, 'unresolved'],
      [2, 'unresolved'],
    ]);
    expect((await escalations(silent)).map((a) => a.detail)).toEqual([
      { level: 1, reason: 'no_response' },
      { level: 2, reason: 'unresolved' },
    ]);
    // Escalated ones head the board; anyone who manages may take over, with the reason.
    const moved = await opsStep(admin(), silent, 'take', { reason: 'Escalated to the lead.' });
    expect(moved.data!.ownerId).toBe(ADMIN);
  });

  it('shows a buyer’s notice that could not be delivered', async () => {
    const { tileOrder } = await accepted();
    await delay(tileOrder, '2026-10-19');
    const [open] = await exceptions();
    const [sent] = await db()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'commerce.seller_order.trouble_raised.v1'));
    const failure = (sourceEventId: string, deliveryId: string) =>
      m.commerce().handleEvent({
        type: 'comms.delivery.failed.v1',
        data: {
          notificationId: 'ntf_01M4T000000000000000000001',
          deliveryId,
          templateKey: 'marketplace.order_delayed',
          channel: 'email',
          attempts: 5,
          lastErrorCode: 'bounced',
          sourceEventId,
        },
      } as unknown as KnownEvent);
    // Another message's failure is not this exception's.
    await failure('evt_01M4T000000000000000000009', 'dlv_01M4T000000000000000000009');
    expect((await exceptions())[0]!.noticeFailedAt).toBeNull();
    await failure(sent!.id, 'dlv_01M4T000000000000000000001');
    const seen = await exception(support(), open!.id);
    expect(seen.data!.noticeFailedAt).not.toBeNull();
    expect(seen.data!.actions.at(-1)).toMatchObject({
      action: 'notice_failed',
      actorType: 'system',
      detail: { channel: 'email', errorCode: 'bounced' },
    });
  });

  it('gives Ops an order its supplier declined, and counts a supplier’s failings for review only', async () => {
    const { tileOrder } = await m.paidCheckout();
    const declined = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/decline', {
      ...sold(SELLER, tileOrder),
      body: { reason: 'Out of this shade.' },
    });
    expect(declined.response.status, JSON.stringify(declined.error)).toBe(200);
    await sweep();
    await sweep();
    const open = await exceptions(support(), { kind: 'supplier_cancelled' });
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      orderId: tileOrder,
      nextStep: 'help_buyer_reorder',
      sellerFaults: 1,
      sellerReviewSuggested: false,
    });
    // At the threshold the supplier is marked for a person's review; nothing else changes.
    await setting('ops.exceptions.review_threshold', 1);
    expect((await exceptions(support(), { kind: 'supplier_cancelled' }))[0]).toMatchObject({
      sellerFaults: 1,
      sellerReviewSuggested: true,
    });
    // It stays until a person closes it, and is not opened twice.
    await opsStep(manager(), open[0]!.id, 'take');
    await opsStep(manager(), open[0]!.id, 'resolve', {
      resolution: 'buyer_reordered',
      evidence: 'Buyer ordered the same tile from another seller.',
    });
    await sweep();
    expect(await exceptions(support(), { kind: 'supplier_cancelled' })).toEqual([]);
    expect(
      await db()
        .select()
        .from(commerceOrderExceptions)
        .where(
          and(
            eq(commerceOrderExceptions.orderId, tileOrder),
            eq(commerceOrderExceptions.kind, 'supplier_cancelled'),
          ),
        ),
    ).toHaveLength(1);
  });

  it('is closed to sellers and buyers, and to staff of another city', async () => {
    const { tileOrder } = await accepted();
    await delay(tileOrder, '2026-10-19');
    const [open] = await exceptions();
    for (const who of [seller(), buyer()]) {
      expect(
        (await who.GET('/admin/order-exceptions', { params: { query: {} } })).response.status,
      ).toBe(403);
      expect((await exception(who, open!.id)).response.status).toBe(403);
      expect((await opsStep(who, open!.id, 'take')).response.status).toBe(403);
    }
    // Hyderabad's Ops manage orders, but this one is Bengaluru's: it looks absent to them.
    const hyderabad = h.client('staff-hyderabad');
    expect(await exceptions(hyderabad)).toEqual([]);
    expect((await exception(hyderabad, open!.id)).response.status).toBe(404);
    expect((await opsStep(hyderabad, open!.id, 'take')).response.status).toBe(404);
    expect((await exceptions())[0]!.ownerId).toBeNull();
    // The frozen row is the order's own.
    const rows = await db().select().from(commerceOrderFulfilment);
    expect(rows.map((r) => r.orderId)).toContain(tileOrder);
  });
});
