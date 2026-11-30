// A seller's readiness through the API (docs/design/seller-hub.md §3.1, plan TD-08b): one read
// over its party, verification, categories, brands, pickup addresses and their offers' stock, with
// what is missing and the page that fixes each. Nothing is verified here; each case is set up in
// the tables Network and Commerce keep. Another organisation's readiness is refused.
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commercePriceItems,
  networkBrandAuthorisations,
  networkBrands,
  networkSellerCategories,
} from './schema';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { ORG_A, startHarness, type Harness } from './harness';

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

const HOUR = 3_600_000;
/** The shipped limit for a count made in Seller Hub (`commerce.stock.fresh_hours.manual`). */
const MANUAL_HOURS = 72;
const BRAND_OWNER = 'org_01M4T00000000000000000SEC2';
const orgPath = { params: { path: { orgId: SELLER } } };

const read = (token = 'seller-owner', orgId = SELLER) =>
  h.client(token).GET('/v1/orgs/{orgId}/network/readiness', {
    params: { path: { orgId } },
  });

async function readiness() {
  const res = await read();
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

/** A pickup address of the seller, with or without someone for the carrier to ask for. */
async function location(code: string, contact: boolean) {
  const res = await f.seller().POST('/v1/orgs/{orgId}/locations', {
    ...orgPath,
    body: {
      code,
      name: `${code} warehouse`,
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
      ...(contact ? { pickupContact: { name: 'Ravi Kumar', phone: '9876543210' } } : {}),
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

describe('seller readiness (seller-hub.md §3.1)', () => {
  it('asks a business that has not applied for its details only', async () => {
    expect(await readiness()).toEqual({
      ready: false,
      party: null,
      categories: { approved: [], requested: [], refused: [] },
      origins: [],
      brands: [],
      authorisations: [],
      missing: [{ code: 'business_details', page: 'business', locationId: null, count: null }],
    });
  });

  it('names a draft’s unverified details, an address without a contact, no category', async () => {
    await f.sellerParty(SELLER, {
      status: 'draft',
      verifiedAt: null,
      panVerifiedAt: null,
      gstinVerifiedAt: null,
      registeredAddress: null,
      payoutStatus: 'none',
    });
    const place = await location('BLR-1', false);
    const view = await readiness();
    expect(view.ready).toBe(false);
    expect(view.party).toMatchObject({
      status: 'draft',
      panVerified: false,
      gstinVerified: false,
      registeredAddress: false,
      payoutStatus: 'none',
    });
    expect(view.origins).toEqual([
      expect.objectContaining({
        locationId: place.id,
        code: 'BLR-1',
        status: 'active',
        pickupContact: false,
        permitted: false,
      }),
    ]);
    expect(view.missing).toEqual([
      { code: 'pan_unverified', page: 'business', locationId: null, count: null },
      { code: 'gstin_unverified', page: 'business', locationId: null, count: null },
      { code: 'registered_address', page: 'business', locationId: null, count: null },
      { code: 'pickup_contact', page: 'locations', locationId: place.id, count: null },
      { code: 'category', page: 'categories', locationId: null, count: null },
      { code: 'application_unsent', page: 'review', locationId: null, count: null },
    ]);
  });

  it('asks a verified seller for an open address and its payout account', async () => {
    await f.sellerParty(SELLER, { payoutStatus: 'none' });
    const closed = await location('OLD-1', true);
    const shut = await f.seller().PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { orgId: SELLER, locationId: closed.id } },
      body: { status: 'closed' },
    });
    expect(shut.response.status, JSON.stringify(shut.error)).toBe(200);
    const view = await readiness();
    expect(view.origins).toEqual([
      expect.objectContaining({ status: 'closed', pickupContact: true, permitted: false }),
    ]);
    expect(view.missing.map((m) => m.code)).toEqual([
      'pickup_address',
      'category',
      'payout_account',
    ]);
  });

  it('shows a ready seller its categories, origins, brands and the counts to confirm', async () => {
    const { tiles, root } = await f.setUp();
    await f.sellerParty(BRAND_OWNER, {
      legalName: 'Kajaria Brand Owner Ltd',
      gstin: '29AABCS1234Q1Z5',
    });
    const now = h.clock.now();
    // A rejected request with Ops' note, beside the approval setUp made.
    await h.service.db.insert(networkSellerCategories).values({
      orgId: SELLER,
      categoryId: await f.category('lighting'),
      status: 'rejected',
      requestedBy: 'usr_seller',
      requestedAt: now,
      decisionNote: 'We need the BIS licence first.',
      decidedBy: 'usr_ops',
      decidedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const brandId = newId('brn');
    await h.service.db.insert(networkBrands).values({
      id: brandId,
      orgId: BRAND_OWNER,
      name: 'Kajaria',
      nameKey: 'kajaria',
      trademarkNumber: '1234567',
      status: 'verified',
      createdBy: 'usr_owner',
      createdAt: now,
      updatedAt: now,
    });
    await h.service.db.insert(networkBrandAuthorisations).values({
      id: newId('bau'),
      brandId,
      partnerOrgId: SELLER,
      role: 'distributor',
      stateCodes: ['29', '32'],
      status: 'active',
      createdBy: 'usr_owner',
      createdAt: now,
    });
    const place = await location('BLR-1', true);
    const saved = await f.seller().PUT('/v1/orgs/{orgId}/offers', {
      ...orgPath,
      body: { variantId: tiles, locationId: place.id, pricePaise: '100000', unit: 'BOX', stock: 9 },
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);

    const fresh = await readiness();
    expect(fresh.ready).toBe(true);
    expect(fresh.missing).toEqual([]);
    expect(fresh.party).toMatchObject({
      status: 'verified',
      panVerified: true,
      gstinVerified: true,
      registeredAddress: true,
      payoutStatus: 'activated',
    });
    expect(fresh.categories.approved).toContainEqual({ categoryId: root, name: 'materials' });
    expect(fresh.categories.refused).toEqual([
      expect.objectContaining({
        name: 'lighting',
        status: 'rejected',
        decisionNote: 'We need the BIS licence first.',
      }),
    ]);
    expect(fresh.authorisations).toEqual([
      { brandId, brand: 'Kajaria', role: 'distributor', stateCodes: ['29', '32'], tier: null },
    ]);
    // A claim is the brand owner's, not the distributor's.
    expect(fresh.brands).toEqual([]);
    expect(fresh.origins).toEqual([
      expect.objectContaining({
        locationId: place.id,
        permitted: true,
        stock: { confirmed: 1, stale: 0, unconfirmed: 0, untracked: 0 },
      }),
    ]);

    // Past the limit the count asks to be confirmed; the seller stays ready to sell.
    h.clock.advance(MANUAL_HOURS * HOUR + 1);
    const aged = await readiness();
    expect(aged.ready).toBe(true);
    expect(aged.missing).toEqual([
      { code: 'stock_unconfirmed', page: 'offers', locationId: place.id, count: 1 },
    ]);
    // An offer off sale asks nothing.
    await h.service.db
      .update(commercePriceItems)
      .set({ status: 'withdrawn' })
      .where(eq(commercePriceItems.sellerOrgId, SELLER));
    expect((await readiness()).missing).toEqual([]);
  });

  it('is read by the seller’s members, and refused to another organisation', async () => {
    await f.sellerParty(SELLER);
    expect((await read('seller-member')).response.status).toBe(200);
    const elsewhere = await read('org-owner');
    expect(elsewhere.response.status).toBe(403);
    const two = await read('seller-two-owner');
    expect(two.response.status).toBe(403);
  });

  it('refuses a business that joined the network as another kind', async () => {
    await f.sellerParty(ORG_A, { kind: 'vendor', legalName: 'Asha Interiors' });
    const res = await read('org-owner', ORG_A);
    expect(res.response.status).toBe(422);
    expect(res.error?.error.code).toBe('NOT_A_SELLER');
  });
});
