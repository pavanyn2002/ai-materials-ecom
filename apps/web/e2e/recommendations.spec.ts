// R2-14 (docs/design/recommendations.md §1, §8, RC1): a product page shows "Complete the look", a
// rail of products from the other categories of the published collections holding it, and only
// those in stock now: a paired product that is out of stock never shows.
//
// Needs the local stack after the smoke run (global setup): `pnpm db:reset`, `pnpm dev`. Ops make
// this spec's two categories through the API (floor tiles and tile adhesives); a tile and two
// adhesives go in them, the anchor seller offers all three in Bengaluru (one adhesive with no
// stock), and a published collection holds the three. Upserted, so reruns change nothing.
import { expect, test } from '@playwright/test';
import { cachedSellerToken, coreApi, identityApi, staffToken } from './stack';

const TILES = { slug: 'e2e-recs-tiles', name: 'Recommendations tiles' };
const ADHESIVES = { slug: 'e2e-recs-adhesives', name: 'Recommendations adhesives' };
const TILE = { slug: 'e2e-recs-tile', title: 'Recommendations matt tile', sku: 'E2E-RECS-TILE' };
const STOCKED = {
  slug: 'e2e-recs-adhesive',
  title: 'Recommendations tile adhesive',
  sku: 'E2E-RECS-GLUE',
};
const OUT = {
  slug: 'e2e-recs-adhesive-out',
  title: 'Recommendations adhesive sold out',
  sku: 'E2E-RECS-GLUE-OUT',
};
const COLLECTION = { slug: 'e2e-recs-bathroom', title: 'Recommendations bathroom floor' };

type Api = ReturnType<typeof coreApi>;
type Item = typeof TILE;

/** A category of the spec's, made once. */
async function category(ops: Api, c: typeof TILES): Promise<string> {
  const tree = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const found = tree.find((x) => x.slug === c.slug);
  if (found) return found.id;
  const made = await ops.POST('/admin/catalogue/categories', {
    body: { ...c, parentId: null, attributes: [] },
  });
  expect(made.data, JSON.stringify(made.error)).toBeTruthy();
  return made.data!.id;
}

const product = (categoryId: string, p: Item) => ({
  categoryId,
  slug: p.slug,
  title: p.title,
  brand: 'E2E Recommendations',
  description: 'Made by the recommendations spec.',
  hsn: '69072100',
  attributes: {},
  imageIds: [],
  variants: [{ sku: p.sku, attributes: {} }],
});

/** Seller Hub's category approval (seller-hub.md S2): the seller asks, Ops approve. */
async function approve(ops: Api, seller: Api, orgId: string, categoryId: string) {
  const path = { params: { path: { orgId } } };
  const mine = await seller.GET('/v1/orgs/{orgId}/network/categories', path);
  const status = mine.data?.categories.find((c) => c.categoryId === categoryId)?.status;
  if (status === 'approved') return;
  if (status !== 'requested') {
    await seller.POST('/v1/orgs/{orgId}/network/categories', {
      ...path,
      body: { categoryId, note: 'E2E run: we stock these.' },
    });
  }
  const decided = await ops.POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'E2E run: approved by Ops.' },
    },
  );
  expect(decided.data?.status, JSON.stringify(decided.error)).toBe('approved');
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const ops = coreApi(await staffToken());
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const tiles = await category(ops, TILES);
  const adhesives = await category(ops, ADHESIVES);
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        product(tiles, TILE),
        product(adhesives, STOCKED),
        product(adhesives, OUT),
      ] as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.length === 3 && results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);

  const variantOf = new Map<string, string>();
  for (const { productId } of results) {
    const detail = (
      await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId! } } })
    ).data!;
    if (detail.product.status !== 'active') {
      const published = await ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: productId! } },
        body: { status: 'active' },
      });
      expect(published.data, JSON.stringify(published.error)).toBeTruthy();
    }
    for (const v of detail.product.variants) variantOf.set(v.sku, v.id);
  }

  // The anchor seller offers all three from Bengaluru; the sold-out adhesive has no stock.
  const sellerToken = await cachedSellerToken();
  const orgId = (await identityApi(sellerToken).GET('/v1/me')).data!.activeOrgId!;
  const seller = coreApi(sellerToken);
  for (const id of [tiles, adhesives]) await approve(ops, seller, orgId, id);
  const path = { params: { path: { orgId } } };
  const location = (await seller.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  for (const [p, stock] of [
    [TILE, 500],
    [STOCKED, 500],
    [OUT, 0],
  ] as const) {
    const offered = await seller.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: {
        variantId: variantOf.get(p.sku)!,
        locationId: location!.id,
        pricePaise: '50000',
        unit: 'BOX',
        stock,
      },
    });
    expect(offered.data, JSON.stringify(offered.error)).toBeTruthy();
  }

  // A published curated collection holding the tile and both adhesives.
  const productIds = results.map((r) => r.productId!);
  const existing = (await ops.GET('/admin/catalogue/collections')).data?.collections.find(
    (c) => c.slug === COLLECTION.slug,
  );
  const saved = existing
    ? await ops.PUT('/admin/catalogue/collections/{id}', {
        params: { path: { id: existing.id } },
        body: { ...COLLECTION, productIds },
      })
    : await ops.POST('/admin/catalogue/collections', { body: { ...COLLECTION, productIds } });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  if (saved.data!.status !== 'published') {
    const published = await ops.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: saved.data!.id } },
      body: { status: 'published' },
    });
    expect(published.data, JSON.stringify(published.error)).toBeTruthy();
  }
});

test('a product page shows a rail of in-stock products, never an out-of-stock pair @materials', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const rail = page.getByRole('region', { name: 'Complete the look' });
  // The rail is cached for a minute; reload until this run's collection is in it.
  await expect(async () => {
    await page.goto(`/products/${TILE.slug}`);
    await expect(rail).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000] });
  await expect(page.getByRole('heading', { level: 1, name: TILE.title })).toBeVisible();
  const stocked = rail.getByRole('link', { name: new RegExp(STOCKED.title) });
  await expect(stocked).toBeVisible();
  await expect(rail.getByRole('link', { name: new RegExp(OUT.title) })).toHaveCount(0);
  // Never the product itself.
  await expect(rail.getByRole('link', { name: new RegExp(TILE.title) })).toHaveCount(0);
  await stocked.click();
  await expect(page.getByRole('heading', { level: 1, name: STOCKED.title })).toBeVisible();
});
