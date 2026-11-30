// Whole-BOQ supplier ranking (docs/design/boq-ranking.md; TD-29): every seller for every
// line of a BOQ, priced as the cart prices the line (a seller's price level included), with freight
// to the site, the promise and the score; a seller who cannot supply left out with its reason; rows
// not matched listed with their state; a need-by date making a slow seller late, and excluded with
// the switch; the choice per line, or one seller for all, into the cart from those offers; another
// person's BOQ absent; the switch.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceCartBuyers, configValues } from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';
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
  m.reset();
  await h.service.db.delete(commerceCartBuyers);
});

type Client = ReturnType<Harness['client']>;
const buyer = () => h.client('household-owner');
const firm = () => h.client('trade-owner');
const path = (id: string) => ({ params: { path: { id } } });
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

type Candidate = {
  offerId: string;
  sellerOrgId: string;
  locationId: string | null;
  priceBasis: { kind: string; name: string | null; discountBps: number };
  goodsPaise: string;
  freightPaise: string;
  freightEstimated: boolean;
  landedPaise: string;
  promisedDate: string;
  onTime: boolean | null;
  score: number;
};
type Line = {
  variantId: string | null;
  rowNos: number[];
  quantity: number;
  needBy: string | null;
  state: string;
  ranked: Candidate[];
  excluded: { offerId: string; sellerOrgId: string; reasons: string[] }[];
};
type Ranking = {
  lines: Line[];
  sellers: { sellerOrgId: string; lines: number; coversAll: boolean }[];
  weights: Record<string, number>;
};

const TILE_ROW = { item: 'Grey floor tile TILE-600-GRY', quantity: '10', unit: 'boxes' };
const GLUE_ROW = { item: 'Tile adhesive ADH-20', quantity: '5', unit: 'bags' };
const MYSTERY_ROW = { item: 'Hand-carved jali screen', quantity: '2', unit: 'nos' };

async function boqOf(who: Client, rows: unknown[], body: Record<string, unknown> = {}) {
  const res = await who.POST('/v1/boqs', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { name: 'Villa C', rows, ...body } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const rank = async (boqId: string, who: Client = buyer()) => {
  const res = await who.GET('/v1/boqs/{id}/ranking', {
    params: { path: { id: boqId }, query: { addressId: SITE } },
  } as never);
  return res as unknown as { response: Response; error?: unknown; data?: Ranking };
};
const ranked = async (boqId: string, who: Client = buyer()) => {
  const res = await rank(boqId, who);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
};
const toCart = (boqId: string, body: Record<string, unknown>, who: Client = buyer()) =>
  who.POST('/v1/boqs/{id}/ranking/cart', {
    ...path(boqId),
    body: { addressId: SITE, ...body } as never,
  }) as unknown as Promise<{
    response: Response;
    error?: unknown;
    data?: { added: { rowNo: number }[]; skipped: { rowNo: number; code: string }[] };
  }>;

async function setting(key: string, value: unknown) {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await h.service.db.insert(configValues).values({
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

/** The market, and the second seller's tiles too: ₹1,050 a box, 5 in stock. */
async function market() {
  const set = await m.market();
  const tileTwo = await m.offer(SELLER_TWO, set.tiles, set.blr2, {
    pricePaise: '105000',
    stock: 5,
  });
  return { ...set, tileTwo };
}

const lineOf = (r: Ranking, rowNo: number) => r.lines.find((l) => l.rowNos.includes(rowNo))!;

describe('the ranking (R1–R4, R6, R7)', () => {
  it('ranks every seller per line with price, freight, promise and score; names who is left out and why', async () => {
    const set = await market();
    const boq = await boqOf(buyer(), [TILE_ROW, GLUE_ROW, MYSTERY_ROW]);
    const r = await ranked(boq.id);

    const tiles = lineOf(r, 1);
    expect(tiles).toMatchObject({ variantId: set.tiles, quantity: 10, state: 'ranked' });
    expect(tiles.ranked.length).toBeGreaterThan(0);
    // Every offer ranked is the first seller's; the second's 5 boxes cannot cover 10.
    expect(tiles.ranked.every((c) => c.sellerOrgId === SELLER)).toBe(true);
    expect(tiles.excluded).toEqual([
      expect.objectContaining({
        offerId: set.tileTwo,
        sellerOrgId: SELLER_TWO,
        reasons: ['out_of_stock'],
      }),
    ]);
    // R4: the located offer's freight is the carrier's quote; the landed cost adds it.
    const located = tiles.ranked.find((c) => c.offerId === set.tileOffer)!;
    expect(BigInt(located.freightPaise)).toBeGreaterThan(0n);
    expect(located.freightEstimated).toBe(false);
    expect(BigInt(located.landedPaise)).toBe(
      BigInt(located.goodsPaise) + BigInt(located.freightPaise),
    );
    // 10 boxes at ₹1,000 with 18% GST.
    expect(located.goodsPaise).toBe('1180000');
    expect(located.priceBasis.kind).toBe('list');
    // R6: best first.
    expect(tiles.ranked.map((c) => c.score)).toEqual(
      [...tiles.ranked.map((c) => c.score)].sort((a, b) => b - a),
    );

    expect(lineOf(r, 2)).toMatchObject({ variantId: set.adhesive, state: 'ranked' });
    expect(lineOf(r, 3)).toMatchObject({ state: 'not_matched', ranked: [] });
    // R7: the first seller reaches both lines (its price list sells adhesive too).
    expect(r.sellers[0]).toMatchObject({ sellerOrgId: SELLER, lines: 2, coversAll: true });
    expect(r.weights).toEqual({
      costBps: 6000,
      deliveryBps: 2000,
      ratingBps: 1000,
      stockBps: 1000,
    });
  });

  it("prices a seller's line at its price level for the line's quantity (R3)", async () => {
    const set = await market();
    // The second seller restocks its tiles and offers 10% off from 10 boxes.
    await m.offer(SELLER_TWO, set.tiles, set.blr2, { pricePaise: '105000', stock: 50 });
    const offered = await h.client('seller-two-owner').GET('/v1/orgs/{orgId}/price-levels', {
      params: { path: { orgId: SELLER_TWO } },
    });
    const product = offered.data!.offered.products.find((p) => p.slug === 'grey-floor-tile')!;
    const ladder = await h.client('seller-two-owner').PUT('/v1/orgs/{orgId}/price-levels', {
      params: { path: { orgId: SELLER_TWO } },
      body: {
        scope: 'product',
        productId: product.productId,
        slabs: [{ name: 'Bulk 10+', minQuantity: 10, minSpendPaise: '0', discountBps: 1000 }],
        version: 0,
      },
    });
    expect(ladder.response.status, JSON.stringify(ladder.error)).toBe(200);
    const boq = await boqOf(buyer(), [TILE_ROW]);
    const two = lineOf(await ranked(boq.id), 1).ranked.find((c) => c.offerId === set.tileTwo)!;
    // 10 × ₹1,050 less 10%, with 18% GST.
    expect(two).toMatchObject({
      priceBasis: { kind: 'price_level', name: 'Bulk 10+', discountBps: 1000 },
      goodsPaise: '1115100',
    });
  });

  it("is a BOQ's own: another person is told it does not exist", async () => {
    await market();
    const boq = await boqOf(buyer(), [TILE_ROW]);
    expect((await rank(boq.id, h.client('org-owner'))).response.status).toBe(404);
    const sent = await toCart(boq.id, { sellerOrgId: SELLER }, h.client('org-owner'));
    expect(sent.response.status).toBe(404);
    const noSite = await buyer().GET('/v1/boqs/{id}/ranking', path(boq.id));
    expect(code(noSite)).toBe('SITE_REQUIRED');
  });

  it('answers RANKING_OFF while switched off', async () => {
    await market();
    const boq = await boqOf(buyer(), [TILE_ROW]);
    await setting('commerce.boq_ranking.enabled', false);
    const res = await rank(boq.id);
    expect(res.response.status).toBe(409);
    expect(code(res)).toBe('RANKING_OFF');
  });
});

describe('delivery against need-by (R5)', () => {
  it('marks a promise after need-by late, with no delivery points, and leaves it out with the switch', async () => {
    await market();
    const boq = await boqOf(firm(), [TILE_ROW], { orgId: ORG_T });
    // Today (13 Oct) is too soon for any seller's lead time.
    const dates = await firm().PUT('/v1/boqs/{id}/schedule', {
      ...path(boq.id),
      body: { city: 'Bengaluru', rows: [{ rowNo: 1, needBy: '2026-10-13' }] } as never,
    });
    expect(dates.response.status, JSON.stringify(dates.error)).toBe(200);
    let tiles = lineOf(await ranked(boq.id, firm()), 1);
    expect(tiles.needBy).toBe('2026-10-13');
    expect(tiles.ranked.length).toBeGreaterThan(0);
    expect(tiles.ranked.every((c) => c.onTime === false)).toBe(true);

    await setting('commerce.boq_ranking.exclude_late', true);
    tiles = lineOf(await ranked(boq.id, firm()), 1);
    expect(tiles).toMatchObject({ state: 'none_can_supply', ranked: [] });
    expect(tiles.excluded.some((e) => e.reasons.includes('late'))).toBe(true);

    // A date far enough out: on time.
    await setting('commerce.boq_ranking.exclude_late', false);
    const moved = await firm().PUT('/v1/boqs/{id}/schedule', {
      ...path(boq.id),
      body: {
        city: 'Bengaluru',
        rows: [{ rowNo: 1, needBy: '2026-12-31' }],
        version: 1,
        reason: 'The slab is poured later.',
      } as never,
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    tiles = lineOf(await ranked(boq.id, firm()), 1);
    expect(tiles.ranked.every((c) => c.onTime === true)).toBe(true);
  });
});

describe('the choice into the cart (R8)', () => {
  const cartLines = async () =>
    (
      (await buyer().GET('/v1/cart', {})).data as unknown as {
        lines: { variantId: string; offerId: string; quantity: number }[];
      }
    ).lines;

  it('carts each line from the offer chosen for it', async () => {
    const set = await market();
    const boq = await boqOf(buyer(), [TILE_ROW, GLUE_ROW]);
    const r = await ranked(boq.id);
    const glue = lineOf(r, 2).ranked.find((c) => c.sellerOrgId === SELLER_TWO)!;
    const sent = await toCart(boq.id, {
      lines: [
        { variantId: set.tiles, offerId: set.tileOffer },
        { variantId: set.adhesive, offerId: glue.offerId },
      ],
    });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    expect(sent.data!.added.map((a) => a.rowNo)).toEqual([1, 2]);
    const lines = await cartLines();
    expect(lines.find((l) => l.variantId === set.tiles)).toMatchObject({
      offerId: set.tileOffer,
      quantity: 10,
    });
    expect(lines.find((l) => l.variantId === set.adhesive)).toMatchObject({
      offerId: glue.offerId,
      quantity: 5,
    });

    const twice = await toCart(boq.id, {
      lines: [
        { variantId: set.tiles, offerId: set.tileOffer },
        { variantId: set.tiles, offerId: set.tileOffer },
      ],
    });
    expect(code(twice)).toBe('CHOICE_INVALID');
    const both = await toCart(boq.id, { sellerOrgId: SELLER, lines: [] });
    expect(code(both)).toBe('CHOICE_INVALID');
  });

  it('carts one seller for every line it can supply and reports the rest', async () => {
    const set = await market();
    const boq = await boqOf(buyer(), [TILE_ROW, GLUE_ROW]);
    const sent = await toCart(boq.id, { sellerOrgId: SELLER_TWO });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    // The second seller cannot cover 10 boxes of tiles: that line is left for the buyer.
    expect(sent.data!.added.map((a) => a.rowNo)).toEqual([2]);
    expect(sent.data!.skipped).toEqual([{ rowNo: 1, code: 'not_from_seller' }]);
    const lines = await cartLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ variantId: set.adhesive, offerId: set.adhesiveOffer });
  });
});
