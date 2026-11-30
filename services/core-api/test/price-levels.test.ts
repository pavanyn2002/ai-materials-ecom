// Supplier price levels (docs/design/price-levels.md; TD-28): a seller sets its own
// ladders for the products and brands it offers, versioned, read by its members and changed only
// by those who manage its offers; the cart shows each line's one price and why, and the next level
// by quantity with what it saves; a spend slab follows the buyer's paid orders with the seller; a
// product's ladder beats its brand's; the larger of the level and the trade tier wins, never both;
// the checkout freezes the level into the order line and a later change leaves it; the switch.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, commerceCartBuyers, configValues } from './schema';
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
  // Whom a cart buys for goes with no order: the harness's reset leaves it.
  await h.service.db.delete(commerceCartBuyers);
});

type Client = ReturnType<Harness['client']>;
type Res<T = Record<string, unknown>> = { response: Response; error?: unknown; data?: T };
const seller = () => h.client('seller-owner');
const sellerMember = () => h.client('seller-member');
const sellerTwo = () => h.client('seller-two-owner');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

const call = <T = Record<string, unknown>>(
  who: Client,
  method: 'GET' | 'PUT' | 'DELETE',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  query?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(query ? { query } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

type Slab = { name: string; minQuantity: number; minSpendPaise?: string; discountBps: number };
type Ladder = { id: string; scope: string; version: number; slabs: Slab[]; brand: string | null };
type Levels = {
  ladders: Ladder[];
  offered: { products: { productId: string; slug: string }[]; brands: { key: string }[] };
  settings: { enabled: boolean; spendDays: number };
};
type CartLine = {
  variantId: string;
  tierDiscountBps: number;
  discountPaise: string | null;
  taxablePaise: string | null;
  priceBasis: {
    kind: string;
    name: string | null;
    discountBps: number;
    spend: { spendPaise: string; days: number } | null;
  };
  nextLevel: {
    quantity: number;
    moreQuantity: number;
    name: string;
    discountBps: number;
    savingPaise: string;
  } | null;
};

const levels = (who: Client = seller(), orgId = SELLER) =>
  call<Levels>(who, 'GET', '/v1/orgs/{orgId}/price-levels', { orgId });
const setLadder = (body: Record<string, unknown>, who: Client = seller(), orgId = SELLER) =>
  call<Ladder>(who, 'PUT', '/v1/orgs/{orgId}/price-levels', { orgId }, body);
const deleteLadder = (id: string, version: number, who: Client = seller(), orgId = SELLER) =>
  call(
    who,
    'DELETE',
    '/v1/orgs/{orgId}/price-levels/{ladderId}',
    { orgId, ladderId: id },
    undefined,
    {
      version: String(version),
    },
  );

const BULK = [
  { name: 'Bulk 20+', minQuantity: 20, discountBps: 500 },
  { name: 'Bulk 50+', minQuantity: 50, discountBps: 800 },
];

/** The market and the tiles' product id, as the seller's page offers it. */
async function market() {
  const set = await m.market();
  const read = await levels();
  expect(read.response.status, JSON.stringify(read.error)).toBe(200);
  const tileProduct = read.data!.offered.products.find((p) => p.slug === 'grey-floor-tile')!;
  return { ...set, tileProduct: tileProduct.productId };
}

async function tileLadder(productId: string, slabs: Slab[] = BULK, version = 0) {
  const res = await setLadder({ scope: 'product', productId, slabs, version });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const cartFor = async (who: Client = m.customer(), withSite = true) => {
  const res = await who.GET('/v1/cart', {
    params: { query: (withSite ? { addressId: SITE } : {}) as never },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data as unknown as { lines: CartLine[]; totals: { taxablePaise: string } | null };
};
const lineOf = (cart: { lines: CartLine[] }, variantId: string) =>
  cart.lines.find((l) => l.variantId === variantId)!;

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

describe("a seller's ladders (L1, L8)", () => {
  it('sets, versions, reads and deletes its own; members read; others never reach them', async () => {
    const set = await market();
    const read = (await levels()).data!;
    expect(read.ladders).toEqual([]);
    expect(read.offered.brands.map((b) => b.key)).toEqual(['kajaria']);
    expect(read.settings).toMatchObject({ enabled: true, spendDays: 90 });

    const first = await tileLadder(set.tileProduct);
    expect(first).toMatchObject({ scope: 'product', version: 1, productId: set.tileProduct });
    expect(first.slabs).toEqual(BULK.map((s) => ({ ...s, minSpendPaise: '0' })));
    // A save on the version it read; a stale one is refused.
    const stale = await setLadder({
      scope: 'product',
      productId: set.tileProduct,
      slabs: BULK,
      version: 0,
    });
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('PRICE_LEVEL_CHANGED');
    expect((await tileLadder(set.tileProduct, BULK.slice(0, 1), 1)).version).toBe(2);

    // A member reads; only those who manage offers change it.
    expect((await levels(sellerMember())).data!.ladders).toHaveLength(1);
    const member = await setLadder(
      { scope: 'brand', brand: 'Kajaria', slabs: BULK, version: 0 },
      sellerMember(),
    );
    expect(member.response.status).toBe(403);
    // Another seller cannot read this one's, nor delete its ladder through its own organisation.
    expect((await levels(sellerTwo())).response.status).toBe(403);
    expect((await deleteLadder(first.id, 2, sellerTwo(), SELLER_TWO)).response.status).toBe(404);
    expect((await levels(sellerTwo(), SELLER_TWO)).data!.ladders).toEqual([]);

    const gone = await deleteLadder(first.id, 2);
    expect(gone.response.status, JSON.stringify(gone.error)).toBe(204);
    expect((await levels()).data!.ladders).toEqual([]);
    const audits = await db().select().from(auditLog).where(eq(auditLog.aggregateId, first.id));
    expect(audits.map((a) => a.action).sort()).toEqual([
      'commerce.price_ladder.deleted',
      'commerce.price_ladder.set',
      'commerce.price_ladder.set',
    ]);
  });

  it('refuses a product or brand it does not offer, and slabs that are not right', async () => {
    const set = await market();
    // A product of the catalogue's this seller has no offer of.
    const theirs = newId('prd');
    expect(theirs).not.toBe(set.tileProduct);
    const notOffered = await setLadder({
      scope: 'product',
      productId: theirs,
      slabs: BULK,
      version: 0,
    });
    expect(notOffered.response.status).toBe(422);
    expect(code(notOffered)).toBe('PRODUCT_NOT_OFFERED');
    const brand = await setLadder({ scope: 'brand', brand: 'Somany', slabs: BULK, version: 0 });
    expect(code(brand)).toBe('BRAND_NOT_OFFERED');
    const twice = await setLadder({
      scope: 'product',
      productId: set.tileProduct,
      slabs: [BULK[0], { ...BULK[0], name: 'Again' }],
      version: 0,
    });
    expect(twice.response.status).toBe(422);
    expect(twice.error).toMatchObject({
      error: {
        code: 'PRICE_LEVEL_INVALID',
        details: { problems: [{ slab: 2, problem: 'repeated' }] },
      },
    });
    const tooMuch = await setLadder({
      scope: 'product',
      productId: set.tileProduct,
      slabs: [{ name: 'Half off', minQuantity: 1, discountBps: 5001 }],
      version: 0,
    });
    expect(code(tooMuch)).toBe('PRICE_LEVEL_INVALID');
  });
});

describe('the cart and the checkout (L2, L4, L6, L7)', () => {
  it('shows the next level, then the level reached, and freezes it into the order line', async () => {
    const set = await market();
    const ladder = await tileLadder(set.tileProduct);
    await m.addToCart(set.tiles, 10, set.tileOffer);
    let tile = lineOf(await cartFor(), set.tiles);
    expect(tile.priceBasis).toEqual({ kind: 'list', name: null, discountBps: 0, spend: null });
    // 20 boxes at ₹1,000 with 18% GST, 5% off: ₹1,180 saved.
    expect(tile.nextLevel).toEqual({
      quantity: 20,
      moreQuantity: 10,
      name: 'Bulk 20+',
      discountBps: 500,
      savingPaise: '118000',
    });

    await m.addToCart(set.tiles, 25, set.tileOffer);
    tile = lineOf(await cartFor(), set.tiles);
    expect(tile).toMatchObject({
      tierDiscountBps: 500,
      discountPaise: '125000',
      taxablePaise: '2375000',
      priceBasis: { kind: 'price_level', name: 'Bulk 20+', discountBps: 500, spend: null },
      // 50 boxes, 3% more off: ₹1,770 with GST; the stock (60) allows it.
      nextLevel: { quantity: 50, moreQuantity: 25, name: 'Bulk 50+', savingPaise: '177000' },
    });

    const placed = await m.checkOut();
    const orderId = placed.checkout.orders[0]!.id;
    const order = await m.order(orderId);
    expect(order.lines[0]).toMatchObject({
      tierDiscountBps: 500,
      taxablePaise: '2375000',
      priceBasis: { kind: 'price_level', name: 'Bulk 20+', discountBps: 500, ladderId: ladder.id },
    });
    // The order's lines in the buyer's checkout say so too.
    const shown = placed.checkout.orders[0]!.lines[0] as { priceBasis?: unknown };
    expect(shown.priceBasis).toEqual({ kind: 'price_level', name: 'Bulk 20+', discountBps: 500 });

    // A later change leaves the placed order as it was.
    await tileLadder(set.tileProduct, [{ name: 'Bulk 20+', minQuantity: 20, discountBps: 900 }], 1);
    expect((await m.order(orderId)).lines[0]).toMatchObject({
      tierDiscountBps: 500,
      taxablePaise: '2375000',
    });
  });

  it("prices a product by its own ladder before its brand's", async () => {
    const set = await market();
    const brand = await setLadder({
      scope: 'brand',
      brand: ' kajaria ',
      slabs: [{ name: 'Brand 10%', minQuantity: 1, discountBps: 1000 }],
      version: 0,
    });
    expect(brand.response.status, JSON.stringify(brand.error)).toBe(200);
    expect(brand.data!.brand).toBe('Kajaria');
    await m.addToCart(set.tiles, 10, set.tileOffer);
    expect(lineOf(await cartFor(), set.tiles).priceBasis).toMatchObject({
      kind: 'price_level',
      name: 'Brand 10%',
      discountBps: 1000,
    });
    // The product's own ladder carves it out, even where the brand's would give more.
    const own = await tileLadder(set.tileProduct);
    const tile = lineOf(await cartFor(), set.tiles);
    expect(tile.priceBasis.kind).toBe('list');
    expect(tile.nextLevel?.name).toBe('Bulk 20+');
    await deleteLadder(own.id, 1);
    expect(lineOf(await cartFor(), set.tiles).priceBasis.name).toBe('Brand 10%');
  });

  it("follows the buyer's paid spend with the seller for a spend slab (L5)", async () => {
    const set = await market();
    await tileLadder(set.tileProduct, [
      { name: 'Loyal', minQuantity: 1, minSpendPaise: '500000', discountBps: 300 },
    ]);
    await m.addToCart(set.tiles, 10, set.tileOffer);
    expect(lineOf(await cartFor(), set.tiles).priceBasis).toEqual({
      kind: 'list',
      name: null,
      discountBps: 0,
      spend: null,
    });
    const placed = await m.checkOut();
    await m.pay(placed.checkout);
    // ₹10,000 of tiles bought, before GST: the slab's ₹5,000 is met.
    await m.addToCart(set.tiles, 2, set.tileOffer);
    expect(lineOf(await cartFor(), set.tiles).priceBasis).toEqual({
      kind: 'price_level',
      name: 'Loyal',
      discountBps: 300,
      spend: { spendPaise: '1000000', days: 90 },
    });
    // Another buyer's spend is its own: this one has bought nothing.
    const other = h.client('org-owner');
    const put = await other.PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: set.tiles } },
      body: { quantity: 2, offerId: set.tileOffer },
    });
    expect(put.response.status, JSON.stringify(put.error)).toBe(200);
    expect(lineOf(await cartFor(other, false), set.tiles).priceBasis.kind).toBe('list');
  });

  it('gives the larger of the level and the trade tier, never both', async () => {
    const set = await market();
    for (const [scope, discountBps] of [
      ['default', 1000],
      [`category:${set.tilesId}`, 1500],
    ] as const) {
      const res = await m.admin().POST('/admin/pricing/trade-tiers', {
        body: { tier: 'gold', scope, discountBps, effectiveFrom: h.clock.now().toISOString() },
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    }
    const designer = h.client('trade-owner');
    const at = { params: { path: { orgId: ORG_T } } };
    expect(
      (await designer.PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never }))
        .response.status,
    ).toBe(200);
    await designer.POST('/v1/orgs/{orgId}/network/submit', at);
    const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...at,
      body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
    });
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    await designer.PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    const put = await designer.PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: set.tiles } },
      body: { quantity: 25, offerId: set.tileOffer },
    });
    expect(put.response.status, JSON.stringify(put.error)).toBe(200);

    await tileLadder(set.tileProduct);
    // Gold's 15% on tiles beats the 5% level: one price, the trade tier's.
    let tile = lineOf(await cartFor(designer), set.tiles);
    expect(tile).toMatchObject({
      tierDiscountBps: 1500,
      priceBasis: { kind: 'trade_tier', name: 'gold', discountBps: 1500 },
      nextLevel: null,
    });
    // A level above it wins instead, not added to it.
    await tileLadder(
      set.tileProduct,
      [{ name: 'Project 20+', minQuantity: 20, discountBps: 2000 }],
      1,
    );
    tile = lineOf(await cartFor(designer), set.tiles);
    expect(tile).toMatchObject({
      tierDiscountBps: 2000,
      discountPaise: '500000',
      priceBasis: { kind: 'price_level', name: 'Project 20+', discountBps: 2000 },
    });
  });

  it('prices no level and changes no ladder while switched off (L9)', async () => {
    const set = await market();
    const ladder = await tileLadder(set.tileProduct);
    await m.addToCart(set.tiles, 25, set.tileOffer);
    await setting('commerce.price_levels.enabled', false);
    const tile = lineOf(await cartFor(), set.tiles);
    expect(tile).toMatchObject({ tierDiscountBps: 0, nextLevel: null });
    expect(tile.priceBasis.kind).toBe('list');
    const refused = await tileLadder(set.tileProduct, BULK, 1).catch(() => null);
    expect(refused).toBeNull();
    const res = await setLadder({
      scope: 'product',
      productId: set.tileProduct,
      slabs: BULK,
      version: 1,
    });
    expect(code(res)).toBe('PRICE_LEVELS_OFF');
    expect(code(await deleteLadder(ladder.id, 1))).toBe('PRICE_LEVELS_OFF');
    expect((await levels()).data!.ladders).toHaveLength(1);
  });
});

describe('checkout refuses a price the buyer was not shown (L6)', () => {
  it('a level changed between the cart and the checkout moves the expected amount', async () => {
    const set = await market();
    await tileLadder(set.tileProduct);
    await m.addToCart(set.tiles, 25, set.tileOffer);
    const cart = (
      await m.customer().GET('/v1/cart', {
        params: { query: { addressId: SITE } as never },
      })
    ).data as unknown as { payPaise: string };
    await tileLadder(set.tileProduct, [{ name: 'Bulk 20+', minQuantity: 20, discountBps: 900 }], 1);
    const res = await m.customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT, expectedPayPaise: cart.payPaise } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(409);
    expect(code(res)).toBe('PRICE_CHANGED');
  });
});
