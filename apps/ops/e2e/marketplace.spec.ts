// R1-48's marketplace operations (docs/design/marketplace-operations.md §8): Ops find a product in
// global search, take a seller's offer of it down and restore it, place a collection on a category
// and publish it (the storefront's category page shows it), and find a failed delivery among the
// exceptions and note it. Every page passes axe. The order is set up through the APIs: a customer
// buys on the storefront's API, pays on the mock aggregator's page, Ops accept for the seller and
// the mock carrier's signed webhook reports the failed attempt. The range loader (FS-05) checks a
// file of products without changing anything.
//
// Needs the local stack after the smoke run: the smoke seller (seller@example.com) with its
// Bengaluru location SMK-BLR-1, the smoke category with its parcel size and commission; and `web`
// for the mock payment page and the category page.
import { expect, test, type Page } from '@playwright/test';
import { acceptForSeller, carrier, paidOrder, productOnSale, WEB } from './market';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

/**
 * Where the spec's collection is placed: a seeded category, so the storefront knows it. Its tree is
 * cached for ten minutes, and the smoke run makes the smoke category after the storefront read it.
 */
const SHELF = { slug: 'tiles', name: 'Tiles' };
const run = Date.now();
const SKU = `E2E-OPS-${run}`;
const SLUG = `e2e-ops-tile-${run}`;

/** A customer buys 3 boxes and pays on the mock page; Ops accept; the delivery attempt fails. */
async function failedDelivery(page: Page, staff: string, variantId: string, offerId: string) {
  const { orderId } = await paidOrder(page, staff, {
    email: `ops-market-${run}@example.com`,
    variantId,
    offerId,
    quantity: 3,
  });
  const shipmentId = await acceptForSeller(staff, orderId);
  await carrier(staff, shipmentId, ['picked_up', 'out_for_delivery', 'failed']);
  return orderId;
}

test('Ops moderate a product, merchandise a collection and work a failed delivery @materials', async ({
  page,
}) => {
  test.setTimeout(300_000);
  // Reduced motion, so axe never reads a colour halfway through a page's entrance.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const staff = await staffSession(page);
  const { productId, variantId, offerId } = await productOnSale(staff, {
    sku: SKU,
    slug: SLUG,
    title: `Ops spec floor tile ${run}`,
  });

  // Global search finds the product by its exact SKU.
  await page.goto(`/search?q=${encodeURIComponent(SKU)}`);
  await page.getByRole('link', { name: `Ops spec floor tile ${run}` }).click();
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${productId}`));
  await noSeriousViolations(page);

  // A seller's offer taken down with a reason, then restored.
  await page.getByLabel(`Why take ${SKU} down`).fill('Price far above the MRP on the box.');
  await page.getByRole('button', { name: 'Take down' }).click();
  await expect(page.getByText('Taken down').first()).toBeVisible();
  const blocked = await coreApi(staff).GET('/admin/commerce/offers', {
    params: { query: { variantId } },
  });
  expect(blocked.data!.offers.find((o) => o.id === offerId)?.blocked).toMatchObject({
    reason: 'Price far above the MRP on the box.',
  });
  await page.getByRole('button', { name: new RegExp(`^Restore ${SKU}`) }).click();
  await expect(page.getByLabel(`Why take ${SKU} down`)).toBeVisible();

  // A collection placed on a category and published shows on its storefront page.
  const collection = `Ops spec picks ${run}`;
  await page.goto('/catalogue/collections/new');
  await page.getByLabel('Slug').fill(`ops-spec-${run}`);
  await page.getByLabel('Title').fill(collection);
  await page.getByLabel('Add by product id or exact SKU').fill(SKU);
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByRole('checkbox', { name: SHELF.name, exact: true }).check();
  await page.getByRole('button', { name: 'Create collection' }).click();
  await expect(page.getByRole('heading', { level: 1, name: collection })).toBeVisible();
  await noSeriousViolations(page);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published').first()).toBeVisible();
  const shop = await page.context().newPage();
  await expect(async () => {
    await shop.goto(`${WEB}/categories/${SHELF.slug}`);
    await expect(shop.getByRole('heading', { name: collection })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000] });
  await shop.close();

  // A failed delivery is on the exceptions board; Ops note what they did.
  const orderId = await failedDelivery(page, staff, variantId, offerId);
  await page.goto('/marketplace');
  await expect(page.getByRole('heading', { level: 1, name: 'Marketplace orders' })).toBeVisible();
  // The kind's section, "Delivery failed (n)"; the table inside it is a region too. Earlier runs on
  // the same stack leave their own failed deliveries, so the note is read from this order's row.
  const failed = page.getByRole('region', { name: /^Delivery failed \(\d+\)$/ });
  const row = failed.getByRole('row').filter({ hasText: orderId });
  await expect(row).toBeVisible();
  await expect(row.getByText('Site locked, nobody answered')).toBeVisible();
  await noSeriousViolations(page);
  await page.goto(`/marketplace/orders/${orderId}`);
  await page
    .getByLabel('Add a note (who you called, what was agreed)')
    .fill('Called Kiran: the site opens at 10; the carrier tries again tomorrow.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Called Kiran: the site opens at 10')).toBeVisible();
  await noSeriousViolations(page);
});

test('Ops check a range file without changing anything @materials', async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto('/catalogue/import');
  await expect(page.getByRole('heading', { level: 1, name: 'Load a range' })).toBeVisible();
  await noSeriousViolations(page);
  const path = testInfo.outputPath('range.json');
  const { writeFileSync } = await import('node:fs');
  // A category no tree has: core-api refuses the row, and nothing changes either way.
  const product = {
    categoryId: 'cat_00000000000000000000000000',
    slug: `e2e-range-${Date.now()}`,
    title: 'E2E range tile',
    hsn: '6907',
    variants: [{ sku: 'E2E-RANGE-1' }],
  };
  writeFileSync(path, JSON.stringify([product]));
  await page.getByLabel('Range file (JSON)').setInputFiles(path);
  await page.getByRole('button', { name: 'Check only' }).click();
  // Refused by row, or the whole file refused by core-api's schema: never imported.
  await expect(page.getByText(/Checked; nothing changed.|Not loaded./)).toBeVisible();
  await expect(page.getByText('Imported.')).toHaveCount(0);
});
