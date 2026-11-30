// Offers in search and the landed price (docs/design/storefront-gaps.md): a product's facts follow
// its buy box (G1); `commerce.offer.changed.v1` goes out when what search lists can change and not
// otherwise (G3); with a PIN code the buy box carries freight and the landed price (G4).
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueVariants, outboxEvents } from './schema';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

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

const productOf = async (variantId: string) =>
  (
    await h.service.db
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, variantId))
  )[0]!.productId;

const facts = async (...productIds: string[]) => {
  const res = await h.client('svc-search').GET('/internal/commerce/offer-facts', {
    params: { query: { productIds: productIds.join(',') } },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.facts;
};

const changes = async (productId: string) =>
  (
    await h.service.db
      .select()
      .from(outboxEvents)
      .where(inArray(outboxEvents.type, ['commerce.offer.changed.v1']))
  ).filter((e) => (e.envelope as { data: { productId: string } }).data.productId === productId)
    .length;

describe('what search lists of a product (G1, G2)', () => {
  it('gives the buy box winner’s price with GST, stock and lead days, and nothing for the unoffered', async () => {
    const set = await m.market();
    const tiles = await productOf(set.tiles);
    const [listed] = await facts(tiles);
    // ₹1,000 a box with 18% GST, 60 in stock, the default lead day.
    expect(listed).toMatchObject({
      productId: tiles,
      offered: true,
      pricePaise: '118000',
      inStock: true,
      dispatchDays: 1,
    });
    const nobody = 'prd_01M4T0000000000000000000N1';
    expect(await facts(nobody)).toEqual([
      expect.objectContaining({
        productId: nobody,
        offered: false,
        pricePaise: null,
        inStock: false,
      }),
    ]);
    expect(
      (
        await h.client('household-owner').GET('/internal/commerce/offer-facts', {
          params: { query: { productIds: tiles } },
        })
      ).response.status,
    ).toBe(403);
  });

  it('tells search when the price or availability changes, and not for a reservation that leaves stock', async () => {
    const set = await m.market();
    const tiles = await productOf(set.tiles);
    // Only the located offer: the project price list's city-wide one (untracked stock) goes off sale.
    const off = await m.admin().PUT('/admin/commerce/price-list', {
      body: {
        sellerOrgId: SELLER,
        city: 'Bengaluru',
        items: [{ variantId: set.tiles, pricePaise: '100000', unit: 'BOX', status: 'withdrawn' }],
      },
    });
    expect(off.response.status, JSON.stringify(off.error)).toBe(200);
    const saved = await changes(tiles);
    expect(saved).toBeGreaterThan(0);
    const stock = m.commerce().stock;
    const actor = { type: 'user' as const, id: 'usr_01M4T0000000000000000HOUSE' };
    // 10 of 60 reserved: still in stock, nothing to tell.
    await stock.reserve({ offerId: set.tileOffer, quantity: 10, ref: 'r1' }, actor);
    expect(await changes(tiles)).toBe(saved);
    // The last 50: out of stock, told once.
    await stock.reserve({ offerId: set.tileOffer, quantity: 50, ref: 'r2' }, actor);
    expect(await changes(tiles)).toBe(saved + 1);
    expect((await facts(tiles))[0]).toMatchObject({
      offered: true,
      inStock: false,
      pricePaise: null,
    });
    // Back in stock when a reservation goes: told again.
    await stock.release('r2', actor);
    expect(await changes(tiles)).toBe(saved + 2);
    // A new price: told, and listed.
    await m.offer(SELLER, set.tiles, set.blr1, {
      pricePaise: '90000',
      stock: 60,
    });
    expect((await facts(tiles))[0]?.pricePaise).toBe('106200');
  });
});

describe('the landed price with a PIN code (G4)', () => {
  it('carries the freight and the price per unit with it on the buy box', async () => {
    const set = await m.market();
    const res = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: {
        path: { variantId: set.tiles },
        query: { city: 'Bengaluru', pincode: '560038', quantity: 10 },
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const winner = res.data!.winner!;
    expect(winner.freightPaise).not.toBeNull();
    const freight = BigInt(winner.freightPaise!);
    expect(BigInt(winner.landedPricePaise!)).toBe(100_000n + (freight + 9n) / 10n);
    // A product the carrier cannot size still answers: no freight, ranked by price.
    await h.service.db.execute(
      sql`update catalogue_variants set shipping_weight_grams = null where id = ${set.tiles}`,
    );
    await h.service.db.execute(sql`truncate logistics_parcel_defaults`);
    const unsized = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: {
        path: { variantId: set.tiles },
        query: { city: 'Bengaluru', pincode: '560038', quantity: 10 },
      },
    });
    expect(unsized.response.status, JSON.stringify(unsized.error)).toBe(200);
    // The located offer goes unquoted; the seller's own delivery (no freight) still answers.
    expect(unsized.data?.winner).not.toBeNull();
    expect(
      [unsized.data!.winner, ...unsized.data!.others].some((o) => o?.freightPaise === null),
    ).toBe(true);
    // Without a PIN code: no freight, as before.
    const plain = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: set.tiles }, query: { city: 'Bengaluru', quantity: 10 } },
    });
    expect(plain.data?.winner).toMatchObject({ freightPaise: null, landedPricePaise: null });
  });
});
