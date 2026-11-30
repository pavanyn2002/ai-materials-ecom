// In-stock alternatives (docs/design/alternatives.md A1–A3): a category's interchangeable
// attributes make spec groups; an item that cannot be bought here now shows the group's products
// offered now within a tenth of its price, the soonest first.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

const enumAttr = (key: string, options: string[]) => ({
  key,
  label: key,
  type: 'enum',
  options,
  level: 'product',
  required: false,
  facet: true,
});
const SIZES = ['600x600', '800x800'];
const FINISHES = ['matte', 'gloss'];

async function tilesWithSpecs(tilesId: string, specKeys: string[]) {
  return f.admin().PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id: tilesId } },
    body: {
      slug: 'tiles',
      name: 'tiles',
      attributes: [enumAttr('size', SIZES), enumAttr('finish', FINISHES)],
      specKeys,
    } as never,
  });
}

async function tile(tilesId: string, slug: string, size: string, finish = 'matte') {
  const res = await f.admin().POST('/admin/catalogue/products', {
    body: {
      categoryId: tilesId,
      slug,
      title: slug.replace(/-/g, ' '),
      brand: 'Somany',
      description: 'A floor tile.',
      hsn: '69072100',
      attributes: { size, finish },
      variants: [{ sku: slug.toUpperCase().slice(0, 30), attributes: {} }],
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  await f.admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: res.data!.product.id } },
    body: { status: 'active' },
  });
  return { productId: res.data!.product.id, variantId: res.data!.product.variants[0]!.id };
}

const alternativesOf = (variantId: string, quantity = 4) =>
  h.client().GET('/v1/commerce/variants/{variantId}/alternatives', {
    params: { path: { variantId }, query: { city: 'Bengaluru', quantity } },
  });

async function setUpGroup() {
  const set = await f.setUp();
  expect((await tilesWithSpecs(set.tilesId, ['size', 'finish'])).response.status).toBe(200);
  const original = await tile(set.tilesId, 'matte-600-original', '600x600');
  const near = await tile(set.tilesId, 'matte-600-near', '600x600');
  const dear = await tile(set.tilesId, 'matte-600-dear', '600x600');
  const other = await tile(set.tilesId, 'matte-800-other', '800x800');
  // City-wide offers (no stock kept): the original sells for more than the anchor seller has.
  const prices = await f.admin().PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: SELLER,
      city: 'Bengaluru',
      items: [
        { variantId: set.tiles, pricePaise: String(TILE_PRICE), unit: 'BOX' },
        { variantId: original.variantId, pricePaise: '100000', unit: 'BOX', maxQuantity: 2 },
        { variantId: near.variantId, pricePaise: '105000', unit: 'BOX' },
        { variantId: dear.variantId, pricePaise: '150000', unit: 'BOX' },
        { variantId: other.variantId, pricePaise: '100000', unit: 'BOX' },
      ],
    } as never,
  });
  expect(prices.response.status, JSON.stringify(prices.error)).toBe(200);
  return { set, original, near, dear, other };
}

describe('alternatives (A1, A2)', () => {
  it('lists only the same group, offered now within a tenth of the price', async () => {
    const { original, near } = await setUpGroup();
    // Four boxes: more than the original's offer takes, so it cannot be bought here now.
    const res = await alternativesOf(original.variantId, 4);
    expect(
      res.data?.alternatives.map((a) => a.variantId),
      JSON.stringify(res.error),
    ).toEqual([near.variantId]);
    expect(res.data?.alternatives[0]).toMatchObject({
      slug: 'matte-600-near',
      offer: { pricePaise: '105000', unit: 'BOX' },
    });
  });

  it('follows a product moved into the group, and orders the soonest, then the cheaper, first', async () => {
    const { set, original, near, other } = await setUpGroup();
    const current = await f.admin().GET('/admin/catalogue/products/{id}', {
      params: { path: { id: other.productId } },
    });
    const p = current.data!.product;
    const moved = await f.admin().PUT('/admin/catalogue/products/{id}', {
      params: { path: { id: other.productId } },
      body: {
        categoryId: p.categoryId,
        slug: p.slug,
        title: p.title,
        brand: p.brand,
        description: p.description,
        hsn: p.hsn,
        attributes: { size: '600x600', finish: 'matte' },
        variants: p.variants.map((v) => ({ sku: v.sku, attributes: v.attributes })),
        version: p.version,
      } as never,
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBeLessThan(300);
    const res = await alternativesOf(original.variantId, 4);
    // Both deliver as soon; the cheaper first.
    expect(res.data?.alternatives.map((a) => a.variantId)).toEqual([
      other.variantId,
      near.variantId,
    ]);
    expect(set.tilesId).toBeTruthy();
  });

  it('offers none without interchangeable attributes, and refuses one the category lacks', async () => {
    const { set, original } = await setUpGroup();
    expect((await tilesWithSpecs(set.tilesId, [])).response.status).toBe(200);
    expect((await alternativesOf(original.variantId)).data?.alternatives).toEqual([]);
    const bad = await tilesWithSpecs(set.tilesId, ['colour']);
    expect(bad.error?.error.code).toBe('SPEC_KEYS_INVALID');
  });
});
