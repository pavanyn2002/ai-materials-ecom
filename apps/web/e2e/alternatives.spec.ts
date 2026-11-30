// R2-07 (docs/design/alternatives.md §5): a tile the anchor seller cannot sell in the asked quantity
// shows an interchangeable tile in stock as an alternative on its page, linked at that quantity, and
// the cart swaps the line to it at the same quantity.
//
// Needs the local stack after the smoke run (global setup): `pnpm db:reset`, `pnpm dev`. Ops make
// this spec's own category through the API with "finish" and "size" as its interchangeable
// attributes (`specKeys`); two tiles with equal values go in it, and the anchor seller offers both in
// Bengaluru at the same price, one with 10 boxes in stock and the other with 500. Upserted, so
// reruns change nothing.
import { expect, test } from '@playwright/test';
import { cachedSellerToken, coreApi, identityApi, staffToken } from './stack';

const CATEGORY = { slug: 'e2e-alternatives-tiles', name: 'Alternatives tiles' };
const ATTRIBUTES = [
  {
    key: 'finish',
    label: 'Finish',
    type: 'enum' as const,
    options: ['matt', 'glossy'],
    level: 'product' as const,
    required: false,
    facet: true,
  },
  {
    key: 'size',
    label: 'Size',
    type: 'text' as const,
    level: 'product' as const,
    required: false,
    facet: false,
  },
];
const SHORT = {
  slug: 'e2e-alt-short-tile',
  title: 'Alternatives short floor tile',
  sku: 'E2E-ALT-SHORT',
  stock: 10,
};
const STOCKED = {
  slug: 'e2e-alt-stocked-tile',
  title: 'Alternatives stocked floor tile',
  sku: 'E2E-ALT-STOCKED',
  stock: 500,
};
/** More than the short tile's stock, well within the stocked one's. */
const ASKED = 20;

const tile = (categoryId: string, p: typeof SHORT) => ({
  categoryId,
  slug: p.slug,
  title: p.title,
  brand: 'E2E Alternatives',
  description: 'A matt vitrified floor tile made by the alternatives spec.',
  hsn: '69072100',
  attributes: { finish: 'matt', size: '600 x 600' },
  imageIds: [],
  variants: [{ sku: p.sku, attributes: {} }],
});

type Api = ReturnType<typeof coreApi>;

/** The spec's category, made once; its spec keys are set through the PUT every run. */
async function category(ops: Api): Promise<string> {
  const tree = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const found = tree.find((c) => c.slug === CATEGORY.slug);
  if (found) return found.id;
  const made = await ops.POST('/admin/catalogue/categories', {
    body: { ...CATEGORY, parentId: null, attributes: ATTRIBUTES },
  });
  expect(made.data, JSON.stringify(made.error)).toBeTruthy();
  return made.data!.id;
}

/** Seller Hub's category approval (seller-hub.md S2): the seller asks, Ops approve. */
async function approve(ops: Api, seller: Api, orgId: string, categoryId: string) {
  const path = { params: { path: { orgId } } };
  const mine = await seller.GET('/v1/orgs/{orgId}/network/categories', path);
  const status = mine.data?.categories.find((c) => c.categoryId === categoryId)?.status;
  if (status === 'approved') return;
  if (status !== 'requested') {
    const asked = await seller.POST('/v1/orgs/{orgId}/network/categories', {
      ...path,
      body: { categoryId, note: 'E2E run: we stock floor tiles.' },
    });
    expect(asked.data, JSON.stringify(asked.error)).toBeTruthy();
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
  const categoryId = await category(ops);

  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [tile(categoryId, SHORT), tile(categoryId, STOCKED)] as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.length === 2 && results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);

  // Interchangeable when finish and size match: both tiles fall in one spec group.
  const current = (await ops.GET('/admin/catalogue/categories')).data!.categories.find(
    (c) => c.id === categoryId,
  )!;
  const saved = await ops.PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id: categoryId } },
    body: {
      slug: current.slug,
      name: current.name,
      position: current.position,
      attributes: current.attributes,
      legalMetrology: current.legalMetrology,
      bisScheme: current.bisScheme,
      bisStandard: current.bisStandard,
      specKeys: ['finish', 'size'],
    },
  });
  expect(saved.data?.specKeys, JSON.stringify(saved.error)).toEqual(['finish', 'size']);
  // A key the category does not have is refused.
  const wrong = await ops.PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id: categoryId } },
    body: {
      slug: current.slug,
      name: current.name,
      attributes: current.attributes,
      specKeys: ['colour'],
    },
  });
  expect(wrong.error?.error.code).toBe('SPEC_KEYS_INVALID');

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

  // The anchor seller offers both from its Bengaluru location, at one price, stock apart.
  const sellerToken = await cachedSellerToken();
  const orgId = (await identityApi(sellerToken).GET('/v1/me')).data!.activeOrgId!;
  const seller = coreApi(sellerToken);
  await approve(ops, seller, orgId, categoryId);
  const path = { params: { path: { orgId } } };
  const location = (await seller.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  for (const p of [SHORT, STOCKED]) {
    const offered = await seller.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: {
        variantId: variantOf.get(p.sku)!,
        locationId: location!.id,
        pricePaise: '100000',
        unit: 'BOX',
        stock: p.stock,
      },
    });
    expect(offered.data, JSON.stringify(offered.error)).toBeTruthy();
  }
});

test('a tile short of the asked quantity shows an in-stock alternative, and the cart swaps to it @materials', async ({
  page,
}) => {
  test.setTimeout(120_000);
  // The product page at more than the seller has: no winner, and the alternative instead.
  await page.goto(`/products/${SHORT.slug}?quantity=${ASKED}`);
  await expect(page.getByText(/Not sold for delivery to .* in that quantity yet/)).toBeVisible();
  const section = page.getByRole('region', { name: 'In-stock alternatives' });
  await expect(section).toBeVisible();
  const card = section.getByRole('link', { name: new RegExp(STOCKED.title) });
  await expect(card).toContainText('₹1,180 a box');
  await expect(card).toContainText('incl. GST');
  await expect(card).toContainText(/Delivered (the same day|in about)/);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/products/${STOCKED.slug}\\?.*quantity=${ASKED}`));
  await expect(page.getByRole('heading', { level: 1, name: STOCKED.title })).toBeVisible();
  // It sells there in that quantity, so its own page shows no alternatives.
  await expect(page.getByRole('region', { name: 'In-stock alternatives' })).toHaveCount(0);

  // The cart: the short tile within its stock, then raised past it.
  await page.goto(`/products/${SHORT.slug}?quantity=5`);
  await page.getByRole('button', { name: /^Add 5 boxes to cart/ }).click();
  await expect(page.getByText('In your cart on this device at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await page.getByLabel(new RegExp(`Quantity .* of ${SHORT.title}`)).fill(String(ASKED));
  await page.getByRole('button', { name: 'Update' }).click();
  await expect(page.getByText('Quantity changed.')).toBeVisible();
  await expect(page.getByText(/Not sold for delivery to .* now/)).toBeVisible();

  await page.getByRole('button', { name: `Swap ${SHORT.title} for ${STOCKED.title}` }).click();
  await expect(
    page.getByText(/Swapped: the alternative is in your cart at the same quantity/),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(STOCKED.title) }).first()).toBeVisible();
  await expect(page.getByText(SHORT.title)).toHaveCount(0);
  await expect(page.getByLabel(new RegExp(`Quantity .* of ${STOCKED.title}`))).toHaveValue(
    String(ASKED),
  );
});
