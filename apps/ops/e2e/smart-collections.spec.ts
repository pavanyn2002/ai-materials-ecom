// R2-14's smart collections (docs/design/recommendations.md RC5, RC6, §8): Ops define a collection
// by a search rule instead of a list. A limit core-api refuses comes back marked on its field
// (422 RULE_INVALID); a valid rule saves, publishes and, placed on Tiles, shows on the storefront
// with the in-stock product its rule finds. Every page passes axe.
//
// Needs the local stack after the smoke run: the smoke seller (seller@example.com) with its
// Bengaluru location SMK-BLR-1 and the smoke category; and `web` for the category page. The rule
// names this run's own brand, so it finds this run's product only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  coreApi,
  identityApi,
  noSeriousViolations,
  signIn,
  staffSession,
  userToken,
} from './support';

const env = JSON.parse(
  readFileSync(new URL('../../../.local/env.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const WEB = env.web?.WEB_URL ?? 'http://localhost:3000';
const CATEGORY = 'smoke-site-materials';
/** A seeded category the storefront already knows, to place the collection on. */
const SHELF = 'Tiles';
const run = Date.now();
const BRAND = `E2E Smart ${run}`;
const TITLE = `Smart spec tile ${run}`;

/** A session kept across runs in the stack's `.local` folder (codes are limited per contact). */
async function cachedToken(email: string): Promise<string> {
  const cache = new URL(`../../../.local/e2e-sessions/${email}.txt`, import.meta.url);
  const saved = existsSync(cache) ? readFileSync(cache, 'utf8').trim() : '';
  if (saved && (await identityApi(saved).GET('/v1/me')).data) return saved;
  const token = await userToken(email);
  mkdirSync(new URL('../../../.local/e2e-sessions/', import.meta.url), { recursive: true });
  writeFileSync(cache, token);
  return token;
}

/** This run's product in the smoke category under its own brand, live and in stock at BLR-1. */
async function productInStock(staff: string) {
  const ops = coreApi(staff);
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === CATEGORY)?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        {
          categoryId: categoryId!,
          slug: `e2e-smart-tile-${run}`,
          title: TITLE,
          brand: BRAND,
          description: 'Made by the smart collections spec.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: `E2E-SMART-${run}`, attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId, JSON.stringify(imported.error ?? result)).toBeTruthy();
  const productId = result!.productId!;
  const detail = (
    await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId } } })
  ).data!;
  if (detail.product.status !== 'active') {
    await ops.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: productId } },
      body: { status: 'active' },
    });
  }
  const seller = await cachedToken('seller@example.com');
  const orgId = (await identityApi(seller).GET('/v1/me')).data?.activeOrgId;
  expect(orgId, 'the smoke seller’s organisation').toBeTruthy();
  const api = coreApi(seller);
  const path = { params: { path: { orgId: orgId! } } };
  const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
    ...path,
    body: {
      variantId: detail.product.variants[0]!.id,
      locationId: location!.id,
      pricePaise: '90000',
      unit: 'BOX',
      stock: 200,
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
}

test('Ops make a smart collection by rule, publish it and the storefront shows what it finds @materials', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const staff = await staffSession(page);
  await productInStock(staff);

  const collection = `Smart spec picks ${run}`;
  const fill = async (limit: string) => {
    await page.getByLabel('Slug').fill(`smart-spec-${run}`);
    await page.getByLabel('Title').fill(collection);
    await page.getByRole('radio', { name: /Smart \(by rule\)/ }).check();
    await page.getByLabel('Category', { exact: true }).selectOption(CATEGORY);
    await page.getByLabel('Brands (optional)').fill(BRAND);
    await page.getByLabel('How many to show').fill(limit);
  };

  // Below the catalogue settings' smallest limit: core-api refuses, and the field says why.
  await page.goto('/catalogue/collections/new');
  await fill('2');
  await page.getByRole('button', { name: 'Create collection' }).click();
  await expect(page.getByText('The rule does not fit the category')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Smart \(by rule\)/ })).toBeChecked();
  await expect(page.getByLabel('How many to show')).toHaveAttribute('aria-invalid', 'true');
  await noSeriousViolations(page);

  // A rule that fits saves as a draft, placed on Tiles, and publishes.
  await fill('8');
  await page.getByRole('checkbox', { name: SHELF, exact: true }).check();
  await page.getByRole('button', { name: 'Create collection' }).click();
  await expect(page.getByRole('heading', { level: 1, name: collection })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Smart \(by rule\)/ })).toBeChecked();
  await expect(page.getByLabel('Brands (optional)')).toHaveValue(BRAND);
  await noSeriousViolations(page);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published').first()).toBeVisible();

  // The list says it is by rule.
  await page.goto('/catalogue/collections');
  await expect(page.getByRole('row').filter({ hasText: collection })).toContainText(
    'By rule, up to 8',
  );

  // The storefront resolves the rule through Search, in stock only.
  const shop = await page.context().newPage();
  await expect(async () => {
    await shop.goto(`${WEB}/categories/tiles`);
    await expect(shop.getByRole('heading', { name: collection })).toBeVisible({ timeout: 2_000 });
    await expect(shop.getByRole('link', { name: new RegExp(TITLE) })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 120_000, intervals: [5_000] });
  await shop.close();
});
