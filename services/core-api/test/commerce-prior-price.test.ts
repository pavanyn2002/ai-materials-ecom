// The prior price (docs/design/consumer-protection-2026.md CP6; TC-01) through the API: every save
// that creates an offer or changes its price or MRP appends to its history, in the save's
// transaction (a whole save, a patch, a file row, a price list); the history is append-only; and
// the buy box answers the reference price under the basis and window in force.
import { newId } from '@platform/kernel';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { commerceOfferPrices } from './schema';
import { PRIOR_PRICE_BASIS, PRIOR_PRICE_WINDOW } from '../src/modules/commerce';
import { configValues } from '../src/modules/settings';
import { commerceFixtures, SELLER, TILE_PRICE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const DAY_MS = 86_400_000;
const HEADER = 'sku,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity,low_stock_at';
const sellerPath = { params: { path: { orgId: SELLER } } };
const actor = { type: 'user' as const, id: 'usr_seller' };
const commerce = () => coreModules(h.deps).commerce;

/** An offer's history, oldest first, as [price, MRP]. */
async function history(offerId: string) {
  const rows = await h.service.db
    .select()
    .from(commerceOfferPrices)
    .where(eq(commerceOfferPrices.offerId, offerId))
    .orderBy(asc(commerceOfferPrices.recordedAt), asc(commerceOfferPrices.id));
  return rows.map((r) => [r.pricePaise, r.mrpPaise]);
}

/** An offer's history, oldest first, as [price, on sale]. */
async function states(offerId: string) {
  const rows = await h.service.db
    .select()
    .from(commerceOfferPrices)
    .where(eq(commerceOfferPrices.offerId, offerId))
    .orderBy(asc(commerceOfferPrices.recordedAt), asc(commerceOfferPrices.id));
  return rows.map((r) => [r.pricePaise, r.onSale]);
}

/** A value of the register from a minute ago, as a second person's activation leaves it. */
async function setting(key: string, value: unknown) {
  // Each value a second later than the last, so two of one key never share a start.
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await h.service.db.insert(configValues).values({
    id: newId('cfv'),
    key,
    scope: 'default',
    value,
    validFrom: from,
    status: 'active',
    approval: 'two',
    createdBy: 'system',
    createdAt: from,
    activatedBy: 'system',
    activatedAt: from,
  });
  await h.deps.settings.reload();
}

async function sellerLocation() {
  const res = await f.seller().POST('/v1/orgs/{orgId}/locations', {
    ...sellerPath,
    body: {
      code: 'BLR-1',
      name: 'Bengaluru warehouse',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const saveOffer = (variantId: string, locationId: string, terms: Record<string, unknown>) =>
  f.seller().PUT('/v1/orgs/{orgId}/offers', {
    ...sellerPath,
    body: { variantId, locationId, pricePaise: '100000', unit: 'BOX', ...terms } as never,
  });

/** The anchor seller's city-wide price for the tiles (offers.md Q1). */
const priceList = (variantId: string, pricePaise: string) =>
  f.admin().PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: SELLER,
      city: 'Bengaluru',
      items: [{ variantId, pricePaise, unit: 'BOX' }],
    },
  });

const buyBox = (variantId: string) =>
  h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
    params: { path: { variantId }, query: { city: 'Bengaluru', quantity: 1 } },
  });

describe('the price history (CP6)', () => {
  it('records creation and each price or MRP change, from every save path, and nothing else', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const created = await saveOffer(tiles, place.id, { stock: 10, mrpPaise: '150000' });
    expect(created.data?.outcome, JSON.stringify(created.error)).toBe('created');
    const id = created.data!.offer.id;
    // The same terms, then stock alone: no row.
    await saveOffer(tiles, place.id, { stock: 10, mrpPaise: '150000' });
    await saveOffer(tiles, place.id, { stock: 4, mrpPaise: '150000' });
    expect(await history(id)).toEqual([[100_000n, 150_000n]]);

    h.clock.advance(60_000);
    await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 4, mrpPaise: '150000' });
    h.clock.advance(60_000);
    await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 4, mrpPaise: '140000' });
    // A patch (seller-api.md K5) and a file row (O8) go through the same save.
    h.clock.advance(60_000);
    await commerce().offers.patch(SELLER, id, { pricePaise: 95_000n }, actor);
    await commerce().offers.patch(SELLER, id, { stock: 3 }, actor);
    h.clock.advance(60_000);
    const synced = await f.seller().POST('/v1/orgs/{orgId}/offers/sync', {
      ...sellerPath,
      body: { csv: `${HEADER}\nTILE-600-GRY,BLR-1,850,1400,3,,,,`, dryRun: false },
    });
    expect(synced.data?.results[0]?.outcome, JSON.stringify(synced.data)).toBe('updated');
    expect(await history(id)).toEqual([
      [100_000n, 150_000n],
      [90_000n, 150_000n],
      [90_000n, 140_000n],
      [95_000n, 140_000n],
      [85_000n, 140_000n],
    ]);
  });

  it('records a price list’s rows on creation and on a change of price', async () => {
    const { tiles } = await f.setUp();
    const [anchor] = await h.service.db
      .select({ offerId: commerceOfferPrices.offerId })
      .from(commerceOfferPrices)
      .where(eq(commerceOfferPrices.pricePaise, TILE_PRICE));
    expect(anchor).toBeDefined();
    await priceList(tiles, String(TILE_PRICE));
    h.clock.advance(60_000);
    await priceList(tiles, '90000');
    expect(await history(anchor!.offerId)).toEqual([
      [TILE_PRICE, null],
      [90_000n, null],
    ]);
  });

  it('is append-only', async () => {
    await f.setUp();
    await expect(
      h.service.db.execute(sql`update commerce_offer_prices set price_paise = 1`),
    ).rejects.toThrow();
    await expect(h.service.db.execute(sql`delete from commerce_offer_prices`)).rejects.toThrow();
  });
});

describe('prices nobody could buy at (CP6)', () => {
  it('records when an offer goes off sale and back: withdrawn, taken down, location closed', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const id = (await saveOffer(tiles, place.id, { stock: 10 })).data!.offer.id;
    h.clock.advance(60_000);
    await saveOffer(tiles, place.id, { stock: 10, status: 'withdrawn' });
    h.clock.advance(60_000);
    await saveOffer(tiles, place.id, { stock: 10 });
    h.clock.advance(60_000);
    await commerce().offers.block(id, 'Counterfeit listing reported', actor);
    h.clock.advance(60_000);
    await commerce().offers.block(id, null, actor);
    const location = (state: 'closed' | 'active') =>
      f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
        params: { path: { orgId: SELLER, locationId: place.id } },
        body: { status: state },
      });
    h.clock.advance(60_000);
    expect((await location('closed')).response.status).toBe(200);
    h.clock.advance(60_000);
    await location('active');
    expect(await states(id)).toEqual([
      [100_000n, true],
      [100_000n, false],
      [100_000n, true],
      [100_000n, false],
      [100_000n, true],
      [100_000n, false],
      [100_000n, true],
    ]);
  });

  it('never shows a price set while withdrawn as a "was" price', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    // On sale at ₹900, below the anchor's city-wide ₹1,000, so it wins the buy box.
    const id = (await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 10 })).data!.offer
      .id;
    h.clock.advance(DAY_MS);
    // Withdrawn, priced at ₹9,990 while nobody can buy it, re-listed a minute later at ₹900.
    await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 10, status: 'withdrawn' });
    await saveOffer(tiles, place.id, { pricePaise: '999000', stock: 10, status: 'withdrawn' });
    h.clock.advance(60_000);
    await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 10 });
    expect(await states(id)).toEqual([
      [90_000n, true],
      [90_000n, false],
      [999_000n, false],
      [90_000n, true],
    ]);
    const relisted = await buyBox(tiles);
    expect(relisted.data?.winner).toMatchObject({ offerId: id, referencePricePaise: null });
    // Re-listed lower still: the reference is the ₹900 it sold at, never the ₹9,990.
    h.clock.advance(60_000);
    await saveOffer(tiles, place.id, { pricePaise: '80000', stock: 10 });
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      offerId: id,
      referencePricePaise: '90000',
    });
  });

  it('never shows the price an offer had while taken down for months', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const id = (await saveOffer(tiles, place.id, { pricePaise: '95000', stock: 10 })).data!.offer
      .id;
    h.clock.advance(DAY_MS);
    await commerce().offers.block(id, 'Price under review', actor);
    // Months later, repriced while still taken down, then restored by Ops.
    h.clock.advance(90 * DAY_MS);
    await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 10 });
    h.clock.advance(60_000);
    await commerce().offers.block(id, null, actor);
    expect(await states(id)).toEqual([
      [95_000n, true],
      [95_000n, false],
      [90_000n, false],
      [90_000n, true],
    ]);
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      offerId: id,
      referencePricePaise: null,
    });
  });
});

describe('the buy box’s reference price (CP6)', () => {
  it('is the lowest earlier price in the window, above today’s, with GST as the price is', async () => {
    const { tiles } = await f.setUp();
    h.clock.advance(DAY_MS);
    await priceList(tiles, '90000');
    const cut = await buyBox(tiles);
    expect(cut.response.status, JSON.stringify(cut.error)).toBe(200);
    expect(cut.data?.winner).toMatchObject({
      pricePaise: '90000',
      unitWithGstPaise: '106200',
      referenceBasis: 'lowest_in_window',
      referenceWindowDays: 30,
      referencePricePaise: String(TILE_PRICE),
      referenceWithGstPaise: '118000',
    });

    // A rise after a lower price: the lower one is not above today's, so none.
    h.clock.advance(DAY_MS);
    await priceList(tiles, '95000');
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      referencePricePaise: null,
      referenceWithGstPaise: null,
    });

    // Once today's price has held for the whole window, none either.
    await priceList(tiles, '80000');
    h.clock.advance(31 * DAY_MS);
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      referenceBasis: 'lowest_in_window',
      referencePricePaise: null,
    });
  });

  it('follows the window and the basis in force', async () => {
    const { tiles } = await f.setUp();
    h.clock.advance(10 * DAY_MS);
    await priceList(tiles, '90000');
    h.clock.advance(5 * DAY_MS);
    // The cut 5 days ago: inside a 7-day window, outside a 3-day one.
    await setting(PRIOR_PRICE_WINDOW.key, 7);
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      referenceWindowDays: 7,
      referencePricePaise: String(TILE_PRICE),
    });
    await setting(PRIOR_PRICE_WINDOW.key, 3);
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      referenceWindowDays: 3,
      referencePricePaise: null,
    });
    // The MRP as the basis (the storefront strikes it), or none: no price from the history.
    await setting(PRIOR_PRICE_WINDOW.key, 30);
    await setting(PRIOR_PRICE_BASIS.key, 'mrp');
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      referenceBasis: 'mrp',
      referencePricePaise: null,
    });
    await setting(PRIOR_PRICE_BASIS.key, 'none');
    expect((await buyBox(tiles)).data?.winner).toMatchObject({
      referenceBasis: 'none',
      referencePricePaise: null,
    });
  });
});
