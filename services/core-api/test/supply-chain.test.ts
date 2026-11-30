// Supply-chain roles (docs/design/supply-chain.md §8): the plan's verify (a brand authorises a
// distributor and a dealer; the dealer orders upstream at its tier; delivered; the invoice carries
// both GSTINs; an unauthorised dealer cannot buy the brand's restricted lines), and who may do what:
// a brand only on its own organisation, a distributor seeing only its own dealers' prices, the
// restricted-line check on the server at cart and checkout, by region; a cap on B2B discounts
// (NET-4) and the routes' per-person rate limits (NET-3).
import { randomUUID } from 'node:crypto';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { injectFetch } from '@platform/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import {
  catalogueVariants,
  materialsOrders,
  pricingB2bPriceListItems,
  pricingB2bPriceLists,
} from './schema';
import { SUPPLY_WRITES_PER_MINUTE } from '../src/modules/network';
import { MAX_B2B_DISCOUNT_BPS } from '../src/modules/pricing';
import { PROJECT, SELLER, SELLER_GSTIN } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

/** The brand: a verified seller that makes the tiles and adhesive (both "Kajaria"). */
const BRAND = 'org_01M4T0000000000000000BRAND';
const BRAND_GSTIN = '29AABCK1234B1Z5';
const DEALER_GSTIN = '29AABCS1234Q1Z5';
const DEALER_SITE = 'adr_01M4T00000000000000000DEAR';
const FRIDAY_AFTER_DELIVERY = '2026-10-16T10:30:00.000Z';

// The brand's owner, a test principal of this file only.
PRINCIPALS['brand-owner'] = {
  kind: 'user',
  userId: 'usr_01M4T0000000000000BRANDOWN',
  sessionId: 'ses_brand',
  activeOrg: { id: BRAND, kind: 'seller', role: 'owner' },
  memberships: [{ orgId: BRAND, kind: 'seller', role: 'owner' }],
  permissions: ['org:network:read', 'org:network:manage', 'org:offers:manage', 'org:orders:read'],
};
// The brand's other owner: its own rate-limit counters (NET-3).
PRINCIPALS['brand-owner-two'] = {
  ...(PRINCIPALS['brand-owner'] as Extract<(typeof PRINCIPALS)[string], { kind: 'user' }>),
  userId: 'usr_01M4T000000000000BRANDOWN2',
  sessionId: 'ses_brand_two',
};
const DEALER_USER = (PRINCIPALS['seller-two-owner'] as { userId: string }).userId;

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

const brandOwner = () => h.client('brand-owner');
/** The distributor: the anchor seller, which sells the tiles from BLR-1. */
const distributor = () => h.client('seller-owner');
/** The dealer: the second seller, buying upstream as a business. */
const dealer = () => h.client('seller-two-owner');
const ops = () => h.client('staff-ops');
const at = (orgId: string) => ({ params: { path: { orgId } } });

const productOf = async (variantId: string) =>
  (
    await h.service.db
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, variantId))
  )[0]!.productId;

/** The market, the brand verified with its tiles restricted, and the dealer's own site. */
async function brandMarket() {
  const set = await m.market();
  await m.f.sellerParty(BRAND, { legalName: 'Kajaria Ceramics Limited', gstin: BRAND_GSTIN });
  h.addresses.set(DEALER_SITE, {
    id: DEALER_SITE,
    ownerId: DEALER_USER,
    line1: '22, Sampige Road, Malleshwaram',
    line2: null,
    landmark: null,
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560003',
    contactName: 'Store manager',
  });
  const claimed = await brandOwner().POST('/v1/orgs/{orgId}/brands', {
    ...at(BRAND),
    body: { name: '  Kajaria ', trademarkNumber: '1234567' },
  });
  expect(claimed.response.status, JSON.stringify(claimed.error)).toBe(201);
  const brandId = claimed.data!.id;
  expect(claimed.data).toMatchObject({ name: 'Kajaria', status: 'pending' });
  // Before Ops verify it, the brand authorises no one.
  const early = await brandOwner().POST('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
    params: { path: { orgId: BRAND, brandId } },
    body: { gstin: SELLER_GSTIN, role: 'distributor', stateCodes: ['29'] },
  });
  expect(early.error).toMatchObject({ error: { code: 'BRAND_NOT_VERIFIED' } });
  const verified = await ops().POST('/admin/network/brands/{brandId}/decision', {
    params: { path: { brandId } },
    body: { decision: 'approve', note: 'Trade mark 1234567 checked at the registry.' },
  });
  expect(verified.data?.status, JSON.stringify(verified.error)).toBe('verified');
  const tilesProduct = await productOf(set.tiles);
  const adhesiveProduct = await productOf(set.adhesive);
  const lines = await brandOwner().PUT('/v1/orgs/{orgId}/brands/{brandId}/restricted-lines', {
    params: { path: { orgId: BRAND, brandId } },
    body: { productIds: [tilesProduct] },
  });
  expect(lines.data?.restrictedProductIds, JSON.stringify(lines.error)).toEqual([tilesProduct]);
  return { ...set, brandId, tilesProduct, adhesiveProduct };
}

const authorise = (
  brandId: string,
  body: { gstin: string; role: 'distributor' | 'dealer'; stateCodes: string[]; tier?: string },
) =>
  brandOwner().POST('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
    params: { path: { orgId: BRAND, brandId } },
    body,
  });

/** The distributor and the dealer (gold) authorised in Karnataka; the gold list: 10%, tiles 20%. */
async function channel(set: Awaited<ReturnType<typeof brandMarket>>) {
  const d = await authorise(set.brandId, {
    gstin: SELLER_GSTIN,
    role: 'distributor',
    stateCodes: ['29'],
  });
  expect(d.response.status, JSON.stringify(d.error)).toBe(201);
  const r = await authorise(set.brandId, {
    gstin: DEALER_GSTIN,
    role: 'dealer',
    stateCodes: ['29', '33'],
    tier: 'gold',
  });
  expect(r.response.status, JSON.stringify(r.error)).toBe(201);
  expect(r.data).toMatchObject({
    partner: { orgId: SELLER_TWO, gstin: DEALER_GSTIN, kind: 'seller' },
    role: 'dealer',
    stateCodes: ['29', '33'],
    tier: 'gold',
    status: 'active',
  });
  const list = await distributor().PUT('/v1/orgs/{orgId}/b2b-price-lists/{brandId}/{tier}', {
    params: { path: { orgId: SELLER, brandId: set.brandId, tier: 'gold' } },
    body: {
      brandDiscountBps: 1000,
      products: [{ productId: set.tilesProduct, discountBps: 2000 }],
    },
  });
  expect(list.response.status, JSON.stringify(list.error)).toBe(200);
  return { distributorAuth: d.data!.id, dealerAuth: r.data!.id };
}

const chooseBuyer = (orgId: string | null, client = dealer()) =>
  client.PUT('/v1/cart/buyer', { body: { orgId } });

const addLine = async (
  client: ReturnType<typeof dealer>,
  variantId: string,
  quantity: number,
  offerId: string,
) => {
  const res = await client.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity, offerId },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
};

const cartAt = async (client: ReturnType<typeof dealer>, addressId?: string) =>
  (await client.GET('/v1/cart', { params: { query: addressId ? { addressId } : {} } })).data!;

const checkOut = (client: ReturnType<typeof dealer>, addressId: string) =>
  client.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId, contact: CONTACT },
  });

describe('the plan’s verify', () => {
  it('a dealer orders upstream at its tier, is delivered and invoiced with both GSTINs', async () => {
    const set = await brandMarket();
    await channel(set);

    // The product page shows who the brand authorised.
    const box = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: set.tiles }, query: { city: 'Bengaluru' } },
    });
    expect(box.data?.authorised).toEqual([
      { sellerOrgId: SELLER, role: 'distributor', brand: 'Kajaria' },
    ]);

    // The dealer's upstream catalogue: the distributor's tiles at the gold tier, restricted.
    const catalogue = await dealer().GET('/v1/orgs/{orgId}/supply/catalogue', at(SELLER_TWO));
    expect(catalogue.response.status, JSON.stringify(catalogue.error)).toBe(200);
    const [brand] = catalogue.data!.brands;
    expect(brand).toMatchObject({
      brandId: set.brandId,
      brandName: 'Kajaria',
      tier: 'gold',
      distributors: [{ orgId: SELLER, stateCodes: ['29'] }],
    });
    // Only the distributor's offers of the brand: the located tiles, and its city-wide list.
    expect(new Set(brand!.items.map((i) => i.distributor.orgId))).toEqual(new Set([SELLER]));
    expect(brand!.items.find((i) => i.offerId === set.tileOffer)).toMatchObject({
      distributor: { orgId: SELLER, legalName: 'Kaveri Building Supplies Pvt Ltd' },
      pricePaise: '100000',
      discountBps: 2000,
      dealerPricePaise: '80000',
      restricted: true,
    });
    // The brand's other line is open, at the list's brand-wide 10%.
    expect(brand!.items.find((i) => i.variantId === set.adhesive)).toMatchObject({
      discountBps: 1000,
      restricted: false,
    });

    // The dealer buys as itself, a business with its GSTIN, at its tier on the distributor's list.
    const options = (await dealer().GET('/v1/cart/buyer', {})).data!.options;
    expect(options).toEqual([
      expect.objectContaining({ orgId: SELLER_TWO, kind: 'seller', gstin: DEALER_GSTIN }),
    ]);
    expect((await chooseBuyer(SELLER_TWO)).response.status).toBe(200);
    await addLine(dealer(), set.tiles, 10, set.tileOffer);
    const cart = await cartAt(dealer(), DEALER_SITE);
    expect(cart.lines[0]).toMatchObject({
      problems: [],
      tierDiscountBps: 2000,
      discountPaise: '200000',
      taxablePaise: '800000',
    });

    const placed = await checkOut(dealer(), DEALER_SITE);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const { checkout } = placed.data!;
    expect(checkout.buyer).toMatchObject({ orgId: SELLER_TWO, gstin: DEALER_GSTIN });
    await m.pay(checkout);
    const [order] = checkout.orders;
    await m.accept(order!.id);
    await m.carry(FRIDAY_AFTER_DELIVERY);
    expect((await m.order(order!.id)).status).toBe('delivered');

    // The distributor's goods invoice: B2B, its GSTIN as supplier, the dealer's as recipient.
    const [invoice] = h.orderInvoices.issued.filter((i) => i.kind === 'supply');
    const input = invoice!.input as {
      supplier: { gstin: string };
      buyer: { name: string; gstin: string };
    };
    expect(input.supplier.gstin).toBe(SELLER_GSTIN);
    expect(input.buyer).toMatchObject({ name: 'Second Seller LLP', gstin: DEALER_GSTIN });
    const row = await m.order(order!.id);
    expect(row.lines[0]).toMatchObject({ tierDiscountBps: 2000, taxablePaise: '800000' });
  });

  it('an unauthorised dealer cannot buy the brand’s restricted lines, at cart or checkout', async () => {
    const set = await brandMarket();
    await channel(set);
    // A verified design firm the brand never authorised.
    expect(
      (
        await h.client('trade-owner').PUT('/v1/orgs/{orgId}/network', {
          ...at(ORG_T),
          body: DESIGN_FIRM as never,
        })
      ).response.status,
    ).toBe(200);
    await h.client('trade-owner').POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
    const approved = await ops().POST('/admin/network/parties/{orgId}/decision', {
      ...at(ORG_T),
      body: { decision: 'approve', note: 'GST and PAN checked.' },
    });
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    const firm = h.client('trade-owner');
    expect((await chooseBuyer(ORG_T, firm)).response.status).toBe(200);
    await addLine(firm, set.tiles, 10, set.tileOffer);
    await addLine(firm, set.adhesive, 5, set.adhesiveOffer);

    const cart = await cartAt(firm);
    const tile = cart.lines.find((l) => l.variantId === set.tiles)!;
    const glue = cart.lines.find((l) => l.variantId === set.adhesive)!;
    expect(tile.problems).toEqual(['brand_restricted']);
    // A line the brand does not restrict stays open, at list (the firm is no dealer).
    expect(glue).toMatchObject({ problems: [], tierDiscountBps: 0 });
    const refused = await checkOut(firm, 'adr_01M4T000000000000000ADDR01');
    expect(refused.response.status).toBe(422);
    expect(refused.error).toMatchObject({ error: { code: 'CART_INVALID' } });
    // Buying for oneself is no way round it.
    expect((await chooseBuyer(null, firm)).response.status).toBe(200);
    expect((await cartAt(firm)).lines.find((l) => l.variantId === set.tiles)!.problems).toEqual([
      'brand_restricted',
    ]);
  });
});

describe('the restricted-line check by region and revocation (S5)', () => {
  it('refuses a dealer outside its region at checkout, and once its authorisation is revoked', async () => {
    const set = await brandMarket();
    await authorise(set.brandId, { gstin: SELLER_GSTIN, role: 'distributor', stateCodes: ['29'] });
    // Authorised for Karnataka and Tamil Nadu: its cart without an address passes.
    const both = await authorise(set.brandId, {
      gstin: DEALER_GSTIN,
      role: 'dealer',
      stateCodes: ['29', '33'],
      tier: 'gold',
    });
    expect(both.response.status, JSON.stringify(both.error)).toBe(201);
    expect((await chooseBuyer(SELLER_TWO)).response.status).toBe(200);
    await addLine(dealer(), set.tiles, 10, set.tileOffer);
    expect((await cartAt(dealer())).lines[0]!.problems).toEqual([]);
    await brandOwner().POST(
      '/v1/orgs/{orgId}/brands/{brandId}/authorisations/{authorisationId}/revoke',
      {
        params: { path: { orgId: BRAND, brandId: set.brandId, authorisationId: both.data!.id } },
        body: { note: 'Narrowed to Tamil Nadu.' },
      },
    );
    // Authorised for Tamil Nadu only: it shares no state with the Karnataka distributor, so even
    // the cart without an address refuses the line (no address could pass), and Karnataka does.
    const tn = await authorise(set.brandId, {
      gstin: DEALER_GSTIN,
      role: 'dealer',
      stateCodes: ['33'],
      tier: 'gold',
    });
    expect(tn.response.status, JSON.stringify(tn.error)).toBe(201);
    expect((await cartAt(dealer())).lines[0]!.problems).toEqual(['brand_restricted']);
    expect((await cartAt(dealer(), DEALER_SITE)).lines[0]!.problems).toEqual(['brand_restricted']);
    const outside = await checkOut(dealer(), DEALER_SITE);
    expect(outside.error).toMatchObject({ error: { code: 'CART_INVALID' } });

    // Revoked: the same everywhere; the same partner and role cannot be authorised twice at once.
    const revoked = await brandOwner().POST(
      '/v1/orgs/{orgId}/brands/{brandId}/authorisations/{authorisationId}/revoke',
      {
        params: { path: { orgId: BRAND, brandId: set.brandId, authorisationId: tn.data!.id } },
        body: { note: 'Moved to another distributor network.' },
      },
    );
    expect(revoked.data?.status, JSON.stringify(revoked.error)).toBe('revoked');
    expect((await cartAt(dealer())).lines[0]!.problems).toEqual(['brand_restricted']);
    const again = await authorise(set.brandId, {
      gstin: DEALER_GSTIN,
      role: 'dealer',
      stateCodes: ['29'],
      tier: 'gold',
    });
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
    expect(
      (await authorise(set.brandId, { gstin: DEALER_GSTIN, role: 'dealer', stateCodes: ['29'] }))
        .error,
    ).toMatchObject({ error: { code: 'ALREADY_AUTHORISED' } });
    expect((await cartAt(dealer(), DEALER_SITE)).lines[0]).toMatchObject({
      problems: [],
      tierDiscountBps: 0,
    });
  });
});

// A project's materials order is the link between the products (editions.md §5 L11): Combined only.
describe.runIf(partOn(DEFAULT_EDITION, 'link.projectMaterials'))(
  'the restricted-line check on a project’s materials order (S5)',
  () => {
    it('refuses a restricted line from a seller the brand never authorised, at preview and placing', async () => {
      // The brand restricts its tiles and authorises no one: the anchor seller is no distributor.
      const set = await brandMarket();
      const tileItem = await m.f.listItem(set.tiles, 10);
      const glueItem = await m.f.listItem(set.adhesive, 5);
      const projectPath = { params: { path: { projectId: PROJECT } } };
      const preview = (lines: { itemId: string; quantity: number }[]) =>
        m.f.customer().POST('/v1/projects/{projectId}/materials-orders/preview', {
          ...projectPath,
          body: { sellerOrgId: SELLER, lines },
        });

      const refused = await preview([
        { itemId: tileItem, quantity: 10 },
        { itemId: glueItem, quantity: 5 },
      ]);
      expect(refused.response.status).toBe(422);
      expect(refused.error).toMatchObject({ error: { code: 'BRAND_RESTRICTED' } });
      const placed = await m.f.customer().POST('/v1/projects/{projectId}/materials-orders', {
        params: { path: { projectId: PROJECT }, header: { 'idempotency-key': randomUUID() } },
        body: { sellerOrgId: SELLER, lines: [{ itemId: tileItem, quantity: 10 }] },
      });
      expect(placed.error).toMatchObject({ error: { code: 'BRAND_RESTRICTED' } });
      expect(await h.service.db.select().from(materialsOrders)).toEqual([]);

      // The brand's line it does not restrict is bought as before.
      const open = await preview([{ itemId: glueItem, quantity: 5 }]);
      expect(open.response.status, JSON.stringify(open.error)).toBe(200);
    });
  },
);

describe('who may do what (org-scoped)', () => {
  it('a brand manages only its own; a distributor sees only its own dealers and prices', async () => {
    const set = await brandMarket();
    await channel(set);
    // Another organisation's brand: refused on its path, not found on one's own.
    const foreign = await distributor().GET('/v1/orgs/{orgId}/brands', at(BRAND));
    expect(foreign.response.status).toBe(403);
    const sideways = await distributor().POST('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
      params: { path: { orgId: SELLER, brandId: set.brandId } },
      body: { gstin: DEALER_GSTIN, role: 'dealer', stateCodes: ['29'] },
    });
    expect(sideways.response.status).toBe(404);
    // A name already claimed, and a claim by a business that is no seller.
    const taken = await distributor().POST('/v1/orgs/{orgId}/brands', {
      ...at(SELLER),
      body: { name: 'KAJARIA', trademarkNumber: '7654321' },
    });
    expect(taken.error).toMatchObject({ error: { code: 'BRAND_TAKEN' } });
    // Partners must be verified businesses of the right kind.
    expect(
      (
        await authorise(set.brandId, {
          gstin: '29AAFCN1234D1Z5',
          role: 'distributor',
          stateCodes: ['29'],
        })
      ).error,
    ).toMatchObject({ error: { code: 'PARTNER_NOT_FOUND' } });
    expect(
      (
        await authorise(set.brandId, {
          gstin: BRAND_GSTIN,
          role: 'distributor',
          stateCodes: ['29'],
          tier: 'gold',
        })
      ).error,
    ).toMatchObject({ error: { code: 'TIER_NOT_ALLOWED' } });

    // The distributor sees the dealer it serves, with its own gold list.
    const served = await distributor().GET('/v1/orgs/{orgId}/supply/dealers', at(SELLER));
    expect(served.data?.dealers).toEqual([
      {
        brandId: set.brandId,
        brandName: 'Kajaria',
        dealer: { orgId: SELLER_TWO, legalName: 'Second Seller LLP', gstin: DEALER_GSTIN },
        tier: 'gold',
        stateCodes: ['29'],
        priceList: {
          brandId: set.brandId,
          tier: 'gold',
          brandDiscountBps: 1000,
          products: [{ productId: set.tilesProduct, discountBps: 2000 }],
        },
      },
    ]);
    // The dealer is no distributor: no dealers, no list of its own, never another's list.
    expect((await dealer().GET('/v1/orgs/{orgId}/supply/dealers', at(SELLER_TWO))).data).toEqual({
      dealers: [],
    });
    expect(
      (await dealer().GET('/v1/orgs/{orgId}/b2b-price-lists', at(SELLER))).response.status,
    ).toBe(403);
    const notDistributor = await dealer().PUT('/v1/orgs/{orgId}/b2b-price-lists/{brandId}/{tier}', {
      params: { path: { orgId: SELLER_TWO, brandId: set.brandId, tier: 'gold' } },
      body: { brandDiscountBps: 5000, products: [] },
    });
    expect(notDistributor.error).toMatchObject({ error: { code: 'NOT_A_DISTRIBUTOR' } });
    // What each holds.
    const held = await dealer().GET('/v1/orgs/{orgId}/supply/authorisations', at(SELLER_TWO));
    expect(held.data?.authorisations).toEqual([
      expect.objectContaining({ brandName: 'Kajaria', role: 'dealer', tier: 'gold' }),
    ]);

    // A later list replaces the earlier one (pricing.md I4: a new version, the old one kept).
    const later = await distributor().PUT('/v1/orgs/{orgId}/b2b-price-lists/{brandId}/{tier}', {
      params: { path: { orgId: SELLER, brandId: set.brandId, tier: 'gold' } },
      body: { brandDiscountBps: 1500, products: [] },
    });
    expect(later.response.status, JSON.stringify(later.error)).toBe(200);
    const lists = await distributor().GET('/v1/orgs/{orgId}/b2b-price-lists', at(SELLER));
    expect(lists.data?.lists).toEqual([
      expect.objectContaining({
        brandId: set.brandId,
        tier: 'gold',
        brandDiscountBps: 1500,
        products: [],
      }),
    ]);
    // Only the brand's own products: a product of another brand is refused.
    const other = await m.f.admin().POST('/admin/catalogue/products', {
      body: {
        categoryId: set.tilesId,
        slug: 'somany-tile',
        title: 'Somany tile',
        brand: 'Somany',
        description: 'Another brand.',
        hsn: '69072100',
        attributes: {},
        variants: [{ sku: 'SOM-1', attributes: {} }],
      } as never,
    });
    const otherProduct = other.data!.product.id;
    const wrong = await brandOwner().PUT('/v1/orgs/{orgId}/brands/{brandId}/restricted-lines', {
      params: { path: { orgId: BRAND, brandId: set.brandId } },
      body: { productIds: [otherProduct] },
    });
    expect(wrong.error).toMatchObject({ error: { code: 'PRODUCT_NOT_OF_BRAND' } });
    const wrongList = await distributor().PUT('/v1/orgs/{orgId}/b2b-price-lists/{brandId}/{tier}', {
      params: { path: { orgId: SELLER, brandId: set.brandId, tier: 'gold' } },
      body: { brandDiscountBps: null, products: [{ productId: otherProduct, discountBps: 500 }] },
    });
    expect(wrongList.error).toMatchObject({ error: { code: 'PRODUCT_NOT_OF_BRAND' } });

    // Ops revoke the brand: its badges and restrictions lapse with it.
    const gone = await ops().POST('/admin/network/brands/{brandId}/decision', {
      params: { path: { brandId: set.brandId } },
      body: { decision: 'revoke', note: 'The trade mark registration lapsed.' },
    });
    expect(gone.data?.status, JSON.stringify(gone.error)).toBe('revoked');
    const box = await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: set.tiles }, query: { city: 'Bengaluru' } },
    });
    expect(box.data?.authorised).toEqual([]);
    const queue = await ops().GET('/admin/network/brands', {
      params: { query: { status: 'revoked' } },
    });
    expect(queue.data?.brands.map((b) => b.ownerName)).toEqual(['Kajaria Ceramics Limited']);
  });
});

describe('a cap on B2B discounts (NET-4)', () => {
  it('refuses a list taking more than 90% off, brand-wide or on a product', async () => {
    const set = await brandMarket();
    await channel(set);
    const save = (brandDiscountBps: number | null, discountBps: number) =>
      distributor().PUT('/v1/orgs/{orgId}/b2b-price-lists/{brandId}/{tier}', {
        params: { path: { orgId: SELLER, brandId: set.brandId, tier: 'gold' } },
        body: { brandDiscountBps, products: [{ productId: set.tilesProduct, discountBps }] },
      });
    for (const [brandWide, product] of [
      [MAX_B2B_DISCOUNT_BPS + 1, 2000],
      [null, MAX_B2B_DISCOUNT_BPS + 1],
      [1000, 10_000],
    ] as const) {
      const refused = await save(brandWide, product);
      expect(refused.response.status, `${brandWide} ${product}`).toBe(422);
      expect(refused.error).toMatchObject({ error: { code: 'B2B_DISCOUNT_TOO_HIGH' } });
    }
    // The list in force is the one saved before.
    const lists = await distributor().GET('/v1/orgs/{orgId}/b2b-price-lists', at(SELLER));
    expect(lists.data?.lists[0]).toMatchObject({ brandDiscountBps: 1000 });
    const most = await save(MAX_B2B_DISCOUNT_BPS, MAX_B2B_DISCOUNT_BPS);
    expect(most.response.status, JSON.stringify(most.error)).toBe(200);
  });

  it('prices a list saved above 90% before the cap at 90% off', async () => {
    const set = await brandMarket();
    await channel(set);
    // A newer gold list, as one saved before the cap: 95% brand-wide, the tiles at 100%.
    h.clock.advance(60_000);
    const now = h.clock.now();
    const id = newId('bpl');
    await h.service.db.insert(pricingB2bPriceLists).values({
      id,
      sellerOrgId: SELLER,
      brandId: set.brandId,
      tier: 'gold',
      brandDiscountBps: 9500,
      effectiveFrom: now,
      createdBy: (PRINCIPALS['seller-owner'] as { userId: string }).userId,
      createdAt: now,
    });
    await h.service.db
      .insert(pricingB2bPriceListItems)
      .values({ listId: id, productId: set.tilesProduct, discountBps: 10_000 });
    const catalogue = await dealer().GET('/v1/orgs/{orgId}/supply/catalogue', at(SELLER_TWO));
    const items = catalogue.data!.brands[0]!.items;
    expect(items.find((i) => i.offerId === set.tileOffer)).toMatchObject({
      discountBps: MAX_B2B_DISCOUNT_BPS,
      dealerPricePaise: '10000',
    });
    expect(items.find((i) => i.variantId === set.adhesive)).toMatchObject({
      discountBps: MAX_B2B_DISCOUNT_BPS,
    });
    expect((await chooseBuyer(SELLER_TWO)).response.status).toBe(200);
    await addLine(dealer(), set.tiles, 10, set.tileOffer);
    expect((await cartAt(dealer(), DEALER_SITE)).lines[0]).toMatchObject({
      tierDiscountBps: MAX_B2B_DISCOUNT_BPS,
      discountPaise: '900000',
      taxablePaise: '100000',
    });
  });
});

describe('rate limits (NET-3)', () => {
  it('takes 30 partner authorisations a minute from a person, then 429', async () => {
    // The routes' real limit, on an app of its own: the harness raises it for the rest of the file.
    const limited = await buildApp({ ...h.deps, supplyWritesPerMinute: undefined });
    try {
      // Refused by validation, after the limit has counted them: a GSTIN probe is held the same.
      const authorise = (token: string) =>
        createCoreApiClient({
          baseUrl: 'http://core-api.test',
          fetch: injectFetch(limited),
          getToken: () => token,
        }).POST('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
          params: { path: { orgId: BRAND, brandId: 'brn_01M4T00000000000000000BRND' } },
          body: {} as never,
        });
      const statuses: number[] = [];
      for (let i = 0; i < SUPPLY_WRITES_PER_MINUTE; i += 1) {
        statuses.push((await authorise('brand-owner-two')).response.status);
      }
      expect(statuses.filter((status) => status === 429)).toEqual([]);
      const over = await authorise('brand-owner-two');
      expect(over.response.status).toBe(429);
      expect(over.error).toMatchObject({ error: { code: 'RATE_LIMITED' } });
      // Another person is not held back by the first one's requests.
      expect((await authorise('brand-owner')).response.status).not.toBe(429);
    } finally {
      await limited.close();
    }
  });
});
