// RFQs for bulk quantities (docs/design/rfqs.md, R2-15): the plan's verify (an RFQ → two sellers
// bid → one bid accepted per line → an order at the bid prices → paid → delivered), an expired
// bid cannot be accepted, a seller sees only its own bid, a lapsed checkout reopens the RFQ, and
// the rules around them: R1's lines, R3's offers, cancel and expiry, idempotent posting.
import { randomUUID } from 'node:crypto';
import type { KnownEvent } from '@platform/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { catalogueVariants, commerceRfqBids, materialsOrders } from './schema';
import { CUSTOMER as CUSTOMER_ID, SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CESS_AFTER, cessInForce } from './levy-fixtures';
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

/** The harness starts on Tuesday 13 October 2026, 11:30 IST; the mock carrier delivers Friday. */
const FRIDAY = '2026-10-16T10:30:00.000Z';
const WANTED_BY = '2026-11-10';
const VALID_UNTIL = '2026-10-20T00:00:00.000Z';
const DELIVERY_BY = '2026-10-25';

const buyer = () => m.customer();
const sellerOne = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');

const skuOf = async (variantId: string) =>
  (
    await h.service.db
      .select({ sku: catalogueVariants.sku })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, variantId))
  )[0]!.sku;

/** The market, the second seller's tiles too, and the buyer's RFQ: 50 boxes and 20 bags. */
async function posted(key = randomUUID()) {
  const set = await m.market();
  const tilesTwo = await m.offer(SELLER_TWO, set.tiles, set.blr2, {
    pricePaise: '95000',
    stock: 500,
  });
  const res = await buyer().POST('/v1/rfqs', {
    params: { header: { 'idempotency-key': key } },
    body: {
      addressId: SITE,
      wantedBy: WANTED_BY,
      note: 'Ground floor, lift available.',
      lines: [
        { sku: await skuOf(set.tiles), quantity: 50, unit: 'boxes' },
        { sku: await skuOf(set.adhesive), quantity: 20, unit: 'bags' },
      ],
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return { ...set, tilesTwo, rfq: res.data!, key };
}

const bid = (
  who: 'one' | 'two',
  rfqId: string,
  lines: { lineNo: number; offerId: string; unitPricePaise: string }[],
  validUntil = VALID_UNTIL,
) =>
  (who === 'one' ? sellerOne() : sellerTwo()).PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
    params: { path: { orgId: who === 'one' ? SELLER : SELLER_TWO, id: rfqId } },
    body: {
      validUntil,
      lines: lines.map((l) => ({ ...l, deliveryBy: DELIVERY_BY })),
    },
  });

/** Seller one bids on the tiles; seller two on both lines, cheaper tiles. */
async function bidOn(set: Awaited<ReturnType<typeof posted>>) {
  const one = await bid('one', set.rfq.id, [
    { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000' },
  ]);
  expect(one.response.status, JSON.stringify(one.error)).toBe(200);
  const two = await bid('two', set.rfq.id, [
    { lineNo: 1, offerId: set.tilesTwo, unitPricePaise: '88000' },
    { lineNo: 2, offerId: set.adhesiveOffer, unitPricePaise: '38000' },
  ]);
  expect(two.response.status, JSON.stringify(two.error)).toBe(200);
  const { data } = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: set.rfq.id } } });
  const byOrg = (org: string) => data!.bids.find((b) => b.sellerOrgId === org)!;
  return { view: data!, bidOne: byOrg(SELLER), bidTwo: byOrg(SELLER_TWO) };
}

const order = (rfqId: string, choices: { lineNo: number; bidId: string }[]) =>
  buyer().POST('/v1/rfqs/{id}/checkout', {
    params: { path: { id: rfqId }, header: { 'idempotency-key': randomUUID() } },
    body: { choices, contact: CONTACT },
  });

describe('the plan’s verify', () => {
  it('RFQ → two sellers bid → one bid per line accepted → order → delivered', async () => {
    const set = await posted();
    expect(set.rfq).toMatchObject({ status: 'open', city: 'Bengaluru', bids: [] });
    expect(set.rfq.lines.map((l) => [l.lineNo, l.quantity, l.variantId])).toEqual([
      [1, 50, set.tiles],
      [2, 20, set.adhesive],
    ]);
    // Both sellers may bid: they see it in their inbox.
    const inbox = await sellerOne().GET('/v1/orgs/{orgId}/rfqs', {
      params: { path: { orgId: SELLER } },
    });
    expect(inbox.data?.rfqs.map((r) => [r.id, r.open, r.bid])).toEqual([[set.rfq.id, true, null]]);

    const { view, bidOne, bidTwo } = await bidOn(set);
    expect(view.bids).toHaveLength(2);
    expect(bidTwo.lines.map((l) => [l.lineNo, l.unitPricePaise, l.linePaise])).toEqual([
      [1, '88000', String(88_000n * 50n)],
      [2, '38000', String(38_000n * 20n)],
    ]);
    expect(await m.events('commerce.rfq.bid_submitted.v1')).toHaveLength(2);

    // The buyer takes seller one's tiles and seller two's adhesive.
    const placed = await order(set.rfq.id, [
      { lineNo: 1, bidId: bidOne.id },
      { lineNo: 2, bidId: bidTwo.id },
    ]);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const orders = await h.service.db
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.checkoutId, placed.data!.checkout.id));
    const bySeller = new Map(orders.map((o) => [o.sellerOrgId, o]));
    // R5: priced at the bids, not the offers' ₹1,000 and ₹400.
    expect(bySeller.get(SELLER)!.lines.map((l) => [l.quantity, l.unitPricePaise])).toEqual([
      [50, '90000'],
    ]);
    expect(bySeller.get(SELLER_TWO)!.lines.map((l) => [l.quantity, l.unitPricePaise])).toEqual([
      [20, '38000'],
    ]);
    const ordering = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: set.rfq.id } } });
    expect(ordering.data).toMatchObject({
      status: 'ordering',
      checkoutId: placed.data!.checkout.id,
    });
    // R6: one checkout at a time.
    expect((await order(set.rfq.id, [{ lineNo: 1, bidId: bidOne.id }])).error?.error.code).toBe(
      'RFQ_NOT_OPEN',
    );

    await m.pay(placed.data!.checkout);
    const ordered = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: set.rfq.id } } });
    expect(ordered.data?.status).toBe('ordered');
    expect(ordered.data?.bids.map((b) => [b.sellerOrgId, b.status]).sort()).toEqual(
      [
        [SELLER, 'accepted'],
        [SELLER_TWO, 'accepted'],
      ].sort(),
    );
    for (const o of orders) await m.accept(o.id);
    await m.carry(FRIDAY);
    for (const o of orders) expect((await m.order(o.id)).status).toBe('delivered');
  });

  it('marks the bids not chosen as lost', async () => {
    const set = await posted();
    const { bidOne, bidTwo } = await bidOn(set);
    const placed = await order(set.rfq.id, [{ lineNo: 1, bidId: bidTwo.id }]);
    await m.pay(placed.data!.checkout);
    const statusOf = async (id: string) =>
      (await h.service.db.select().from(commerceRfqBids).where(eq(commerceRfqBids.id, id)))[0]!
        .status;
    expect([await statusOf(bidOne.id), await statusOf(bidTwo.id)]).toEqual(['lost', 'accepted']);
  });
});

describe('bids', () => {
  it('cannot accept an expired bid', async () => {
    const set = await posted();
    const { bidOne } = await bidOn(set);
    h.clock.set(new Date('2026-10-20T00:00:01.000Z'));
    const res = await order(set.rfq.id, [{ lineNo: 1, bidId: bidOne.id }]);
    expect(res.error?.error.code).toBe('BID_EXPIRED');
    const view = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: set.rfq.id } } });
    expect(view.data?.bids.every((b) => b.expired)).toBe(true);
  });

  it('cannot accept a withdrawn bid', async () => {
    const set = await posted();
    const { bidOne } = await bidOn(set);
    const withdrawn = await sellerOne().POST('/v1/orgs/{orgId}/rfqs/{id}/bid/withdraw', {
      params: { path: { orgId: SELLER, id: set.rfq.id } },
    });
    expect(withdrawn.data?.bid?.status).toBe('withdrawn');
    expect((await order(set.rfq.id, [{ lineNo: 1, bidId: bidOne.id }])).error?.error.code).toBe(
      'BID_WITHDRAWN',
    );
  });

  it('refuses an order when a chosen bid changed between pricing and the commit', async () => {
    const set = await posted();
    const { bidOne } = await bidOn(set);
    const rfqs = coreModules(h.deps).commerce.rfqs;
    const actor = { type: 'user' as const, id: CUSTOMER_ID };
    const prepared = await rfqs.prepareCheckout(
      { access: { customerId: actor.id, org: null }, place: false },
      set.rfq.id,
      { choices: [{ lineNo: 1, bidId: bidOne.id }], contact: CONTACT },
      actor,
    );
    await bid('one', set.rfq.id, [{ lineNo: 1, offerId: set.tileOffer, unitPricePaise: '99000' }]);
    await expect(
      h.service.db.transaction((tx) => rfqs.commitCheckout(tx as never, prepared, actor)),
    ).rejects.toMatchObject({ code: 'BID_CHANGED' });
    await coreModules(h.deps).commerce.checkouts.abandon(prepared.checkout);
  });

  it('shows a seller only its own bid', async () => {
    const set = await posted();
    await bidOn(set);
    const seen = await sellerTwo().GET('/v1/orgs/{orgId}/rfqs/{id}', {
      params: { path: { orgId: SELLER_TWO, id: set.rfq.id } },
    });
    expect(seen.data?.bid?.sellerOrgId).toBe(SELLER_TWO);
    expect(JSON.stringify(seen.data)).not.toContain(SELLER);
    // Never the buyer's address.
    expect(JSON.stringify(seen.data)).not.toContain(SITE);
    // Another seller's org cannot be read as one's own.
    const other = await sellerTwo().GET('/v1/orgs/{orgId}/rfqs/{id}', {
      params: { path: { orgId: SELLER, id: set.rfq.id } },
    });
    expect(other.response.status).toBe(403);
  });

  it('refuses a bid with another seller’s offer, or one not of the line’s variant', async () => {
    const set = await posted();
    const res = await bid('one', set.rfq.id, [
      { lineNo: 1, offerId: set.tilesTwo, unitPricePaise: '90000' },
      { lineNo: 2, offerId: set.tileOffer, unitPricePaise: '30000' },
    ]);
    expect(res.error?.error.code).toBe('BID_INVALID');
    expect((res.error?.error.details as { problems: unknown[] }).problems).toEqual([
      { lineNo: 1, problem: 'offer_unavailable' },
      { lineNo: 2, problem: 'offer_mismatch' },
    ]);
  });

  it('refuses a bid above the offer’s MRP, and tells the buyer only of real changes', async () => {
    const set = await posted();
    // The tiles' MRP is ₹1,180 a box with GST: ₹1,000 before 18% GST at most.
    await m.offer(SELLER, set.tiles, set.blr1, {
      pricePaise: '100000',
      mrpPaise: '118000',
      stock: 60,
    });
    const above = await bid('one', set.rfq.id, [
      { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '100001' },
    ]);
    expect((above.error?.error.details as { problems: unknown[] }).problems).toEqual([
      { lineNo: 1, problem: 'price_above_mrp' },
    ]);
    const lines = [{ lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000' }];
    await bid('one', set.rfq.id, lines);
    await bid('one', set.rfq.id, lines);
    expect(await m.events('commerce.rfq.bid_submitted.v1')).toHaveLength(1);
  });

  it('holds a bid to the MRP with GST and the levies in force on the offer’s unit (R3-16)', async () => {
    const set = await posted();
    await m.offer(SELLER, set.tiles, set.blr1, {
      pricePaise: '90000',
      mrpPaise: '118000',
      stock: 60,
    });
    await cessInForce(h);
    // Before the cess's date ₹1,000 a box is ₹1,180 with GST: at the MRP, as before.
    const at = [{ lineNo: 1, offerId: set.tileOffer, unitPricePaise: '100000' }];
    expect((await bid('one', set.rfq.id, at)).response.status).toBe(200);
    // From it a box also bears 1% cess and ₹5: ₹1,195, above the MRP of ₹1,180.
    h.clock.set(CESS_AFTER);
    const above = await bid('one', set.rfq.id, at);
    expect((above.error?.error.details as { problems: unknown[] }).problems).toEqual([
      { lineNo: 1, problem: 'price_above_mrp' },
    ]);
    // ₹980: ₹176.40 GST, ₹9.80 + ₹5 cess, ₹1,171.20 in all, within it.
    const within = await bid('one', set.rfq.id, [
      { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '98000' },
    ]);
    expect(within.response.status, JSON.stringify(within.error)).toBe(200);
  });

  it('shows a closed RFQ only to the sellers that bid on it', async () => {
    const set = await posted();
    await bid('one', set.rfq.id, [{ lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000' }]);
    await buyer().POST('/v1/rfqs/{id}/cancel', { params: { path: { id: set.rfq.id } } });
    const bidder = await sellerOne().GET('/v1/orgs/{orgId}/rfqs/{id}', {
      params: { path: { orgId: SELLER, id: set.rfq.id } },
    });
    expect(bidder.data?.status).toBe('cancelled');
    const never = await sellerTwo().GET('/v1/orgs/{orgId}/rfqs/{id}', {
      params: { path: { orgId: SELLER_TWO, id: set.rfq.id } },
    });
    expect(never.response.status).toBe(404);
  });

  it('replaces a seller’s bid, one per seller', async () => {
    const set = await posted();
    await bidOn(set);
    await bid('one', set.rfq.id, [{ lineNo: 1, offerId: set.tileOffer, unitPricePaise: '87000' }]);
    const { data } = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: set.rfq.id } } });
    expect(data?.bids).toHaveLength(2);
    expect(data?.bids.find((b) => b.sellerOrgId === SELLER)?.lines[0]?.unitPricePaise).toBe(
      '87000',
    );
  });
});

describe('the RFQ', () => {
  it('opens again when its checkout lapses unpaid', async () => {
    const set = await posted();
    const { bidOne } = await bidOn(set);
    const placed = await order(set.rfq.id, [{ lineNo: 1, bidId: bidOne.id }]);
    const [row] = await h.service.db
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.checkoutId, placed.data!.checkout.id));
    await coreModules(h.deps).commerce.handleEvent({
      type: 'payments.intent.expired.v1',
      data: { intentId: row!.intentId, holdId: row!.holdId, purpose: 'order', purposeRef: row!.id },
    } as unknown as KnownEvent);
    const { data } = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: set.rfq.id } } });
    expect(data).toMatchObject({ status: 'open', checkoutId: null });
    const again = await order(set.rfq.id, [{ lineNo: 1, bidId: bidOne.id }]);
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
  });

  it('is posted once per key, and refuses unknown SKUs and empty lines', async () => {
    const set = await posted();
    const replay = await buyer().POST('/v1/rfqs', {
      params: { header: { 'idempotency-key': set.key } },
      body: {
        addressId: SITE,
        wantedBy: WANTED_BY,
        note: 'Ground floor, lift available.',
        lines: [
          { sku: await skuOf(set.tiles), quantity: 50, unit: 'boxes' },
          { sku: await skuOf(set.adhesive), quantity: 20, unit: 'bags' },
        ],
      },
    });
    expect(replay.data?.id).toBe(set.rfq.id);
    const unknown = await buyer().POST('/v1/rfqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, wantedBy: WANTED_BY, lines: [{ sku: 'NOPE-1', quantity: 5 }] },
    });
    expect(unknown.error?.error.code).toBe('SKU_UNKNOWN');
    const neither = await buyer().POST('/v1/rfqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, wantedBy: WANTED_BY, lines: [{ quantity: 5 }] },
    });
    expect(neither.error?.error.code).toBe('RFQ_INVALID');
  });

  it('takes a described line answered with an offer in its category', async () => {
    const set = await posted();
    const res = await buyer().POST('/v1/rfqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        addressId: SITE,
        wantedBy: WANTED_BY,
        lines: [
          {
            description: 'Grey vitrified floor tiles, 600 mm',
            categoryId: set.tilesId,
            quantity: 40,
          },
        ],
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const ok = await bid('one', res.data!.id, [
      { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '91000' },
    ]);
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);
  });

  it('is cancelled by the buyer, and expires at its closing; bids end with it', async () => {
    const set = await posted();
    await bidOn(set);
    const cancelled = await buyer().POST('/v1/rfqs/{id}/cancel', {
      params: { path: { id: set.rfq.id } },
    });
    expect(cancelled.data?.status).toBe('cancelled');
    expect(cancelled.data?.bids.every((b) => b.status === 'expired')).toBe(true);

    const next = await buyer().POST('/v1/rfqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        addressId: SITE,
        wantedBy: WANTED_BY,
        lines: [{ sku: await skuOf(set.tiles), quantity: 10 }],
      },
    });
    h.clock.set(new Date(Date.parse(next.data!.closesAt) + 1000));
    await coreModules(h.deps).commerce.sweep();
    const late = await buyer().GET('/v1/rfqs/{id}', { params: { path: { id: next.data!.id } } });
    expect(late.data?.status).toBe('expired');
    const refused = await bid('one', next.data!.id, [
      { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000' },
    ]);
    expect(refused.error?.error.code).toBe('RFQ_NOT_OPEN');
  });

  it('shows Ops every RFQ with its bids', async () => {
    const set = await posted();
    await bidOn(set);
    const res = await m.admin().GET('/admin/rfqs', { params: { query: { status: 'open' } } });
    expect(res.data?.rfqs.map((r) => [r.id, r.bids.length])).toEqual([[set.rfq.id, 2]]);
  });
});
