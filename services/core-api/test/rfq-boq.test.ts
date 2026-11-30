// TD-03 (docs/design/rfqs.md §10; purchasing.md P1, P2): a BOQ's rows asked for in an RFQ, one
// line per product, each row kept through the order; the rows not asked for, with why; the bids
// compared line by line and row by row; a chosen combination's landed cost (goods with GST and the
// freight Logistics quotes for it, shared out in whole paise that add up to what checkout charges);
// validity shown and enforced, and a bid changed since it was compared looked at again; a business's
// RFQ read by its members, ordered for the business by an owner only, and hidden from anyone else.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { materialsOrders } from './schema';
import { commercePersonalData } from '../src/modules/commerce';
import { CUSTOMER, SELLER, SITE } from './commerce-fixtures';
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
});

const WANTED_BY = '2026-11-10';
const VALID_UNTIL = '2026-10-20T00:00:00.000Z';
const DELIVERY_BY = '2026-10-25';
const TILE = 'Grey floor tile TILE-600-GRY';
/** The firm's purchaser (the harness' `trade-purchaser`) and an address of their own. */
const PURCHASER = 'usr_01M4T000000000000000PRCHSR';
const PURCHASER_SITE = 'adr_01M4T000000000000000ADDR02';
const ROWS = [
  { item: TILE, quantity: '12', unit: 'boxes', room: 'Hall' },
  { item: TILE, quantity: '8', unit: 'boxes', room: 'Kitchen' },
  { item: 'Tile adhesive ADH-20', quantity: '10', unit: 'bags', room: 'Hall' },
  { item: 'Mystery cladding stone', quantity: '4', unit: 'pcs', room: 'Porch' },
];

type Client = ReturnType<Harness['client']>;
const buyer = () => m.customer();
const sellerOne = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');
const path = (id: string) => ({ params: { path: { id } } });

async function makeBoq(who: Client = buyer(), extra: Record<string, unknown> = {}) {
  const res = await who.POST('/v1/boqs', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { name: 'Villa C', rows: ROWS, ...extra } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const askFor = (boqId: string, who: Client = buyer(), key = randomUUID(), addressId = SITE) =>
  who.POST('/v1/boqs/{id}/rfq', {
    params: { path: { id: boqId }, header: { 'idempotency-key': key } },
    body: { addressId, wantedBy: WANTED_BY },
  });

const bid = (
  who: 'one' | 'two',
  rfqId: string,
  lines: { lineNo: number; offerId: string; unitPricePaise: string }[],
) =>
  (who === 'one' ? sellerOne() : sellerTwo()).PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
    params: { path: { orgId: who === 'one' ? SELLER : SELLER_TWO, id: rfqId } },
    body: { validUntil: VALID_UNTIL, lines: lines.map((l) => ({ ...l, deliveryBy: DELIVERY_BY })) },
  });

/**
 * The market (the second seller's tiles too), the buyer's BOQ and its RFQ, and both bids. `site` is
 * the asker's own address; `stockTwo` the second seller's tiles as counted.
 */
async function askedAndBid(
  who: Client = buyer(),
  boqExtra: Record<string, unknown> = {},
  { site = SITE, stockTwo = 500 }: { site?: string; stockTwo?: number } = {},
) {
  const set = await m.market();
  const tilesTwo = await m.offer(SELLER_TWO, set.tiles, set.blr2, {
    pricePaise: '95000',
    stock: stockTwo,
  });
  const boq = await makeBoq(who, boqExtra);
  const asked = await askFor(boq.id, who, randomUUID(), site);
  expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
  const rfq = asked.data!.rfq;
  const one = await bid('one', rfq.id, [
    { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000' },
  ]);
  expect(one.response.status, JSON.stringify(one.error)).toBe(200);
  const two = await bid('two', rfq.id, [
    { lineNo: 1, offerId: tilesTwo, unitPricePaise: '88000' },
    { lineNo: 2, offerId: set.adhesiveOffer, unitPricePaise: '38000' },
  ]);
  expect(two.response.status, JSON.stringify(two.error)).toBe(200);
  const { data } = await who.GET('/v1/rfqs/{id}', path(rfq.id));
  const bidOf = (org: string) => data!.bids.find((b) => b.sellerOrgId === org)!;
  return {
    ...set,
    boq,
    asked: asked.data!,
    rfq: data!,
    bidOne: bidOf(SELLER),
    bidTwo: bidOf(SELLER_TWO),
  };
}

const sum = (values: readonly string[]) => values.reduce((a, v) => a + BigInt(v), 0n);

describe('an RFQ from a BOQ’s rows (§10.1)', () => {
  it('asks for one line per product, keeps each row, and says why the rest are not asked for', async () => {
    const set = await m.market();
    const boq = await makeBoq();
    const key = randomUUID();
    const res = await askFor(boq.id, buyer(), key);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const { rfq, skipped, remaining } = res.data!;
    expect(rfq).toMatchObject({ boqId: boq.id, buyerOrgId: null, status: 'open' });
    expect(rfq.lines.map((l) => [l.lineNo, l.variantId, l.quantity, l.sources])).toEqual([
      [
        1,
        set.tiles,
        20,
        [
          { boqId: boq.id, rowNo: 1, quantity: 12 },
          { boqId: boq.id, rowNo: 2, quantity: 8 },
        ],
      ],
      [2, set.adhesive, 10, [{ boqId: boq.id, rowNo: 3, quantity: 10 }]],
    ]);
    expect(skipped).toEqual([{ rowNo: 4, code: 'unmatched' }]);
    expect(remaining).toEqual([]);
    // Asked once per key.
    expect((await askFor(boq.id, buyer(), key)).data?.rfq.id).toBe(rfq.id);

    // The rows are the RFQ's now: the BOQ says so, the cart leaves them, no second RFQ takes them.
    const read = await buyer().GET('/v1/boqs/{id}', path(boq.id));
    expect(read.data?.rows.map((r) => r.progress)).toEqual(['in_rfq', 'in_rfq', 'in_rfq', null]);
    const carted = await buyer().POST('/v1/boqs/{id}/cart', {
      ...path(boq.id),
      body: { city: 'Bengaluru' },
    });
    expect(carted.data).toMatchObject({
      added: [],
      skipped: [
        { rowNo: 1, code: 'in_rfq' },
        { rowNo: 2, code: 'in_rfq' },
        { rowNo: 3, code: 'in_rfq' },
      ],
    });
    const again = await askFor(boq.id);
    expect(again.response.status).toBe(409);
    expect(again.error).toMatchObject({ error: { code: 'NOTHING_TO_ASK' } });

    // Cancelled, the RFQ lets its rows go: they may be asked for again.
    await buyer().POST('/v1/rfqs/{id}/cancel', path(rfq.id));
    expect((await askFor(boq.id)).response.status).toBe(201);
  });

  it('is only for those who may prepare the BOQ', async () => {
    await m.market();
    const boq = await makeBoq();
    expect((await askFor(boq.id, h.client('trade-member'))).response.status).toBe(404);
    expect((await askFor(boq.id, h.client('org-owner'))).response.status).toBe(404);
  });
});

describe('the comparison and the landed cost (§10.2, §10.3)', () => {
  it('compares each line’s bids priced alone, with stock, origin and every BOQ row', async () => {
    const set = await askedAndBid();
    const res = await buyer().GET('/v1/rfqs/{id}/comparison', path(set.rfq.id));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const tiles = res.data!.lines[0]!;
    expect(tiles.options.map((o) => [o.sellerOrgId, o.unitPricePaise, o.taxablePaise])).toEqual([
      [SELLER, '90000', String(90_000n * 20n)],
      [SELLER_TWO, '88000', String(88_000n * 20n)],
    ]);
    for (const o of res.data!.lines.flatMap((l) => l.options)) {
      expect(BigInt(o.gstPaise!)).toBeGreaterThan(0n);
      expect(BigInt(o.goodsPaise!)).toBe(
        BigInt(o.taxablePaise!) + BigInt(o.gstPaise!) + BigInt(o.levyPaise ?? '0'),
      );
      expect(o).toMatchObject({
        availability: 'in_stock',
        originCity: 'Bengaluru',
        expired: false,
        choosable: true,
        problems: [],
      });
      expect(o.stockFreshness).not.toBeNull();
    }
    expect(res.data!.rows.map((r) => [r.rowNo, r.lineNo, r.reason])).toEqual([
      [1, 1, null],
      [2, 1, null],
      [3, 2, null],
      [4, null, 'unmatched'],
    ]);
    // Another buyer sees nothing of it.
    const other = await h.client('org-owner').GET('/v1/rfqs/{id}/comparison', path(set.rfq.id));
    expect(other.response.status).toBe(404);
  });

  it('prices a combination with its freight shared out, then orders it with each row kept', async () => {
    const set = await askedAndBid();
    const choices = [
      { lineNo: 1, bidId: set.bidOne.id },
      { lineNo: 2, bidId: set.bidTwo.id },
    ];
    const quoted = await buyer().POST('/v1/rfqs/{id}/quote', {
      ...path(set.rfq.id),
      body: { choices },
    });
    expect(quoted.response.status, JSON.stringify(quoted.error)).toBe(200);
    const q = quoted.data!;
    expect(q.ready).toBe(true);
    expect(q.consignments.map((c) => [c.sellerOrgId, c.lineNos])).toEqual(
      expect.arrayContaining([
        [SELLER, [1]],
        [SELLER_TWO, [2]],
      ]),
    );
    const totals = q.totals!;
    // Everything adds up in whole paise: lines to the total, rows to their line.
    expect(sum(q.lines.map((l) => l.landedPaise))).toBe(BigInt(totals.totalPaise));
    expect(sum(q.consignments.map((c) => c.freightPaise))).toBe(BigInt(totals.freightPaise));
    expect(sum(q.lines.map((l) => l.freightPaise))).toBe(BigInt(totals.freightPaise));
    for (const l of q.lines) {
      expect(BigInt(l.landedPaise)).toBe(
        BigInt(l.goodsPaise) + BigInt(l.freightPaise) + BigInt(l.freightGstPaise),
      );
      expect(sum(l.rows.map((r) => r.landedPaise))).toBe(BigInt(l.landedPaise));
    }
    expect(q.lines[0]!.rows.map((r) => [r.rowNo, r.quantity])).toEqual([
      [1, 12],
      [2, 8],
    ]);
    expect(q.payPaise).toBe(totals.totalPaise);

    // Ordered at the price compared, with the bids as compared.
    const placed = await buyer().POST('/v1/rfqs/{id}/checkout', {
      params: { path: { id: set.rfq.id }, header: { 'idempotency-key': randomUUID() } },
      body: {
        choices: q.lines.map((l) => ({
          lineNo: l.lineNo,
          bidId: l.bidId,
          bidVersion: l.bidVersion,
        })),
        contact: CONTACT,
        expectedPayPaise: q.payPaise!,
      },
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const orders = await h.service.db
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.checkoutId, placed.data!.checkout.id));
    const tileOrder = orders.find((o) => o.sellerOrgId === SELLER)!;
    expect(tileOrder.lines.map((l) => l.sources)).toEqual([
      [
        { boqId: set.boq.id, rowNo: 1, quantity: 12 },
        { boqId: set.boq.id, rowNo: 2, quantity: 8 },
      ],
    ]);
    await m.pay(placed.data!.checkout);
    const read = await buyer().GET('/v1/boqs/{id}', path(set.boq.id));
    expect(read.data?.rows.map((r) => r.progress)).toEqual(['ordered', 'ordered', 'ordered', null]);
  });

  it('shows an expired bid as expired and refuses it, and looks again at a bid changed since', async () => {
    const set = await askedAndBid();
    // Seller one lowers its price after the buyer compared it.
    const changed = await bid('one', set.rfq.id, [
      { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '87000' },
    ]);
    expect(changed.response.status).toBe(200);
    const stale = await buyer().POST('/v1/rfqs/{id}/checkout', {
      params: { path: { id: set.rfq.id }, header: { 'idempotency-key': randomUUID() } },
      body: {
        choices: [{ lineNo: 1, bidId: set.bidOne.id, bidVersion: set.bidOne.version }],
        contact: CONTACT,
      },
    });
    expect(stale.error).toMatchObject({ error: { code: 'BID_CHANGED' } });

    h.clock.set(new Date('2026-10-20T00:00:01.000Z'));
    const seen = await buyer().GET('/v1/rfqs/{id}/comparison', path(set.rfq.id));
    expect(seen.data!.lines[0]!.options.every((o) => o.expired && !o.choosable)).toBe(true);
    const quoted = await buyer().POST('/v1/rfqs/{id}/quote', {
      ...path(set.rfq.id),
      body: { choices: [{ lineNo: 1, bidId: set.bidTwo.id }] },
    });
    expect(quoted.response.status).toBe(409);
    expect(quoted.error).toMatchObject({ error: { code: 'BID_EXPIRED' } });
  });

  it('refuses a withdrawn bid in the landed cost, and shows it as not to be chosen', async () => {
    const set = await askedAndBid();
    const gone = await sellerTwo().POST('/v1/orgs/{orgId}/rfqs/{id}/bid/withdraw', {
      params: { path: { orgId: SELLER_TWO, id: set.rfq.id } },
    });
    expect(gone.response.status, JSON.stringify(gone.error)).toBe(200);
    const seen = await buyer().GET('/v1/rfqs/{id}/comparison', path(set.rfq.id));
    expect(seen.data!.lines[1]!.options.map((o) => [o.status, o.choosable])).toEqual([
      ['withdrawn', false],
    ]);
    const quoted = await buyer().POST('/v1/rfqs/{id}/quote', {
      ...path(set.rfq.id),
      body: { choices: [{ lineNo: 2, bidId: set.bidTwo.id }] },
    });
    expect(quoted.response.status).toBe(409);
    expect(quoted.error).toMatchObject({ error: { code: 'BID_WITHDRAWN' } });
  });

  it('shows a bid short of stock, and names only that line when the choice cannot be priced', async () => {
    // The second seller counts 5 boxes of tiles; the line asks for 20.
    const set = await askedAndBid(buyer(), {}, { stockTwo: 5 });
    const seen = await buyer().GET('/v1/rfqs/{id}/comparison', path(set.rfq.id));
    const short = seen.data!.lines[0]!.options.find((o) => o.sellerOrgId === SELLER_TWO)!;
    expect(short).toMatchObject({
      availability: 'short',
      choosable: false,
      problems: ['out_of_stock'],
    });
    const quoted = await buyer().POST('/v1/rfqs/{id}/quote', {
      ...path(set.rfq.id),
      body: {
        choices: [
          { lineNo: 1, bidId: set.bidTwo.id },
          { lineNo: 2, bidId: set.bidTwo.id },
        ],
      },
    });
    expect(quoted.response.status, JSON.stringify(quoted.error)).toBe(200);
    expect(quoted.data).toMatchObject({ ready: false, lines: [], totals: null, payPaise: null });
    // The adhesive can be bought: only the tiles' line says why the choice cannot be priced.
    expect(quoted.data!.problems).toEqual([
      { lineNo: 1, bidId: set.bidTwo.id, problems: ['out_of_stock'] },
    ]);
  });
});

/** The firm verified by Network with a trade tier (as boq-owners.test.ts). */
async function verifiedFirm(owner: Client) {
  for (const [tier, discountBps] of [
    ['silver', 300],
    ['gold', 1000],
    ['platinum', 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: { tier, scope: 'default', discountBps, effectiveFrom: h.clock.now().toISOString() },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  await owner.PUT('/v1/orgs/{orgId}/network', {
    params: { path: { orgId: ORG_T } },
    body: DESIGN_FIRM as never,
  });
  await owner.POST('/v1/orgs/{orgId}/network/submit', { params: { path: { orgId: ORG_T } } });
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId: ORG_T } },
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

describe('a business’s RFQ (P1, P2)', () => {
  it('is read by its members, ordered for the business by an owner, and no one else’s', async () => {
    const owner = h.client('trade-owner');
    const purchaser = h.client('trade-purchaser');
    const member = h.client('trade-member');
    const site = await owner.POST('/v1/orgs/{orgId}/procurement-contexts', {
      params: { path: { orgId: ORG_T } },
      body: { name: 'Whitefield villa' },
    });
    const set = await askedAndBid(owner, { orgId: ORG_T, contextId: site.data!.id });
    expect(set.rfq).toMatchObject({
      buyerOrgId: ORG_T,
      procurementContextId: site.data!.id,
      boqId: set.boq.id,
    });

    // Its members read it; those who only read neither cancel it nor ask for more.
    expect((await member.GET('/v1/rfqs/{id}', path(set.rfq.id))).response.status).toBe(200);
    expect((await member.GET('/v1/rfqs/{id}/comparison', path(set.rfq.id))).response.status).toBe(
      200,
    );
    const listed = await member.GET('/v1/rfqs', { params: { query: { orgId: ORG_T } } });
    expect(listed.data?.rfqs.map((r) => r.id)).toEqual([set.rfq.id]);
    expect((await member.POST('/v1/rfqs/{id}/cancel', path(set.rfq.id))).response.status).toBe(404);
    expect((await askFor(set.boq.id, member)).response.status).toBe(404);
    const quote = (who: Client) =>
      who.POST('/v1/rfqs/{id}/quote', {
        ...path(set.rfq.id),
        body: { choices: [{ lineNo: 1, bidId: set.bidOne.id }] },
      });
    expect((await quote(member)).response.status).toBe(200);
    // Another business, and a seller who bid on it, are told there is no such RFQ to compare.
    expect((await quote(h.client('org-owner'))).response.status).toBe(404);
    expect(
      (await sellerOne().GET('/v1/rfqs/{id}/comparison', path(set.rfq.id))).response.status,
    ).toBe(404);
    expect((await quote(sellerOne())).response.status).toBe(404);
    // Not the owner's own RFQ, and nothing for the owner as a person or for another business.
    expect((await owner.GET('/v1/rfqs')).data?.rfqs).toEqual([]);
    expect((await buyer().GET('/v1/rfqs/{id}', path(set.rfq.id))).response.status).toBe(404);
    expect(
      (await h.client('org-owner').GET('/v1/rfqs/{id}', path(set.rfq.id))).response.status,
    ).toBe(404);

    const order = (who: Client) =>
      who.POST('/v1/rfqs/{id}/checkout', {
        params: { path: { id: set.rfq.id }, header: { 'idempotency-key': randomUUID() } },
        body: { choices: [{ lineNo: 1, bidId: set.bidOne.id }], contact: CONTACT },
      });
    // The purchaser prepares, but orders nothing for the business; an unverified firm buys nothing.
    const byPurchaser = await order(purchaser);
    expect(byPurchaser.response.status).toBe(403);
    expect(byPurchaser.error).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect((await order(owner)).error).toMatchObject({ error: { code: 'BUYER_NOT_VERIFIED' } });

    await verifiedFirm(owner);
    const placed = await order(owner);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(placed.data!.checkout.buyer).toMatchObject({ orgId: ORG_T });
    await m.pay(placed.data!.checkout);
    const boq = await member.GET('/v1/boqs/{id}', path(set.boq.id));
    // Bought for the business; the adhesive was not chosen, and the ordered RFQ holds it no more.
    expect(boq.data?.rows.map((r) => r.progress)).toEqual(['ordered', 'ordered', null, null]);

    // The business's RFQ is not the maker's personal data.
    const records = await commercePersonalData({ db: h.service.db, clock: h.clock }).export(
      CUSTOMER,
    );
    expect(records.rfqs).toEqual([]);
  });

  it('is delivered to the address its maker posted it with, when an owner orders what a purchaser made', async () => {
    const owner = h.client('trade-owner');
    const purchaser = h.client('trade-purchaser');
    h.addresses.set(PURCHASER_SITE, {
      id: PURCHASER_SITE,
      ownerId: PURCHASER,
      line1: '7, 2nd Main, Indiranagar',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Site office',
    });
    const set = await askedAndBid(purchaser, { orgId: ORG_T }, { site: PURCHASER_SITE });
    expect(set.rfq).toMatchObject({ buyerOrgId: ORG_T, boqId: set.boq.id });

    await verifiedFirm(owner);
    const placed = await owner.POST('/v1/rfqs/{id}/checkout', {
      params: { path: { id: set.rfq.id }, header: { 'idempotency-key': randomUUID() } },
      body: { choices: [{ lineNo: 1, bidId: set.bidOne.id }], contact: CONTACT },
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    await m.pay(placed.data!.checkout);
    const [order] = placed.data!.checkout.orders;
    // Paid by the owner; the site is the purchaser's address, which is not one of the owner's.
    expect(await m.order(order!.id)).toMatchObject({
      customerId: CUSTOMER,
      addressId: PURCHASER_SITE,
    });
    // The seller accepts: the carrier is booked for that address (409 `SITE_NOT_FOUND` otherwise).
    const accepted = await m.accept(order!.id);
    expect(accepted.shipmentId).toEqual(expect.any(String));
  });
});
