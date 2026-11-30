// Seller analytics (docs/design/seller-analytics.md §8): a test week of the storefront's reports
// and real checkouts for two sellers (paid, accepted, delivered late by the seller, a return
// refunding, one cancelled unaccepted, a checkout refused for want of stock); each figure equals
// what the week's orders and reports hold, one seller never sees the other's (A1), members see
// counts but not money (A2), and only the storefront's service may report (A3).
import { randomUUID } from 'node:crypto';
import { istDate } from '@platform/kernel';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  catalogueVariants,
  commerceCheckouts,
  commerceLocations,
  commercePriceItems,
  commerceStockoutMisses,
  materialsOrderClaims,
  materialsOrders,
} from './schema';
import { SITE, SELLER } from './commerce-fixtures';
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
});

const WEEK = { from: '2026-10-09', to: '2026-10-15' };
const web = () => h.client('svc-web');
const books = () => h.client('seller-books');

type Signal = Record<string, unknown>;
async function report(...signals: Signal[]) {
  const res = await web().POST('/internal/storefront/signals', {
    body: { signals } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(202);
  return res.data!.counted;
}

async function productOf(variantId: string) {
  const [row] = await h.service.db
    .select({ productId: catalogueVariants.productId })
    .from(catalogueVariants)
    .where(eq(catalogueVariants.id, variantId));
  return row!.productId;
}

async function placeAndPay(lines: [string, number, string?][]) {
  for (const [variantId, quantity, offerId] of lines) {
    await m.addToCart(variantId, quantity, offerId);
  }
  const { checkout } = await m.checkOut();
  await m.pay(checkout);
  return checkout;
}

/**
 * The week: Tuesday 13 October, shoppers see and cart both sellers' goods; one checkout buys
 * tiles from the anchor seller (BLR-1) and adhesive from the second, both accepted at once; a
 * second buys 4 boxes the anchor seller delivers itself, promised for the 14th. Wednesday, 3 more
 * boxes are bought and never accepted, a shopper is refused 100 boxes twice, and a page shows
 * 100 boxes. Thursday the seller delivers a day late, 2 boxes come back for a refund, and the
 * unaccepted order is cancelled. Friday the carrier delivers the first tiles, 2 boxes arrive
 * broken, and Ops accept the claim (its refund waits for Finance).
 */
async function week() {
  const set = await m.market();
  const tiles = await productOf(set.tiles);
  const adhesive = await productOf(set.adhesive);
  // The page shows a located offer first; at 100 boxes, the anchor seller's city-wide price.
  const viewed = (variantId: string, shownOfferId: string, quantity = 1) => ({
    kind: 'viewed',
    variantId,
    quantity,
    city: 'Bengaluru',
    shownOfferId,
  });
  const [cityWide] = await h.service.db
    .select({ id: commercePriceItems.id })
    .from(commercePriceItems)
    .where(
      and(
        eq(commercePriceItems.sellerOrgId, SELLER),
        eq(commercePriceItems.variantId, set.tiles),
        isNull(commercePriceItems.locationId),
      ),
    );
  expect(
    await report(
      { kind: 'listed', productIds: [tiles, adhesive, tiles], search: false },
      { kind: 'listed', productIds: [tiles], search: true },
      viewed(set.tiles, set.tileOffer),
      viewed(set.tiles, set.tileOffer),
      viewed(set.adhesive, set.adhesiveOffer),
      { kind: 'carted', variantId: set.tiles, offerId: set.tileOffer, quantity: 10 },
      { kind: 'carted', variantId: set.adhesive, offerId: set.adhesiveOffer, quantity: 5 },
    ),
  ).toBe(8);

  const first = await placeAndPay([
    [set.tiles, 10, set.tileOffer],
    [set.adhesive, 5, set.adhesiveOffer],
  ]);
  for (const o of first.orders) await m.accept(o.id);
  const sellers = await Promise.all(
    first.orders.map(async (o) => (await m.order(o.id)).sellerOrgId),
  );
  const tileOrder = first.orders[sellers.indexOf(SELLER)]!.id;

  // The anchor seller's city-wide price: it delivers itself, by the 14th.
  const own = await placeAndPay([[set.tiles, 4]]);
  const ownId = own.orders[0]!.id;
  const path = { params: { path: { orgId: SELLER, id: ownId } } };
  const accepted = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    ...path,
    body: { promisedDate: '2026-10-14' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);

  h.clock.set(new Date('2026-10-14T06:00:00.000Z'));
  const late = await placeAndPay([[set.tiles, 3, set.tileOffer]]);
  const unaccepted = late.orders[0]!.id;
  await m.addToCart(set.tiles, 100, set.tileOffer);
  for (let i = 0; i < 2; i += 1) {
    const refused = await m.customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT },
    });
    expect(refused.error?.error.code).toBe('CART_INVALID');
  }
  await m.customer().DELETE('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: set.tiles } },
  });
  expect(await report(viewed(set.tiles, cityWide!.id, 100))).toBe(1);
  const sent = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    ...path,
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.data?.status).toBe('dispatched');

  h.clock.set(new Date('2026-10-15T07:00:00.000Z'));
  const done = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
    ...path,
    body: { proofPhotoIds: [await m.proof()], receivedBy: 'Asha (site supervisor)' },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  const back = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
    params: { path: { id: own.id, orderId: ownId } },
    body: {
      reason: 'wrong_item',
      description: 'Two boxes are the wrong shade of grey.',
      photoIds: [await m.sitePhoto()],
      lines: [{ lineNo: 1, quantity: 2 }],
      outcome: 'refund',
    } as never,
  });
  expect(back.response.status, JSON.stringify(back.error)).toBe(200);
  const got = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', path);
  expect(got.data?.return?.status).toBe('refunding');
  await m.commerce().sweep();
  expect(await m.order(unaccepted)).toMatchObject({ cancelledBy: 'system', confirmedAt: null });

  // Friday: the carrier delivers the first tiles; 2 boxes are broken and Ops accept the claim.
  await m.carry('2026-10-16T10:30:00.000Z');
  expect((await m.order(tileOrder)).status).toBe('delivered');
  const claimed = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/claim', {
    params: { path: { id: first.id, orderId: tileOrder } },
    body: {
      description: 'Two boxes arrived cracked at the corners.',
      photoIds: [await m.sitePhoto()],
      lines: [{ lineNo: 1, quantity: 2 }],
    },
  });
  expect(claimed.response.status, JSON.stringify(claimed.error)).toBe(200);
  const resolved = await m.admin().POST('/admin/seller-orders/{id}/claim/resolve', {
    params: { path: { id: tileOrder } },
    body: { outcome: 'refund', note: 'The photos show two cracked boxes.' },
  });
  expect(resolved.response.status, JSON.stringify(resolved.error)).toBe(200);
  const [claim] = await h.service.db
    .select()
    .from(materialsOrderClaims)
    .where(eq(materialsOrderClaims.orderId, tileOrder));
  expect(claim).toMatchObject({ status: 'accepted', refundPaise: 236000n });
  return { set, tiles, adhesive, unaccepted };
}

const overview = (client: ReturnType<Harness['client']>, orgId: string, query = WEEK) =>
  client.GET('/v1/orgs/{orgId}/insights', { params: { path: { orgId }, query } });
const salesOf = (client: ReturnType<Harness['client']>, orgId: string, query = WEEK) =>
  client.GET('/v1/orgs/{orgId}/insights/sales', { params: { path: { orgId }, query } });

describe('a seller’s week', () => {
  it('matches the week’s orders and the storefront’s reports, figure by figure', async () => {
    const w = await week();
    const res = await overview(books(), SELLER);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const o = res.data!;
    expect(o.period).toEqual(WEEK);

    // The orders, read back from the rows themselves (A4).
    const rows = await h.service.db
      .select({ order: materialsOrders, paidAt: commerceCheckouts.paidAt })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(and(eq(materialsOrders.sellerOrgId, SELLER), eq(materialsOrders.kind, 'marketplace')));
    expect(rows).toHaveLength(3);
    const units = rows.reduce(
      (acc, r) => acc + r.order.lines.reduce((u, l) => u + l.quantity, 0),
      0,
    );
    expect(o.totals).toMatchObject({
      orders: rows.length,
      units,
      cancelled: 1,
      returns: 1,
      returnedUnits: 2,
    });
    expect(units).toBe(17);

    // The storefront's reports: listings, searches and views of the products it sells.
    expect(o.totals).toMatchObject({
      listed: 2,
      searched: 1,
      viewed: 4,
      // Every tile page showed one of its offers first; the adhesive page showed the other's.
      shown: 3,
      carted: 1,
      cartedUnits: 10,
      stockoutViews: 1,
      refusedShoppers: 1,
      refusedUnits: 100,
      conversionBps: 10_000,
    });
    const tileRow = o.products.find((p) => p.productId === w.tiles)!;
    expect(tileRow).toMatchObject({
      listed: 1,
      searched: 1,
      viewed: 3,
      shown: 3,
      carted: 1,
      orders: 3,
      units: 17,
      cancelled: 1,
      returns: 1,
      returnedUnits: 2,
      stockoutViews: 1,
    });
    // Its adhesive is offered too, but the week's adhesive went to the other seller.
    expect(o.products.find((p) => p.productId === w.adhesive)).toMatchObject({
      viewed: 1,
      shown: 0,
      orders: 0,
    });

    expect(o.days.map((d) => d.day)).toEqual([
      '2026-10-09',
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
    ]);
    expect(o.days.find((d) => d.day === '2026-10-13')).toMatchObject({
      viewed: 3,
      shown: 2,
      carted: 1,
      orders: 2,
      units: 14,
    });
    expect(o.days.find((d) => d.day === '2026-10-14')).toMatchObject({
      viewed: 1,
      shown: 1,
      orders: 1,
      units: 3,
    });
    expect(o.areas).toEqual([{ stateCode: '29', city: 'Bengaluru', orders: 3, units: 17 }]);
    // Acceptance: two accepted at once, one never (an order cannot be accepted late). Delivery:
    // as the rows hold it, the seller's own a day late, the carrier's against its promise.
    const deliveredRows = rows.filter((r) => r.order.deliveredAt && r.order.promisedDate);
    const onTime = deliveredRows.filter(
      (r) => istDate(r.order.deliveredAt!) <= r.order.promisedDate!,
    ).length;
    expect(deliveredRows).toHaveLength(2);
    expect(o.fulfilment).toEqual({
      acceptDue: 3,
      accepted: 2,
      acceptedOnTime: 2,
      acceptedOnTimeBps: 6667,
      delivered: 2,
      deliveredPromised: 2,
      deliveredOnTime: onTime,
      deliveredOnTimeBps: Math.round((onTime * 10_000) / 2),
      cancelledUnaccepted: 1,
      cancelledBySeller: 0,
      cancelledByCustomer: 0,
    });
    expect(o.lostSales).toEqual([
      expect.objectContaining({
        offerId: w.set.tileOffer,
        productId: w.tiles,
        stockoutViews: 1,
        refusedShoppers: 1,
        refusedUnits: 100,
        availableNow: 50,
      }),
    ]);
    // Q4: the adhesive against the other seller's ₹400; the tiles alone in Bengaluru.
    const adhesivePrice = o.prices.find((p) => p.productId === w.adhesive)!;
    expect(adhesivePrice).toMatchObject({ lowestOtherPaise: '40000', otherSellers: 1 });
    expect(adhesivePrice.cheapest).toBe(BigInt(adhesivePrice.pricePaise) <= 40000n);
    for (const tile of o.prices.filter((p) => p.productId === w.tiles)) {
      expect(tile).toMatchObject({ otherSellers: 0, cheapest: true, lowestOtherPaise: null });
    }

    // The money, for owners: gross is what the orders came to; net less cancelled and refunded
    // (the return refunding and the claim accepted: both under way).
    const money = await salesOf(books(), SELLER);
    expect(money.response.status, JSON.stringify(money.error)).toBe(200);
    const gross = rows.reduce((acc, r) => acc + r.order.amountPaise, 0n);
    const cancelled = rows
      .filter((r) => r.order.id === w.unaccepted)
      .reduce((acc, r) => acc + r.order.amountPaise, 0n);
    expect(money.data!.totals).toEqual({
      grossPaise: gross.toString(),
      cancelledPaise: cancelled.toString(),
      refundedPaise: '472000',
      netPaise: (gross - cancelled - 472000n).toString(),
      lostPaise: '10000000',
    });
    expect(gross).toBe(2_006_000n);
    expect(money.data!.days.find((d) => d.day === '2026-10-14')).toEqual({
      day: '2026-10-14',
      grossPaise: '354000',
      netPaise: '0',
    });
    expect(money.data!.products).toEqual([
      {
        productId: w.tiles,
        title: tileRow.title,
        grossPaise: '2006000',
        netPaise: '1180000',
      },
    ]);
    expect(money.data!.areas).toEqual([
      { stateCode: '29', city: 'Bengaluru', grossPaise: '2006000' },
    ]);
  });

  it('never shows one seller the other’s figures (A1)', async () => {
    const w = await week();
    const two = (await overview(h.client('seller-two-books'), SELLER_TWO)).data!;
    expect(two.totals).toMatchObject({
      orders: 1,
      units: 5,
      shown: 1,
      carted: 1,
      cartedUnits: 5,
      refusedShoppers: 0,
      stockoutViews: 0,
    });
    // The tiles are not its products: none of the anchor seller's rows reach it.
    expect(two.products.map((p) => p.productId)).toEqual([w.adhesive]);
    expect(two.lostSales).toEqual([]);
    expect(two.prices.map((p) => p.offerId)).toEqual([w.set.adhesiveOffer]);
    const money = (await salesOf(h.client('seller-two-books'), SELLER_TWO)).data!;
    const [adhesiveOrder] = await h.service.db
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.sellerOrgId, SELLER_TWO));
    expect(money.totals.grossPaise).toBe(adhesiveOrder!.amountPaise.toString());
    // Asking for the other organisation is refused, whatever the permissions.
    expect((await overview(h.client('seller-two-books'), SELLER)).response.status).toBe(403);
    expect((await salesOf(books(), SELLER_TWO)).response.status).toBe(403);
  });
});

describe('who may read and report', () => {
  it('shows members the counts but not the money (A2)', async () => {
    const member = h.client('seller-member');
    const today = { from: '2026-10-13', to: '2026-10-13' };
    expect((await overview(member, SELLER, today)).response.status).toBe(200);
    expect((await salesOf(member, SELLER, today)).response.status).toBe(403);
  });

  it('takes reports from the storefront’s service only (A3)', async () => {
    const set = await m.market();
    const body = {
      signals: [{ kind: 'listed', productIds: [await productOf(set.tiles)], search: true }],
    } as never;
    for (const who of ['seller-owner', 'household-owner', 'staff-ops'] as const) {
      const res = await h.client(who).POST('/internal/storefront/signals', { body });
      expect(res.response.status).toBe(403);
    }
    // An unknown product or variant, or an offer of another variant, counts nothing.
    const unknown = (prefix: string) => `${prefix}_${'9'.repeat(26)}`;
    expect(
      await report(
        { kind: 'listed', productIds: [unknown('prd')], search: false },
        {
          kind: 'viewed',
          variantId: unknown('var'),
          quantity: 1,
          city: 'Bengaluru',
          shownOfferId: null,
        },
        { kind: 'carted', variantId: set.tiles, offerId: set.adhesiveOffer, quantity: 1 },
      ),
    ).toBe(0);
    let o = (await overview(books(), SELLER, { from: '2026-10-13', to: '2026-10-13' })).data!;
    expect(o.totals).toMatchObject({ listed: 0, viewed: 0, shown: 0, carted: 0 });
    // A view of a bulk quantity counts; the other variant's offer it names is not "shown".
    expect(
      await report({
        kind: 'viewed',
        variantId: set.tiles,
        quantity: 100_000,
        city: 'Bengaluru',
        shownOfferId: set.adhesiveOffer,
      }),
    ).toBe(1);
    o = (await overview(books(), SELLER, { from: '2026-10-13', to: '2026-10-13' })).data!;
    expect(o.totals).toMatchObject({ viewed: 1, shown: 0, stockoutViews: 1 });
    const two = await overview(h.client('seller-two-books'), SELLER_TWO, {
      from: '2026-10-13',
      to: '2026-10-13',
    });
    expect(two.data!.totals.carted).toBe(0);
  });

  it('compares prices only with offers shoppers can see (Q4)', async () => {
    const set = await m.market();
    const adhesivePrice = async () =>
      (await overview(books(), SELLER, { from: '2026-10-13', to: '2026-10-13' })).data!.prices.find(
        (p) => p.sku === 'ADH-20',
      );
    expect(await adhesivePrice()).toMatchObject({ otherSellers: 1, lowestOtherPaise: '40000' });
    // The second seller's location closes: its price is no longer on the product page.
    await h.service.db
      .update(commerceLocations)
      .set({ status: 'closed' })
      .where(eq(commerceLocations.id, set.blr2));
    expect(await adhesivePrice()).toMatchObject({
      otherSellers: 0,
      lowestOtherPaise: null,
      cheapest: true,
    });
  });

  it('counts a refused shopper once per offer and day, keeping the most units', async () => {
    const set = await m.market();
    for (const quantity of [70, 90, 80]) {
      await m.addToCart(set.tiles, quantity, set.tileOffer);
      const res = await m.customer().POST('/v1/checkouts', {
        params: { header: { 'idempotency-key': randomUUID() } },
        body: { addressId: SITE, contact: CONTACT },
      });
      expect(res.error?.error.code).toBe('CART_INVALID');
    }
    const rows = await h.service.db
      .select()
      .from(commerceStockoutMisses)
      .where(inArray(commerceStockoutMisses.offerId, [set.tileOffer]));
    expect(rows).toEqual([expect.objectContaining({ sellerOrgId: SELLER, units: 90 })]);
  });
});

describe('the period (A6)', () => {
  it('defaults to the week ending today and refuses what it cannot answer', async () => {
    const plain = await books().GET('/v1/orgs/{orgId}/insights', {
      params: { path: { orgId: SELLER } },
    });
    expect(plain.data!.period).toEqual({ from: '2026-10-07', to: '2026-10-13' });
    for (const query of [
      { from: '2026-07-01', to: '2026-10-13' },
      { from: '2026-10-10', to: '2026-10-14' },
      { from: '2026-10-12', to: '2026-10-11' },
    ]) {
      const res = await overview(books(), SELLER, query);
      expect(res.response.status, JSON.stringify(query)).toBe(422);
      expect(res.error?.error.code).toBe('PERIOD_INVALID');
    }
    // A day that is not a date is refused by the schema.
    expect(
      (await overview(books(), SELLER, { from: '2026-02-30', to: '2026-03-02' })).response.status,
    ).toBe(400);
    const quarter = await overview(books(), SELLER, { from: '2026-07-14', to: '2026-10-13' });
    expect(quarter.data!.days).toHaveLength(92);
  });
});
