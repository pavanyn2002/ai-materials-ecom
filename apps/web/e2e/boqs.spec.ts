// R2-16's BOQ upload (docs/design/boq.md): a signed-in buyer pastes three rows from Excel on the
// screen (read in the browser, §7), one naming a product by its SKU, one by its words, one that
// nothing sells; the review shows the first two matched and the third unmatched, never dropped
// (B1); the buyer adds the BOQ to the cart, and the cart holds both matched products at the BOQ's
// quantities (B5). Axe finds no serious violation, and nothing is wider than the phone.
// TD-02 (B6-B8): a pasted heading and a quantity written "1,200" are kept for review, never
// guessed; the row says where it was read and as written; the buyer's correction is kept with what
// it was; the same tile in two rooms goes into the cart as one line of both rows' quantities.
//
// The AI assist is not driven here: the stack's gateway answers with its mock, which the unit and
// core-api tests cover; an `.xlsx` upload is covered by the unit tests' sheet mapping.
//
// Needs the local stack after the smoke run (global setup): the first smoke seller, its Bengaluru
// location SMK-BLR-1 with a pickup contact, and the smoke category.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cachedSellerToken, coreApi, customerSession, identityApi, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
/** Two products whose words no other product shares, so the rules match them alone. */
const PRODUCTS = [
  { slug: 'e2e-boq-quokka-tile', title: 'Quokka floor tile', sku: 'E2E-BOQ-1' },
  { slug: 'e2e-boq-wombat-mixer', title: 'Wombat basin mixer', sku: 'E2E-BOQ-2' },
];
/** As pasted from Excel: a header and three rows, tab-separated. */
const PASTED = [
  ['item', 'size', 'quantity', 'unit', 'room'],
  ['Quokka floor tile E2E-BOQ-1', '', '12', 'boxes', 'Bathroom'],
  ['Wombat basin mixer', '', '2', 'nos', 'Bathroom'],
  ['Xyzzy plinth widget', '', '3', 'nos', 'Kitchen'],
]
  .map((cells) => cells.join('\t'))
  .join('\n');

async function accessible(page: Page) {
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

test.beforeAll(async () => {
  test.setTimeout(240_000);
  const ops = coreApi(await staffToken());
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: PRODUCTS.map((p) => ({
        categoryId: categoryId!,
        slug: p.slug,
        title: p.title,
        brand: 'E2E',
        description: 'Made by the BOQs spec: a product a pasted BOQ row names.',
        hsn: '69072100',
        attributes: {},
        imageIds: [],
        variants: [{ sku: p.sku, attributes: {} }],
      })) as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.length === PRODUCTS.length && results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);
  const seller = await cachedSellerToken();
  const orgId = (await identityApi(seller).GET('/v1/me')).data?.activeOrgId;
  expect(orgId, 'the smoke seller’s organisation').toBeTruthy();
  const api = coreApi(seller);
  const path = { params: { path: { orgId: orgId! } } };
  const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  for (const { productId } of results) {
    const detail = (
      await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId! } } })
    ).data!;
    if (detail.product.status !== 'active') {
      await ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: productId! } },
        body: { status: 'active' },
      });
    }
    const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: {
        variantId: detail.product.variants[0]!.id,
        locationId: location!.id,
        pricePaise: '100000',
        unit: 'BOX',
        stock: 500,
      },
    });
    expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  }
});

test('a BOQ pasted → two rows matched, one not → into the cart at its quantities @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await customerSession(context, `boqs-${Date.now()}@example.com`, WEB);

  await page.goto('/account/boqs');
  await expect(page.getByRole('heading', { level: 1, name: 'BOQs' })).toBeVisible();
  await expect(page.getByText('No BOQs yet')).toBeVisible();
  await page.getByRole('link', { name: 'Upload a BOQ' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Make a BOQ' })).toBeVisible();

  // The rows are read in the browser; until the page is interactive a paste is not seen.
  await page.getByLabel('Name this BOQ').fill('Flat 402');
  const paste = page.getByLabel('Or paste the rows from Excel, with the header row');
  await expect(async () => {
    await paste.fill('');
    await paste.fill(PASTED);
    await expect(page.getByRole('status')).toContainText('3 rows ready to send', {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await accessible(page);
  await page.getByRole('button', { name: 'Make the BOQ from 3 rows' }).click();
  await expect(page).toHaveURL(/\/account\/boqs\/boq_[0-9A-Z]{26}\?notice=boq_made/);
  await expect(page.getByRole('status')).toContainText('BOQ made.');

  // The SKU row and the words row are matched; the third is shown, unmatched, in its room.
  const bySku = page.getByRole('group', { name: 'Row 1: Quokka floor tile E2E-BOQ-1' });
  await expect(bySku.getByText('Matched', { exact: true })).toBeVisible();
  await expect(bySku.getByRole('link', { name: 'Quokka floor tile' })).toHaveAttribute(
    'href',
    /\/products\/e2e-boq-quokka-tile\?sku=E2E-BOQ-1$/,
  );
  await expect(bySku.getByText('As given: 12')).toBeVisible();
  const byWords = page.getByRole('group', { name: 'Row 2: Wombat basin mixer' });
  await expect(byWords.getByText('Matched', { exact: true })).toBeVisible();
  const none = page.getByRole('group', { name: 'Row 3: Xyzzy plinth widget' });
  await expect(none.getByText('No match', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Kitchen' })).toBeVisible();
  await accessible(page);

  // Into the cart: both matched lines, at the BOQ's quantities.
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=boq_carted/);
  await expect(page.getByRole('status').first()).toContainText('Your BOQ’s matched rows');
  await expect(page.getByLabel(/ of Quokka floor tile$/)).toHaveValue('12');
  await expect(page.getByLabel(/ of Wombat basin mixer$/)).toHaveValue('2');
  await expect(page.getByText('Xyzzy plinth widget')).toHaveCount(0);

  // The BOQ is listed as in the cart.
  await page.goto('/account/boqs');
  await expect(page.getByRole('link', { name: /Flat 402/ })).toContainText('In your cart');
  await expect(page.getByRole('link', { name: /Flat 402/ })).toContainText('3 rows · 2 matched');
});

/** TD-02 (boq.md B6–B8): a heading, a quantity that reads two ways, the tile in two rooms. */
const PASTED_TO_REVIEW = [
  ['item', 'size', 'quantity', 'unit', 'room'],
  ['GROUND FLOOR', '', '', '', ''],
  ['Quokka floor tile E2E-BOQ-1', '', '1,200', 'boxes', 'Bathroom'],
  ['Quokka floor tile E2E-BOQ-1', '', '3', 'boxes', 'Kitchen'],
]
  .map((cells) => cells.join('\t'))
  .join('\n');

test('a heading and an ambiguous quantity reviewed, never guessed; one tile in two rooms carted as one line @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await customerSession(context, `boqs-review-${Date.now()}@example.com`, WEB);
  await page.goto('/account/boqs/new');
  await page.getByLabel('Name this BOQ').fill('Flat 403');
  const paste = page.getByLabel('Or paste the rows from Excel, with the header row');
  await expect(async () => {
    await paste.fill('');
    await paste.fill(PASTED_TO_REVIEW);
    await expect(page.getByRole('status')).toContainText('3 rows ready to send', {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('status')).toContainText('2 rows to review on the next page');
  await page.getByRole('button', { name: 'Make the BOQ from 3 rows' }).click();
  await expect(page).toHaveURL(/\/account\/boqs\/boq_[0-9A-Z]{26}\?notice=boq_made/);

  // The row as written, where it was read, and why it waits: nothing was guessed (B6, B7).
  const ambiguous = page.getByRole('group', { name: 'Row 2: Quokka floor tile E2E-BOQ-1' });
  await expect(
    ambiguous.getByText(/Read from row 3 of the file, written as: .*1,200/),
  ).toBeVisible();
  await expect(ambiguous.getByText(/The quantity reads two ways/)).toBeVisible();
  await accessible(page);

  // The buyer says what "1,200" meant; the change is kept with what it was.
  const correction = page.locator('details', { hasText: 'Correct row 2 as written' });
  await correction.getByLabel('Quantity', { exact: true }).fill('12');
  await correction.getByRole('button', { name: 'Save the correction to row 2' }).click();
  await expect(page.getByRole('status').first()).toContainText('Correction saved');
  await expect(
    page
      .locator('details', { hasText: 'Correct row 2 as written' })
      .getByText(/quantity: \(blank\) → 12/),
  ).toBeAttached();

  // The heading names no product: left out.
  const heading = page.getByRole('group', { name: 'Row 1: GROUND FLOOR' });
  await heading.getByLabel('Leave this row out').check();
  await heading.getByRole('button', { name: 'Save row 1' }).click();
  await expect(page.getByRole('status').first()).toContainText('Row saved.');

  // Both rooms' tiles are one cart line holding each row's quantity (B8).
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=boq_carted/);
  await expect(page.getByLabel(/ of Quokka floor tile$/)).toHaveValue('15');
  await page.goBack();
  await page.reload();
  await expect(
    page
      .getByRole('group', { name: 'Row 3: Quokka floor tile E2E-BOQ-1' })
      .getByText('In your cart'),
  ).toBeVisible();
});
