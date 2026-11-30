// R1-16's browsing (docs/design/storefront.md §8): the shop's front, a category with a facet on,
// a search with a typo, a product page with its buy box, seller, declarations, calculator and spec
// sheet, a comparison of two variants, and a guest board that moves into the account at sign-in.
// Axe finds no serious violation on any page, and nothing is wider than the phone.
//
// Needs the local stack with search: `docker compose --profile search up -d`, `pnpm db:reset`,
// `pnpm dev`. The global setup's smoke run onboards the anchor seller; this spec lists two tiles
// for it in Bengaluru through Ops' API (upserted, so reruns change nothing).
import AxeBuilder from '@axe-core/playwright';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { expect, test, type Page } from '@playwright/test';
import { cachedSellerToken, codeFor, coreApi, mailMark, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const CORE_API = 'http://localhost:4002';
const SLUG = 'e2e-statuario';
const OTHER = 'e2e-carrara';
const TITLE = 'Statuario vitrified floor tile';
const SKUS = { matt: 'E2E-STAT-600', glossy: 'E2E-STAT-800', carrara: 'E2E-CARR-600' };

async function accessible(page: Page) {
  // Reduced motion, so text is not read halfway through its entrance (ui-direction.md §6).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `page wider than the screen by ${overflow}px`).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

const tile = (categoryId: string, slug: string, title: string, variants: object[]) => ({
  categoryId,
  slug,
  title,
  brand: 'E2E Ceramics',
  description:
    'A glazed vitrified tile for floors, with a marble vein that runs across the joints when laid.',
  hsn: '69072100',
  attributes: { material: 'vitrified', room: ['living', 'kitchen'] },
  imageIds: [],
  genericName: 'Floor tile',
  manufacturerName: 'E2E Ceramics Ltd',
  manufacturerAddress: 'Plot 1, Ceramic Zone, Morbi, Gujarat 363642',
  countryOfOrigin: 'IN',
  consumerCare: 'care@e2e-ceramics.example',
  variants,
});

const variant = (sku: string, finish: string, size: string) => ({
  sku,
  attributes: { finish, size, pieces_per_box: 4, coverage_per_box: 15.5, thickness: 9 },
  mrpPaise: '150000',
  netQuantity: '1.440',
  netQuantityUnit: 'm2',
});

/** Seller Hub's category approval (seller-hub.md S2): the seller asks for tiles, Ops approve. */
async function approveTiles(ops: ReturnType<typeof coreApi>, orgId: string, categoryId: string) {
  const seller = coreApi(await cachedSellerToken());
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
  const tree = await ops.GET('/admin/catalogue/categories');
  const tiles = tree.data?.categories.find((c) => c.slug === 'tiles');
  expect(tiles, 'the seeded tiles category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        tile(tiles!.id, SLUG, TITLE, [
          variant(SKUS.matt, 'matt', '600 x 600'),
          variant(SKUS.glossy, 'glossy', '800 x 800'),
        ]),
        tile(tiles!.id, OTHER, 'Carrara vitrified floor tile', [
          variant(SKUS.carrara, 'polished', '600 x 600'),
        ]),
      ] as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);
  const variants: string[] = [];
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
    variants.push(...detail.product.variants.map((v) => v.id));
  }
  // The smoke run's anchor seller, found through its own tile's buy box.
  const anon = createCoreApiClient({ baseUrl: CORE_API });
  const smoke = await anon.GET('/v1/catalogue/products/{slug}', {
    params: { path: { slug: 'smoke-floor-tile' } },
  });
  const box = await anon.GET('/v1/commerce/variants/{variantId}/buy-box', {
    params: { path: { variantId: smoke.data!.variants[0]!.id }, query: { city: 'Bengaluru' } },
  });
  const sellerOrgId = box.data?.winner?.sellerOrgId;
  expect(sellerOrgId, 'the smoke seller sells in Bengaluru').toBeTruthy();
  await approveTiles(ops, sellerOrgId!, tiles!.id);
  const prices = await ops.PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: sellerOrgId!,
      city: 'Bengaluru',
      items: variants.map((variantId) => ({
        variantId,
        pricePaise: '100000',
        unit: 'BOX' as const,
      })),
    },
  });
  expect(prices.data, JSON.stringify(prices.error)).toBeTruthy();
  // The indexer picks the products up from their catalogue events.
  await expect(async () => {
    const found = await fetch(
      `http://localhost:4006/v1/search/products?q=statuario&category=tiles`,
    );
    const body = (await found.json()) as { hits: { slug: string }[] };
    expect(body.hits.map((h) => h.slug)).toContain(SLUG);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
});

test('the shop’s front, a category with a facet, and a search with a typo @materials', async ({
  page,
}) => {
  await page.goto('/products');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('priced with GST');
  await expect(page.getByRole('searchbox', { name: 'Search materials' })).toBeVisible();
  await accessible(page);

  await page.getByRole('link', { name: 'Tiles', exact: true }).first().click();
  await expect(page).toHaveURL(/\/categories\/tiles$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tiles' })).toBeVisible();
  // web answers a category from a search listing cached for 60 seconds and, past that, served
  // once more while it refreshes behind: a visit from before this spec's tiles existed (Ops' own
  // suite reads this page) comes back first, so reload until the tiles' facet is there.
  // On a phone the filters fold into a disclosure (the wide rail is hidden).
  await expect(async () => {
    await page.reload();
    await page.locator('summary', { hasText: 'Filters' }).click();
    await expect(page.getByRole('group', { name: 'Finish' })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page
    .getByRole('group', { name: 'Finish' })
    .getByLabel(/Polished/)
    .check();
  await page.getByRole('button', { name: 'Show results' }).click();
  await expect(page).toHaveURL(/f\.finish=polished/);
  await expect(page.getByRole('link', { name: /Finish: Polished, remove/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Carrara vitrified floor tile/ })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(TITLE) })).toHaveCount(0);
  await accessible(page);

  // "statuaro" is one letter off: Search's typo tolerance finds it.
  await page.goto('/search?q=statuaro+tile');
  await expect(page.getByRole('link', { name: new RegExp(TITLE) })).toBeVisible();
  await accessible(page);
});

test('the product page: buy box with its seller, declarations, calculator and spec sheet @materials', async ({
  page,
}) => {
  await page.goto(`/products/${SLUG}`);
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  const buy = page.locator('#buy');
  await expect(buy).toContainText('₹1,180 a box');
  await expect(buy).toContainText('Inclusive of all taxes (18% GST)');
  await expect(buy).toContainText('MRP ₹1,500');
  await expect(buy).toContainText('Sold by');
  await expect(buy).toContainText('GSTIN');
  await expect(page.getByRole('heading', { name: 'Declarations' })).toBeVisible();
  await expect(page.getByText('E2E Ceramics Ltd, Plot 1, Ceramic Zone')).toBeVisible();
  await accessible(page);

  // A PIN code: the promise (or, without a carrier for it, when it is shown).
  await buy.getByLabel('Deliver to PIN code').fill('560038');
  await buy.getByRole('button', { name: 'Check delivery' }).click();
  await expect(buy).toContainText(/560038/);

  // 120 sq ft with 10% wastage over 15.5 sq ft a box: 9 boxes, priced in the buy box.
  await page.getByLabel('Area').fill('120');
  await page.getByRole('button', { name: 'Work it out' }).click();
  await expect(page.locator('[data-slot="calc-count"]')).toHaveText('9 boxes');
  await page.getByRole('link', { name: 'Price 9 boxes' }).click();
  await expect(page).toHaveURL(/quantity=9/);
  await expect(buy).toContainText('9 boxes: ₹10,620');

  await page.getByRole('link', { name: 'Spec sheet to print or save' }).click();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  await expect(page.getByText(`SKU ${SKUS.matt}`)).toBeVisible();
  await accessible(page);
});

test('compare two variants side by side @materials', async ({ page }) => {
  await page.goto(`/products/${SLUG}?sku=${SKUS.matt}`);
  await page.getByRole('link', { name: 'Add to compare' }).click();
  await page.getByRole('link', { name: /Glossy/ }).click();
  await expect(page).toHaveURL(new RegExp(`sku=${SKUS.glossy}`));
  await page.getByRole('link', { name: 'Add to compare' }).click();
  await page.getByRole('link', { name: 'Compare (2)' }).click();
  await expect(page).toHaveURL(/\/compare\?items=/);
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveCount(2);
  await expect(table.getByRole('row', { name: /Finish · differs/ })).toBeVisible();
  await accessible(page);
});

test('a guest board moves into the account at sign-in @materials', async ({ page }) => {
  const email = `board-${Date.now()}@example.com`;
  await page.goto(`/products/${SLUG}?sku=${SKUS.matt}`);
  await page.getByRole('button', { name: 'Save to board' }).click();
  await expect(page.getByText('Saved on this device.')).toBeVisible();
  await page.goto('/boards');
  await expect(page.getByRole('link', { name: new RegExp(TITLE) })).toBeVisible();
  await accessible(page);

  await page.getByRole('link', { name: 'Sign in' }).first().click();
  await page.getByLabel('Email address or mobile number').fill(email);
  const seen = await mailMark(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  // A new account declares its holder is 18 or over (dpdp-loose-ends.md A1).
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`${WEB}/account/boards`));
  await page.getByRole('link', { name: /Saved before you signed in/ }).click();
  await expect(page.getByRole('link', { name: new RegExp(TITLE) })).toBeVisible();
  await accessible(page);
  // The device's board went with it.
  await page.goto('/account/boards');
  await expect(page.getByRole('heading', { name: 'Saved on this device' })).toHaveCount(0);
});
