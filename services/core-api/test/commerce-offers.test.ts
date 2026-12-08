// Offers and inventory through the API (docs/design/offers.md): locations and offers by the seller
// and by Ops (O1, O9), the file sync (O8), reservations that never oversell (O2, O6), low-stock
// alerts once per crossing (O7), the buy box (O4, O5) and materials orders reading the same offers.
// TD-08a (§3.1): an unrelated edit leaves the count's time, reasoned adjustments never go below
// what checkouts hold, an older count is kept out, and the file connector's runs are recorded.
// TD-08b: buyers and the seller see each offer's count as confirmed, stale or not counted, judged
// on the server under the limits in force; the count itself stays private (Q11).
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  catalogueVariants,
  commercePriceItems,
  commerceStockMovements,
  commerceStockReservations,
  customerReviews,
} from './schema';
import { commerceFixtures, CUSTOMER, PROJECT, SELLER } from './commerce-fixtures';
import { ORG_A, startHarness, type Harness } from './harness';
import { CESS_AFTER, cessInForce } from './levy-fixtures';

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

/** A second seller in Bengaluru and a third that Network finds ineligible (no payout account). */
const SELLER_TWO = 'org_01M4T00000000000000000SEC2';
const SELLER_THREE = 'org_01M4T00000000000000000SEC3';
const LOW_STOCK = 'commerce.offer.low_stock.v1';

const commerce = () => coreModules(h.deps).commerce;
const sellerPath = { params: { path: { orgId: SELLER } } };
const actor = { type: 'user' as const, id: 'usr_checkout' };

async function audits(prefix: string) {
  return h.service.db
    .select()
    .from(auditLog)
    .where(like(auditLog.action, `${prefix}%`));
}

/** A location of the seller, through its own route. */
async function sellerLocation(code = 'BLR-1', city = 'Bengaluru') {
  const res = await f.seller().POST('/v1/orgs/{orgId}/locations', {
    ...sellerPath,
    body: {
      code,
      name: `${city} warehouse`,
      line1: '22 Hosur Road',
      city,
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

/** A location of any seller, as Ops make it. */
async function opsLocation(sellerOrgId: string, code: string, city = 'Bengaluru') {
  const res = await f.admin().POST('/admin/commerce/locations', {
    body: {
      sellerOrgId,
      code,
      name: code,
      line1: '1 Industrial Area',
      city,
      stateCode: 'KA',
      pincode: city === 'Bengaluru' ? '560058' : '570016',
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

type Terms = { pricePaise?: string; stock?: number | null; [key: string]: unknown };

async function saveOffer(variantId: string, locationId: string, terms: Terms = {}) {
  return f.seller().PUT('/v1/orgs/{orgId}/offers', {
    ...sellerPath,
    body: { variantId, locationId, pricePaise: '100000', unit: 'BOX', ...terms } as never,
  });
}

async function opsOffer(sellerOrgId: string, variantId: string, locationId: string, terms: Terms) {
  const res = await f.admin().PUT('/admin/commerce/offers', {
    body: {
      sellerOrgId,
      variantId,
      locationId,
      pricePaise: '100000',
      unit: 'BOX',
      ...terms,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.offer;
}

const sync = (csv: string, dryRun = false) =>
  f.seller().POST('/v1/orgs/{orgId}/offers/sync', { ...sellerPath, body: { csv, dryRun } });

async function offerRow(id: string) {
  return (
    await h.service.db.select().from(commercePriceItems).where(eq(commercePriceItems.id, id))
  )[0]!;
}

/** O3: an offer's movements sum to its counts. */
async function expectLedgerBalanced(offerId: string) {
  const [sums] = await h.service.db
    .select({
      onHand: sql<number>`coalesce(sum(${commerceStockMovements.onHandDelta}), 0)::int`,
      reserved: sql<number>`coalesce(sum(${commerceStockMovements.reservedDelta}), 0)::int`,
    })
    .from(commerceStockMovements)
    .where(eq(commerceStockMovements.offerId, offerId));
  const offer = await offerRow(offerId);
  expect([sums!.onHand, sums!.reserved]).toEqual([offer.stockOnHand, offer.stockReserved]);
}

/** Published reviews of a seller's orders (reviews.md R3), as Reviews keeps them. */
async function reviews(orgId: string, ratings: number[]) {
  const now = h.clock.now();
  await h.service.db.insert(customerReviews).values(
    ratings.map((rating) => ({
      id: newId('rev'),
      subjectKind: 'materials_order' as const,
      subjectId: newId('mto'),
      reviewerId: CUSTOMER,
      orgId,
      rating,
      displayName: 'Asha',
      photoIds: [],
      status: 'published' as const,
      publishedAt: now,
      version: 1,
      createdAt: now,
      updatedAt: now,
    })),
  );
}

describe('locations (O1, O9)', () => {
  it('are opened, changed, closed and reopened by the seller, each audited', async () => {
    await f.sellerParty();
    const created = await sellerLocation('blr-1');
    expect(created).toMatchObject({ code: 'BLR-1', city: 'Bengaluru', status: 'active' });
    const taken = await f.seller().POST('/v1/orgs/{orgId}/locations', {
      ...sellerPath,
      body: {
        code: 'BLR-1',
        name: 'Again',
        line1: 'x',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560068',
      },
    });
    expect(taken.error?.error.code).toBe('LOCATION_CODE_TAKEN');
    const state = await f.seller().POST('/v1/orgs/{orgId}/locations', {
      ...sellerPath,
      body: {
        code: 'X-1',
        name: 'X',
        line1: 'x',
        city: 'Bengaluru',
        stateCode: 'ZZ',
        pincode: '560068',
      },
    });
    expect(state.error?.error.code).toBe('STATE_UNKNOWN');

    const path = { params: { path: { orgId: SELLER, locationId: created.id } } };
    const closed = await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      ...path,
      body: { status: 'closed', name: 'Old warehouse' },
    });
    expect(closed.data).toMatchObject({
      status: 'closed',
      name: 'Old warehouse',
      city: 'Bengaluru',
    });
    const reopened = await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      ...path,
      body: { status: 'active' },
    });
    expect(reopened.data?.status).toBe('active');
    const listed = await f.seller().GET('/v1/orgs/{orgId}/locations', sellerPath);
    expect(listed.data?.locations.map((l) => l.code)).toEqual(['BLR-1']);
    expect((await audits('commerce.location.')).map((a) => a.action).sort()).toEqual([
      'commerce.location.closed',
      'commerce.location.created',
      'commerce.location.reopened',
    ]);
    // A location keeps its code and city (database guard).
    await expect(
      h.service.db.execute(
        sql`update commerce_locations set city = 'Mysuru' where id = ${created.id}`,
      ),
    ).rejects.toThrow();
  });

  it('belong to one seller: another’s is absent, another organisation is refused', async () => {
    await f.sellerParty();
    await f.sellerParty(SELLER_TWO, { legalName: 'Second Seller LLP' });
    const theirs = await opsLocation(SELLER_TWO, 'MYS-1', 'Mysuru');
    const mine = await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { orgId: SELLER, locationId: theirs.id } },
      body: { status: 'closed' },
    });
    expect(mine.error?.error.code).toBe('LOCATION_NOT_FOUND');
    const elsewhere = await f.seller().POST('/v1/orgs/{orgId}/locations', {
      params: { path: { orgId: SELLER_TWO } },
      body: {
        code: 'X-1',
        name: 'X',
        line1: 'x',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560068',
      },
    });
    expect(elsewhere.response.status).toBe(403);
    const support = await h.client('staff-support').POST('/admin/commerce/locations', {
      body: {
        sellerOrgId: SELLER,
        code: 'X-1',
        name: 'X',
        line1: 'x',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560068',
      },
    });
    expect(support.response.status).toBe(403);
    const vendor = await f.admin().POST('/admin/commerce/locations', {
      body: {
        sellerOrgId: ORG_A,
        code: 'X-1',
        name: 'X',
        line1: 'x',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560068',
      },
    });
    expect(vendor.error?.error.code).toBe('NOT_A_SELLER');
  });
});

describe('offers (O2, O9, O10)', () => {
  it('are saved whole by the seller, with stock movements, and a repeat changes nothing', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const first = await saveOffer(tiles, place.id, { stock: 40, mrpPaise: '118000', leadDays: 2 });
    expect(first.data?.outcome, JSON.stringify(first.error)).toBe('created');
    expect(first.data?.offer).toMatchObject({
      sku: 'TILE-600-GRY',
      locationCode: 'BLR-1',
      city: 'Bengaluru',
      leadDays: 2,
      stock: { tracked: true, onHand: 40, reserved: 0, available: 40 },
      lowStock: false,
    });
    const again = await saveOffer(tiles, place.id, { stock: 40, mrpPaise: '118000', leadDays: 2 });
    expect(again.data?.outcome).toBe('unchanged');
    const fewer = await saveOffer(tiles, place.id, { stock: 30, mrpPaise: '118000', leadDays: 2 });
    expect(fewer.data?.outcome).toBe('updated');
    const id = first.data!.offer.id;
    const moves = await f.seller().GET('/v1/orgs/{orgId}/offers/{offerId}/movements', {
      params: { path: { orgId: SELLER, offerId: id } },
    });
    expect(moves.data?.movements.map((m) => [m.kind, m.source, m.onHandDelta])).toEqual([
      ['set', 'edit', -10],
      ['set', 'edit', 40],
    ]);
    await expectLedgerBalanced(id);
    expect(await audits('commerce.offer.saved')).toHaveLength(2);

    // The price list's own routes still read only its city-wide rows (offers.md Q1).
    const priceList = await f.seller().GET('/v1/orgs/{orgId}/price-list', sellerPath);
    expect(priceList.data?.items).toHaveLength(2);
    const offers = await f.seller().GET('/v1/orgs/{orgId}/offers', sellerPath);
    expect(offers.data?.offers.map((o) => o.locationCode).sort()).toEqual(['BLR-1', null, null]);
  });

  it('lists a seller’s offers by pages, each offer once, until no cursor follows', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    expect((await saveOffer(tiles, place.id, { stock: 40 })).data?.outcome).toBe('created');
    const all = (await f.seller().GET('/v1/orgs/{orgId}/offers', sellerPath)).data;
    expect(all?.nextCursor).toBeNull();
    const total = all?.offers.length ?? 0;
    expect(total).toBeGreaterThan(1);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page <= total; page += 1) {
      const { data } = await f.seller().GET('/v1/orgs/{orgId}/offers', {
        params: {
          path: sellerPath.params.path,
          query: { limit: 1, ...(cursor ? { cursor } : {}) },
        },
      });
      expect(data?.offers).toHaveLength(1);
      seen.push(data!.offers[0]!.id);
      if (!data?.nextCursor) break;
      cursor = data.nextCursor;
    }
    expect(seen).toEqual(all?.offers.map((o) => o.id));
  });

  it('creates one offer when the same new offer is saved twice at once', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const saves = await Promise.all([1, 2, 3].map(() => saveOffer(tiles, place.id, { stock: 4 })));
    // Each save either created it, found it already there, or was told to try again; none failed.
    for (const save of saves) {
      expect(save.data?.outcome ?? save.error?.error.code, JSON.stringify(save.error)).toMatch(
        /^(created|unchanged|OFFER_CONFLICT)$/,
      );
    }
    const located = (
      await f.seller().GET('/v1/orgs/{orgId}/offers', sellerPath)
    ).data!.offers.filter((o) => o.locationId === place.id);
    expect(located).toHaveLength(1);
    await expectLedgerBalanced(located[0]!.id);
  });

  it('refuses a price above the MRP, a closed location and another seller’s', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    // ₹1,000 + 18% GST is ₹1,180.
    const mrp = await saveOffer(tiles, place.id, { mrpPaise: '117999' });
    expect(mrp.error?.error.code).toBe('OFFER_INVALID');
    expect((mrp.error?.error.details as { problems: { code: string }[] }).problems).toEqual([
      expect.objectContaining({ code: 'above_mrp', field: 'mrp' }),
    ]);
    const threshold = await saveOffer(tiles, place.id, { lowStockThreshold: 5 });
    expect(threshold.error?.error.code).toBe('OFFER_INVALID');
    const unknown = await saveOffer('var_01M4T000000000000000000000', place.id);
    expect(unknown.error?.error.code).toBe('VARIANT_NOT_FOUND');
    await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { orgId: SELLER, locationId: place.id } },
      body: { status: 'closed' },
    });
    expect((await saveOffer(tiles, place.id)).error?.error.code).toBe('LOCATION_CLOSED');

    // Approved for materials (seller-hub.md S2), as the anchor seller is by setUp.
    await f.sellerParty(SELLER_TWO, { legalName: 'Second Seller LLP' }, { approve: true });
    const theirPlace = await opsLocation(SELLER_TWO, 'BLR-9');
    const theirs = await opsOffer(SELLER_TWO, tiles, theirPlace.id, { stock: 5 });
    expect((await saveOffer(tiles, theirPlace.id)).error?.error.code).toBe('LOCATION_NOT_FOUND');
    const peek = await f.seller().GET('/v1/orgs/{orgId}/offers/{offerId}/movements', {
      params: { path: { orgId: SELLER, offerId: theirs.id } },
    });
    expect(peek.response.status).toBe(404);
    const other = await f.seller().GET('/v1/orgs/{orgId}/offers', {
      params: { path: { orgId: SELLER_TWO } },
    });
    expect(other.response.status).toBe(403);
    // An offer keeps its seller and is withdrawn, never deleted (database guard).
    await expect(
      h.service.db.execute(sql`delete from commerce_price_items where id = ${theirs.id}`),
    ).rejects.toThrow();
  });

  it('answer the price with GST, and flag it above the catalogue’s MRP when none is declared', async () => {
    const { tiles } = await f.setUp();
    await h.service.db
      .update(catalogueVariants)
      .set({ mrpPaise: 110_000n })
      .where(eq(catalogueVariants.id, tiles));
    const place = await sellerLocation();
    const located = async () =>
      (
        await f.seller().GET('/v1/orgs/{orgId}/offers', {
          params: { path: { orgId: SELLER }, query: { locationId: place.id } },
        })
      ).data!.offers[0];
    // ₹1,000 + 18% GST is ₹1,180, above the catalogue's ₹1,100.
    await saveOffer(tiles, place.id);
    expect(await located()).toMatchObject({ priceWithGstPaise: '118000', problems: ['above_mrp'] });
    // The MRP printed on the seller's stock is the one held (O10), so the catalogue's is not.
    await saveOffer(tiles, place.id, { mrpPaise: '118000' });
    expect(await located()).toMatchObject({ priceWithGstPaise: '118000', problems: [] });
  });

  it('holds the MRP to the price with GST and the levies in force (O10, R3-16)', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    await sellerLocation('BLR-2');
    await cessInForce(h);
    // Before the cess's date: ₹1,000 + 18% GST is ₹1,180, at the MRP, as before.
    const before = await saveOffer(tiles, place.id, { mrpPaise: '118000' });
    expect(before.response.status, JSON.stringify(before.error)).toBe(200);
    const offerId = before.data!.offer.id;

    // From it, a box also bears 1% cess and ₹5: ₹1,195 with every tax, above an MRP of ₹1,180.
    h.clock.set(CESS_AFTER);
    const saved = await saveOffer(tiles, place.id, { mrpPaise: '118000' });
    expect(saved.error?.error.code).toBe('OFFER_INVALID');
    expect((saved.error?.error.details as { problems: { code: string }[] }).problems).toEqual([
      expect.objectContaining({ code: 'above_mrp', field: 'mrp' }),
    ]);
    const atMrp = await saveOffer(tiles, place.id, { mrpPaise: '119500' });
    expect(atMrp.response.status, JSON.stringify(atMrp.error)).toBe(200);

    // A patch (seller API, K5) is held to the same price in the offer's unit.
    await expect(
      commerce().offers.patch(SELLER, offerId, { mrpPaise: 119_499n }, actor),
    ).rejects.toMatchObject({ code: 'OFFER_INVALID' });
    expect((await offerRow(offerId)).mrpPaise).toBe(119_500n);

    // So is each row of a file: the levies are asked once per HSN and unit.
    const file = [
      'sku,location_code,price,mrp,unit',
      'TILE-600-GRY,BLR-1,1000,1180,BOX',
      'TILE-600-GRY,BLR-2,1000,1195,BOX',
    ].join('\n');
    const dry = await sync(file, true);
    expect(dry.response.status, JSON.stringify(dry.error)).toBe(200);
    expect(dry.data?.results.map((r) => [r.outcome, r.problems.map((p) => p.code)])).toEqual([
      ['failed', ['above_mrp']],
      ['create', []],
    ]);
  });
});

describe('the file sync (O8)', () => {
  const HEADER =
    'sku,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity,low_stock_at';

  it('checks on a dry run, applies valid rows, reports each bad one, and is idempotent', async () => {
    await f.setUp();
    await sellerLocation('BLR-1');
    const closed = await sellerLocation('BLR-2');
    await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { orgId: SELLER, locationId: closed.id } },
      body: { status: 'closed' },
    });
    const file = [
      HEADER,
      'TILE-600-GRY,BLR-1,950,1180,40,2,1,100,10',
      'ADH-20,blr-1,380.50,,,,2,,',
      'NOPE-1,BLR-1,10,,,,,,',
      'TILE-600-GRY,BLR-9,10,,,,,,',
      'ADH-20,BLR-2,10,,,,,,',
      'TILE-600-GRY,BLR-1,1,,,,,,',
      'TILE-600-GRY,BLR-2,abc,,,,,,',
    ].join('\n');

    const dry = await sync(file, true);
    expect(dry.response.status, JSON.stringify(dry.error)).toBe(200);
    expect(dry.data?.results.map((r) => [r.line, r.outcome])).toEqual([
      [2, 'create'],
      [3, 'create'],
      [4, 'failed'],
      [5, 'failed'],
      [6, 'failed'],
      [7, 'failed'],
      [8, 'failed'],
    ]);
    // Nothing was written: only the price list's two rows.
    expect((await f.seller().GET('/v1/orgs/{orgId}/offers', sellerPath)).data?.offers).toHaveLength(
      2,
    );

    const applied = await sync(file);
    const results = applied.data!.results;
    expect(results.map((r) => [r.line, r.outcome, r.problems.map((p) => p.code)])).toEqual([
      [2, 'created', []],
      [3, 'created', []],
      [4, 'failed', ['sku_unknown']],
      [5, 'failed', ['location_unknown']],
      [6, 'failed', ['location_closed']],
      [7, 'failed', ['duplicate']],
      [8, 'failed', ['price_invalid']],
    ]);
    const tile = await offerRow(results[0]!.offerId!);
    expect(tile).toMatchObject({
      pricePaise: 95_000n,
      mrpPaise: 118_000n,
      stockTracked: true,
      stockOnHand: 40,
      leadDays: 2,
      maxQuantity: 100,
      lowStockThreshold: 10,
      unit: 'NOS',
    });
    const adhesive = await offerRow(results[1]!.offerId!);
    expect(adhesive).toMatchObject({ pricePaise: 38_050n, stockTracked: false, minQuantity: 2 });

    // The same file again changes nothing: no audit rows, no movements.
    const before = [
      (await audits('commerce.offer.saved')).length,
      (await h.service.db.select().from(commerceStockMovements)).length,
    ];
    const rerun = await sync(file);
    expect(rerun.data?.results.slice(0, 2).map((r) => r.outcome)).toEqual([
      'unchanged',
      'unchanged',
    ]);
    expect([
      (await audits('commerce.offer.saved')).length,
      (await h.service.db.select().from(commerceStockMovements)).length,
    ]).toEqual(before);
    await expectLedgerBalanced(tile.id);
  });

  it('refuses a file it cannot read, and is Ops’ to run for a seller', async () => {
    await f.setUp();
    await opsLocation(SELLER, 'BLR-1');
    const bad = await sync('sku,price\nTILE-600-GRY,10');
    expect(bad.error?.error.code).toBe('SYNC_FILE_INVALID');
    const ops = await f.admin().POST('/admin/commerce/offers/sync', {
      body: { sellerOrgId: SELLER, csv: `${HEADER}\nTILE-600-GRY,BLR-1,900,,5,,,,`, dryRun: false },
    });
    expect(ops.data?.results[0]).toMatchObject({ outcome: 'created' });
    const support = await h.client('staff-support').POST('/admin/commerce/offers/sync', {
      body: { sellerOrgId: SELLER, csv: `${HEADER}\nTILE-600-GRY,BLR-1,900,,5,,,,`, dryRun: true },
    });
    expect(support.response.status).toBe(403);
  });
});

describe('reservations (O2, O6)', () => {
  async function trackedOffer(stock: number, threshold?: number) {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const res = await saveOffer(tiles, place.id, {
      stock,
      ...(threshold !== undefined ? { lowStockThreshold: threshold } : {}),
    });
    return res.data!.offer.id;
  }

  it('never oversell when checkouts reserve the last units at once', async () => {
    const offerId = await trackedOffer(7);
    const quantities = [2, 3, 1, 2, 1, 3, 2, 1];
    const tries = await Promise.allSettled(
      quantities.map((quantity) =>
        commerce().stock.reserve({ offerId, quantity, ref: randomUUID() }, actor),
      ),
    );
    const held = tries.flatMap((t, i) => (t.status === 'fulfilled' ? [quantities[i]!] : []));
    const refused = tries.flatMap((t) =>
      t.status === 'rejected' ? [t.reason as { code: string }] : [],
    );
    const total = held.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(7);
    expect(refused.length).toBeGreaterThan(0);
    expect(new Set(refused.map((r) => r.code))).toEqual(new Set(['OUT_OF_STOCK']));
    // Each refusal was for more than what was left once the others had taken theirs.
    const offer = await offerRow(offerId);
    expect(offer.stockReserved).toBe(total);
    expect(offer.stockOnHand).toBe(7);
    for (const [i, t] of tries.entries()) {
      if (t.status === 'rejected') expect(quantities[i]).toBeGreaterThan(7 - total);
    }
    await expectLedgerBalanced(offerId);
  });

  it('are made once per reference, then released or sold, and expire', async () => {
    const offerId = await trackedOffer(10, 6);
    const stock = commerce().stock;
    const first = await stock.reserve({ offerId, quantity: 3, ref: 'chk_1:1' }, actor);
    const replay = await stock.reserve({ offerId, quantity: 3, ref: 'chk_1:1' }, actor);
    expect(replay.id).toBe(first.id);
    await expect(
      stock.reserve({ offerId, quantity: 4, ref: 'chk_1:1' }, actor),
    ).rejects.toMatchObject({
      code: 'RESERVATION_REF_TAKEN',
    });
    await expect(
      stock.reserve({ offerId, quantity: 11, ref: 'chk_1:2' }, actor),
    ).rejects.toMatchObject({
      code: 'OUT_OF_STOCK',
    });

    const released = await stock.release('chk_1:1', actor);
    expect(released.status).toBe('released');
    expect((await stock.release('chk_1:1', actor)).status).toBe('released');
    await expect(stock.sell('chk_1:1', actor)).rejects.toMatchObject({
      code: 'RESERVATION_RELEASED',
    });
    expect(await offerRow(offerId)).toMatchObject({ stockOnHand: 10, stockReserved: 0 });

    // Sold: on hand and reserved drop together; 6 left is the threshold, so one alert.
    await stock.reserve({ offerId, quantity: 4, ref: 'chk_2:1' }, actor);
    const sold = await stock.sell('chk_2:1', actor);
    expect(sold.status).toBe('sold');
    expect((await stock.sell('chk_2:1', actor)).status).toBe('sold');
    await expect(stock.release('chk_2:1', actor)).rejects.toMatchObject({
      code: 'RESERVATION_SOLD',
    });
    expect(await offerRow(offerId)).toMatchObject({ stockOnHand: 6, stockReserved: 0 });
    expect(await f.events(LOW_STOCK)).toEqual([
      {
        offerId,
        sellerOrgId: SELLER,
        variantId: expect.stringMatching(/^var_/),
        locationId: expect.stringMatching(/^slo_/),
      },
    ]);

    // A hold left behind is released by the sweep once its time passes.
    await stock.reserve({ offerId, quantity: 2, ref: 'chk_3:1', holdMinutes: 30 }, actor);
    h.clock.advance(29 * 60_000);
    await commerce().sweep();
    expect((await offerRow(offerId)).stockReserved).toBe(2);
    h.clock.advance(2 * 60_000);
    await commerce().sweep();
    const [expired] = await h.service.db
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.ref, 'chk_3:1'));
    expect(expired?.status).toBe('released');
    expect((await offerRow(offerId)).stockReserved).toBe(0);
    const kinds = (await commerce().stock.movements(offerId)).map((m) => [m.kind, m.source]);
    expect(kinds[0]).toEqual(['released', 'expiry']);
    await expectLedgerBalanced(offerId);
    // The log is append-only (database guard).
    await expect(
      h.service.db.execute(sql`update commerce_stock_movements set on_hand_delta = 0`),
    ).rejects.toThrow();
  });

  it('hold untracked stock without counting it, and keep tracked stock above what is held', async () => {
    const { tiles } = await f.setUp();
    const [cityWide] = (
      await f.seller().GET('/v1/orgs/{orgId}/price-list', sellerPath)
    ).data!.items.filter((i) => i.variantId === tiles);
    const stock = commerce().stock;
    const held = await stock.reserve(
      { offerId: cityWide!.id, quantity: 500, ref: 'chk_9:1' },
      actor,
    );
    expect(held).toMatchObject({ counted: false, status: 'held' });
    expect(await offerRow(cityWide!.id)).toMatchObject({ stockTracked: false, stockReserved: 0 });

    const place = await sellerLocation();
    const tracked = (await saveOffer(tiles, place.id, { stock: 5 })).data!.offer.id;
    await stock.reserve({ offerId: tracked, quantity: 4, ref: 'chk_9:2' }, actor);
    const below = await saveOffer(tiles, place.id, { stock: 3 });
    expect((below.error?.error.details as { problems: { code: string }[] }).problems[0]?.code).toBe(
      'stock_below_reserved',
    );
    const untrack = await saveOffer(tiles, place.id, { stock: null });
    expect(untrack.error?.error.code).toBe('OFFER_INVALID');
  });
});

describe('low-stock alerts (O7)', () => {
  it('go out once per crossing, re-arm above the threshold, and list for Ops', async () => {
    await f.setUp();
    await sellerLocation('BLR-1');
    const HEAD = 'sku,location_code,price,stock,low_stock_at';
    const at = (n: number) => sync(`${HEAD}\nTILE-600-GRY,BLR-1,950,${n},10`);
    await at(12);
    expect(await f.events(LOW_STOCK)).toHaveLength(0);
    await at(10);
    expect(await f.events(LOW_STOCK)).toHaveLength(1);
    await at(8);
    await at(3);
    expect(await f.events(LOW_STOCK)).toHaveLength(1);
    const low = await f
      .admin()
      .GET('/admin/commerce/offers', { params: { query: { lowStock: 'true' } } });
    expect(low.data?.offers.map((o) => [o.sku, o.stock.onHand, o.lowStock])).toEqual([
      ['TILE-600-GRY', 3, true],
    ]);
    await at(15);
    const offer = (
      await f.seller().GET('/v1/orgs/{orgId}/offers', {
        params: { path: { orgId: SELLER }, query: { lowStock: 'true' } },
      })
    ).data!.offers;
    expect(offer).toEqual([]);
    await at(9);
    expect(await f.events(LOW_STOCK)).toHaveLength(2);
    const alerts = await audits('commerce.offer.low_stock');
    expect(alerts).toHaveLength(2);
    const none = await f.admin().GET('/admin/commerce/offers', {});
    expect(none.response.status).toBe(400);
  });
});

describe('the buy box (O4, O5)', () => {
  /** Four sellers' tiles in Bengaluru and one in Mysuru (offers.md §1). */
  async function market() {
    const { tiles } = await f.setUp();
    // Both approved for materials (seller-hub.md S2), as the anchor seller is by setUp.
    await f.sellerParty(
      SELLER_TWO,
      { legalName: 'Second Seller LLP', gstin: '29AABCS1234Q1Z5' },
      { approve: true },
    );
    await f.sellerParty(
      SELLER_THREE,
      { legalName: 'Third Seller LLP', payoutStatus: 'none' },
      { approve: true },
    );
    const blr = await opsLocation(SELLER_TWO, 'BLR-1');
    const mys = await opsLocation(SELLER_TWO, 'MYS-1', 'Mysuru');
    const three = await opsLocation(SELLER_THREE, 'BLR-1');
    // The same price and delivery as the anchor seller's price-list row, but well rated.
    const two = await opsOffer(SELLER_TWO, tiles, blr.id, {
      pricePaise: '100000',
      stock: 50,
      leadDays: 1,
    });
    const far = await opsOffer(SELLER_TWO, tiles, mys.id, { pricePaise: '80000' });
    const cheap = await opsOffer(SELLER_THREE, tiles, three.id, { pricePaise: '50000' });
    await reviews(SELLER_TWO, [5, 5, 4]);
    // Too few reviews to count: neutral, like no reviews.
    await reviews(SELLER, [1, 1]);
    const [anchor] = (
      await f.seller().GET('/v1/orgs/{orgId}/price-list', sellerPath)
    ).data!.items.filter((i) => i.variantId === tiles);
    return { tiles, two, far, cheap, anchor: anchor!, blr };
  }

  it('picks in the documented order and shows who sells, without signing in', async () => {
    const { tiles, two, far, cheap, anchor } = await market();
    const res = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: tiles }, query: { city: 'bengaluru', quantity: 10 } },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    // Price ties, delivery ties, the rating decides (4.7 against neutral 3.0).
    // The price with GST is the server's (R2-73): per unit, and the asked quantity's line.
    expect(res.data?.winner).toMatchObject({
      offerId: two.id,
      sellerOrgId: SELLER_TWO,
      deliveryDays: 1,
      unitWithGstPaise: '118000',
      lineGstPaise: '180000',
      lineTotalPaise: '1180000',
    });
    expect(res.data?.others.map((o) => o.offerId)).toEqual([anchor.id]);
    expect(res.data?.sellers.map((s) => s.orgId)).toEqual([SELLER_TWO, SELLER]);
    expect(JSON.stringify(res.data)).not.toContain('available');

    const ops = await f.admin().GET('/admin/commerce/buy-box', {
      params: { query: { variantId: tiles, city: 'Bengaluru', quantity: 10 } },
    });
    expect(ops.data?.winner).toMatchObject({ offerId: two.id, ratingTenths: 47, available: 50 });
    expect(ops.data?.others[0]).toMatchObject({
      offerId: anchor.id,
      ratingTenths: 30,
      available: null,
    });
    expect(Object.fromEntries(ops.data!.excluded.map((e) => [e.offerId, e.reasons]))).toEqual({
      [far.id]: ['not_serviceable'],
      [cheap.id]: ['seller_ineligible'],
    });

    // More than the tracked stock: the untracked anchor offer wins.
    const many = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: tiles }, query: { city: 'Bengaluru', quantity: 60 } },
    });
    expect(many.data?.winner?.offerId).toBe(anchor.id);
    expect(many.data?.others).toEqual([]);
  });

  it('drops a closed location’s offers and an ineligible seller’s at once', async () => {
    const { tiles, two, anchor, blr } = await market();
    await f.admin().PUT('/admin/commerce/locations/{locationId}', {
      params: { path: { locationId: blr.id } },
      body: { status: 'closed' },
    });
    const ask = () =>
      f.admin().GET('/admin/commerce/buy-box', {
        params: { query: { variantId: tiles, city: 'Bengaluru', quantity: 1 } },
      });
    const closed = await ask();
    expect(closed.data?.winner?.offerId).toBe(anchor.id);
    expect(closed.data?.excluded.find((e) => e.offerId === two.id)?.reasons).toEqual([
      'location_closed',
    ]);
    await h.service.db.execute(
      sql`update network_parties set payout_status = 'none' where org_id = ${SELLER}`,
    );
    const none = await ask();
    expect(none.data?.winner).toBeNull();
    const unknown = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: {
        path: { variantId: 'var_01M4T000000000000000000000' },
        query: { city: 'Bengaluru' },
      },
    });
    expect(unknown.data).toMatchObject({ winner: null, others: [], sellers: [], quantity: 1 });
  });
});

// A project's materials orders are the link between the products (editions.md §5 L11): Combined only.
describe.runIf(partOn(DEFAULT_EDITION, 'link.projectMaterials'))(
  'materials orders read the same offers (offers.md Q1)',
  () => {
    it('take the seller’s best live offer that can serve each line', async () => {
      const { tiles } = await f.setUp();
      const place = await sellerLocation();
      // Cheaper than the price-list row (₹1,000), but only 5 boxes tracked.
      await saveOffer(tiles, place.id, { pricePaise: '90000', stock: 5 });
      const item = await f.listItem(tiles, 10);
      const preview = (quantity: number) =>
        f.customer().POST('/v1/projects/{projectId}/materials-orders/preview', {
          params: { path: { projectId: PROJECT } },
          body: { sellerOrgId: SELLER, lines: [{ itemId: item, quantity }] },
        });
      expect((await preview(4)).data?.lines[0]?.unitPricePaise).toBe('90000');
      expect((await preview(10)).data?.lines[0]?.unitPricePaise).toBe('100000');
      // The materials list shows one offer per seller: its best for the minimum.
      const list = await f.customer().GET('/v1/projects/{projectId}/materials', {
        params: { path: { projectId: PROJECT } },
      });
      expect(list.data?.items[0]?.offers.map((o) => [o.sellerOrgId, o.pricePaise])).toEqual([
        [SELLER, '90000'],
      ]);
      // Withdrawing the city-wide row leaves the located offer, whose stock then refuses 10.
      await f.admin().PUT('/admin/commerce/price-list', {
        body: {
          sellerOrgId: SELLER,
          city: 'Bengaluru',
          items: [{ variantId: tiles, pricePaise: '100000', unit: 'BOX', status: 'withdrawn' }],
        },
      });
      expect((await preview(10)).error?.error.code).toBe('OUT_OF_STOCK');
    });
  },
);

describe('stock freshness and reasoned adjustments (§3.1, TD-08a)', () => {
  const HOUR = 3_600_000;
  const HEADER =
    'sku,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity,low_stock_at';
  const adjust = (offerId: string, body: Record<string, unknown>, key?: string) =>
    f.seller().POST('/v1/orgs/{orgId}/offers/{offerId}/adjustments', {
      params: { path: { orgId: SELLER, offerId } },
      body: body as never,
      ...(key ? { headers: { 'idempotency-key': key } } : {}),
    });
  const movements = (offerId: string) =>
    h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.offerId, offerId))
      .orderBy(commerceStockMovements.createdAt, commerceStockMovements.id);

  it('keeps the count’s time through a price edit; only a new count moves it', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const counted = h.clock.now();
    const first = await saveOffer(tiles, place.id, { stock: 40 });
    const id = first.data!.offer.id;
    expect(first.data!.offer.stockCounted).toEqual({
      observedAt: counted.toISOString(),
      source: 'manual',
      syncedAt: counted.toISOString(),
    });

    // Seller Hub's form sends every term: a new price with the same count confirms nothing.
    h.clock.advance(HOUR);
    const priced = await saveOffer(tiles, place.id, { stock: 40, pricePaise: '95000' });
    expect(priced.data?.outcome).toBe('updated');
    expect((await offerRow(id)).stockObservedAt).toEqual(counted);
    // Nor does a price through the API, nor a sale.
    await commerce().offers.patch(SELLER, id, { pricePaise: 94_000n }, actor, { source: 'api' });
    const held = await commerce().stock.reserve(
      { offerId: id, quantity: 2, ref: 'chk_f:1' },
      actor,
    );
    await commerce().stock.sell(held.ref, actor);
    const sold = await offerRow(id);
    expect(sold).toMatchObject({ stockOnHand: 38, stockSource: 'manual' });
    expect(sold.stockObservedAt).toEqual(counted);
    expect(sold.stockMovedAt).toEqual(h.clock.now());

    // A changed count does, and so does the API repeating the count it has.
    h.clock.advance(HOUR);
    const recount = await saveOffer(tiles, place.id, { stock: 36, pricePaise: '94000' });
    expect(recount.data!.offer.stockCounted?.observedAt).toBe(h.clock.now().toISOString());
    h.clock.advance(HOUR);
    const same = await commerce().offers.patch(SELLER, id, { stock: 36 }, actor, { source: 'api' });
    expect(same.outcome).toBe('unchanged');
    expect(await offerRow(id)).toMatchObject({
      stockSource: 'api',
      stockObservedAt: h.clock.now(),
    });
    await expectLedgerBalanced(id);
  });

  it('adjusts with a reason, never below what checkouts hold, and once per key', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const id = (await saveOffer(tiles, place.id, { stock: 10 })).data!.offer.id;
    await commerce().stock.reserve({ offerId: id, quantity: 4, ref: 'chk_adj:1' }, actor);

    const key = randomUUID();
    const cracked = { kind: 'damaged', quantity: 2, reason: 'Two boxes cracked' };
    const damaged = await adjust(id, cracked, key);
    expect(damaged.response.status, JSON.stringify(damaged.error)).toBe(200);
    expect(damaged.data).toMatchObject({
      outcome: 'applied',
      offer: { stock: { onHand: 8, reserved: 4, available: 4 } },
      movement: {
        kind: 'damaged',
        source: 'edit',
        onHandBefore: 10,
        onHandAfter: 8,
        onHandDelta: -2,
        reason: 'Two boxes cracked',
        superseded: null,
      },
    });
    const [row] = (await movements(id)).filter((m) => m.kind === 'damaged');
    expect(row).toMatchObject({ actorType: 'user', reason: 'Two boxes cracked' });
    expect(row!.actorId).toBeTruthy();
    const [audit] = await audits('commerce.stock.adjusted');
    expect(audit!.after).toMatchObject({ kind: 'damaged', before: 10, after: 8 });

    // A retried tap answers the first result and moves nothing again; the key is this request's.
    const again = await adjust(id, cracked, key);
    expect(again.data).toEqual(damaged.data);
    expect((await offerRow(id)).stockOnHand).toBe(8);
    const other = await adjust(id, { ...cracked, quantity: 3 }, key);
    expect(other.error?.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // Four are held by a checkout: neither a count nor a loss may take on hand below them.
    const below = await adjust(id, { kind: 'counted', quantity: 3, reason: 'Shelf count' });
    expect(below.response.status).toBe(409);
    expect(below.error?.error.code).toBe('STOCK_BELOW_RESERVED');
    const loss = await adjust(id, { kind: 'damaged', quantity: 5, reason: 'Water damage' });
    expect(loss.error?.error.code).toBe('STOCK_BELOW_RESERVED');
    expect((await offerRow(id)).stockOnHand).toBe(8);
    const noReason = await adjust(id, { kind: 'received', quantity: 5, reason: '' });
    expect(noReason.response.status).toBe(400);

    // A count confirms the stock even when it matches; one taken before a later receipt is kept.
    const counted = await adjust(id, { kind: 'counted', quantity: 8, reason: 'Matches the shelf' });
    expect(counted.data).toMatchObject({ outcome: 'applied', movement: { onHandDelta: 0 } });
    expect((await offerRow(id)).stockSource).toBe('manual');
    const countedEarlier = h.clock.now().toISOString();
    h.clock.advance(HOUR);
    await adjust(id, { kind: 'received', quantity: 5, reason: 'Lorry from Morbi' });
    const late = await adjust(id, {
      kind: 'counted',
      quantity: 6,
      reason: 'Yesterday’s count, entered late',
      observedAt: countedEarlier,
    });
    expect(late.data).toMatchObject({
      outcome: 'stale_ignored',
      offer: { stock: { onHand: 13 } },
      movement: {
        kind: 'counted',
        onHandDelta: 0,
        observedAt: countedEarlier,
        superseded: { proposedOnHand: 6, newerAt: h.clock.now().toISOString() },
      },
    });
    await expectLedgerBalanced(id);

    // Untracked stock has no count to adjust.
    const [cityWide] = (
      await f.seller().GET('/v1/orgs/{orgId}/price-list', sellerPath)
    ).data!.items.filter((i) => i.variantId === tiles);
    const untracked = await adjust(cityWide!.id, {
      kind: 'received',
      quantity: 1,
      reason: 'Lorry',
    });
    expect(untracked.error?.error.code).toBe('STOCK_UNTRACKED');
  });

  it('keeps out a file’s older count and records the file connector’s runs', async () => {
    await f.setUp();
    await sellerLocation('BLR-1');
    const startedAt = h.clock.now();
    const first = await sync(`${HEADER}\nTILE-600-GRY,BLR-1,950,,40,,,,`);
    const id = first.data!.results[0]!.offerId!;
    expect(first.data!.results[0]).toMatchObject({ outcome: 'created', problems: [] });

    h.clock.advance(HOUR);
    await adjust(id, { kind: 'counted', quantity: 37, reason: 'Shelf count' });
    const exportedAt = new Date(startedAt.getTime() + HOUR / 2).toISOString();
    const old = await f.seller().POST('/v1/orgs/{orgId}/offers/sync', {
      ...sellerPath,
      body: {
        csv: `${HEADER}\nTILE-600-GRY,BLR-1,960,,45,,,,`,
        dryRun: false,
        observedAt: exportedAt,
      },
    });
    // The price applies (nothing newer is known of it); the count is older than the shelf count.
    expect(old.data!.results[0]).toMatchObject({
      outcome: 'updated',
      problems: [{ field: 'stock', code: 'stock_stale' }],
    });
    expect(await offerRow(id)).toMatchObject({ pricePaise: 96_000n, stockOnHand: 37 });
    await expectLedgerBalanced(id);

    const fileSync = async () => {
      const res = await f.seller().GET('/v1/orgs/{orgId}/stock/syncs', sellerPath);
      return res.data!.syncs.find((s) => s.connector === 'file');
    };
    expect(await fileSync()).toMatchObject({
      lastSuccessAt: h.clock.now().toISOString(),
      lastFailureAt: null,
      failures: 0,
    });
    h.clock.advance(HOUR);
    expect((await sync('sku,price\nTILE-600-GRY,10')).error?.error.code).toBe('SYNC_FILE_INVALID');
    await sync(`${HEADER}\nNOPE-1,BLR-1,10,,,,,,`);
    expect(await fileSync()).toMatchObject({
      lastFailureAt: h.clock.now().toISOString(),
      lastFailureCode: 'sku_unknown',
      failures: 2,
    });
    // A dry run is a check, not a run.
    await sync(`${HEADER}\nTILE-600-GRY,BLR-1,960,,37,,,,`, true);
    expect((await fileSync())!.failures).toBe(2);
  });
});

describe('stock freshness shown to buyers and the seller (§3.1, TD-08b)', () => {
  const HOUR = 3_600_000;
  /** The shipped limits (`commerce.stock.fresh_hours.manual`, `.api`). */
  const MANUAL_HOURS = 72;
  const API_HOURS = 24;
  /** The IST calendar date of a moment, as the public buy box gives the count's. */
  const istDay = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

  const shown = async (variantId: string) => {
    const res = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId }, query: { city: 'Bengaluru', quantity: 1 } },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return [res.data!.winner, ...res.data!.others].filter((o) => o !== null);
  };
  const shownOffer = async (variantId: string, offerId: string) =>
    (await shown(variantId)).find((o) => o.offerId === offerId);

  it('reads a count as confirmed within its limit, then stale, and never as a count', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const counted = h.clock.now();
    const saved = await saveOffer(tiles, place.id, { stock: 40 });
    const id = saved.data!.offer.id;
    expect(saved.data!.offer.stockFreshness).toBe('confirmed');

    const fresh = await shown(tiles);
    expect(fresh.find((o) => o.offerId === id)).toMatchObject({
      stockFreshness: 'confirmed',
      stockCountedOn: istDay(counted),
    });
    // The price list's city-wide row tracks no stock: always available, nothing to confirm.
    expect(fresh.find((o) => o.offerId !== id)).toMatchObject({
      stockFreshness: 'untracked',
      stockCountedOn: null,
    });
    // M3: only the date to the public, never the moment a seller's system synced; Ops see it.
    expect(JSON.stringify(fresh)).not.toContain(counted.toISOString());
    const ops = await f.admin().GET('/admin/commerce/buy-box', {
      params: { query: { variantId: tiles, city: 'Bengaluru', quantity: 1 } },
    });
    const opsOffers = [ops.data!.winner, ...ops.data!.others];
    expect(opsOffers.find((o) => o?.offerId === id)).toMatchObject({
      stockCountedAt: counted.toISOString(),
    });

    // A sale moves the stock but confirms nothing: the count only ages.
    const held = await commerce().stock.reserve(
      { offerId: id, quantity: 2, ref: 'chk_fresh:1' },
      actor,
    );
    await commerce().stock.sell(held.ref, actor);
    h.clock.advance(MANUAL_HOURS * HOUR);
    expect((await shownOffer(tiles, id))?.stockFreshness).toBe('confirmed');
    h.clock.advance(1);
    const stale = await shownOffer(tiles, id);
    expect(stale).toMatchObject({ stockFreshness: 'stale', stockCountedOn: istDay(counted) });
    // Q11: freshness and its date, never the count.
    expect(Object.keys(stale!)).not.toContain('available');
    const listed = await f.seller().GET('/v1/orgs/{orgId}/offers', sellerPath);
    expect(listed.data!.offers.find((o) => o.id === id)?.stockFreshness).toBe('stale');

    // A new count confirms it again.
    await saveOffer(tiles, place.id, { stock: 35 });
    expect(await shownOffer(tiles, id)).toMatchObject({
      stockFreshness: 'confirmed',
      stockCountedOn: istDay(h.clock.now()),
    });
  });

  it('holds each source to its own limit, and to the limit in force', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const id = (await saveOffer(tiles, place.id, { stock: 40 })).data!.offer.id;
    // The seller's system confirms the count through the API: its limit is a day, not three.
    await commerce().offers.patch(SELLER, id, { stock: 40 }, actor, { source: 'api' });
    expect((await offerRow(id)).stockSource).toBe('api');
    h.clock.advance(API_HOURS * HOUR + 1);
    expect((await shownOffer(tiles, id))?.stockFreshness).toBe('stale');

    // Ops allow API counts two days: the same count reads as confirmed at once.
    const set = await h.client('staff-settings').POST('/admin/settings/{key}/values', {
      params: { path: { key: 'commerce.stock.fresh_hours.api' } },
      body: { value: 48 },
    });
    expect(set.data, JSON.stringify(set.error)).toMatchObject({ status: 'active', value: 48 });
    expect((await shownOffer(tiles, id))?.stockFreshness).toBe('confirmed');
    const listed = await f.seller().GET('/v1/orgs/{orgId}/offers', sellerPath);
    expect(listed.data!.offers.find((o) => o.id === id)?.stockFreshness).toBe('confirmed');
  });

  it('reads an offer tracked before any count was recorded as unconfirmed', async () => {
    const { tiles } = await f.setUp();
    const place = await sellerLocation();
    const id = (await saveOffer(tiles, place.id, { stock: 12 })).data!.offer.id;
    // As every tracked offer stood before migration 0170: no clock.
    await h.service.db
      .update(commercePriceItems)
      .set({ stockObservedAt: null, stockSource: null, stockSyncedAt: null })
      .where(eq(commercePriceItems.id, id));
    expect(await shownOffer(tiles, id)).toMatchObject({
      stockFreshness: 'unconfirmed',
      stockCountedOn: null,
    });
  });
});
