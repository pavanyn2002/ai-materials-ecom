// The guide's listing flow in Seller Hub: a ready seller downloads its category's template, uploads
// it filled in, checks and applies it, finds its offers and records stock by hand, then runs a
// discount of its own and writes a sponsored campaign. From seller.spec.ts (the template, the
// offers and the stock), promotions.spec.ts and ads.spec.ts (the Seller Hub half), on a seller
// readied as promotions.spec.ts does.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { staffToken } from '../stack';
import {
  act,
  BATCH,
  COLLECTION,
  catalogue,
  exact,
  guide,
  readySeller,
  type Product,
} from './guide-kit';

const RUN = Date.now().toString(36).toUpperCase();
const CATEGORY = `${COLLECTION} floor tiles`;
const PRODUCTS: Product[] = [
  'Ivory Matt',
  'Slate Grey Satin',
  'Teak Wood Plank',
  'Carrara White Gloss',
  'Terracotta Rustic',
  'Charcoal Stone',
].map((name, i) => ({ title: `${name} 600x600`, sku: `FT${BATCH}-${i + 1}` }));

test('a seller lists its range from the template, keeps stock and promotes it @materials', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const staff = await staffToken();
  const step = guide(page, 'seller-list-and-promote');
  const { categoryId } = await catalogue(
    staff,
    `guide-floor-${RUN.toLowerCase()}`,
    CATEGORY,
    PRODUCTS,
  );
  await readySeller(
    page,
    staff,
    categoryId,
    CATEGORY,
    `guide-lister-${RUN.toLowerCase()}@example.com`,
    'Ganesh Tile House',
  );

  // The category's template.
  await page.goto(`/listings/upload?category=${categoryId}`);
  await expect(page.getByRole('heading', { name: 'Bulk upload' })).toBeVisible();
  await step(
    'Download your category’s template',
    'Bulk upload lists many products at once. Download the template for a category: one row per product, with your SKU, price, stock and pickup address code.',
  );
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: `Download the ${CATEGORY} template` }).click(),
  ]);
  const header = readFileSync((await download.path())!, 'utf8').trim();
  expect(header).toMatch(/^seller_sku,sku,gtin,brand,model,/);
  const columns = header.split(',');
  const rows = PRODUCTS.map((p, i) => {
    const cells: Record<string, string> = {
      seller_sku: `GTH-${i + 1}`,
      sku: p.sku,
      location_code: 'SHOP-1',
      price: String(950 + 50 * i),
      stock: '50',
      low_stock_at: '5',
      unit: 'BOX',
    };
    return columns.map((c) => cells[c] ?? '').join(',');
  });

  // Checked first, then applied.
  await page.getByLabel('Your filled-in template').setInputFiles({
    name: 'floor-tiles.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([header, ...rows].join('\n')),
  });
  await expect(page.getByText(`floor-tiles.csv: ${PRODUCTS.length} rows`)).toBeVisible();
  await page.getByRole('button', { name: 'Check the file' }).click();
  const counts = page.getByRole('list', { name: 'Counts' });
  await expect(counts).toContainText(`${PRODUCTS.length} to list`);
  await expect(counts).toContainText('0 not listed');
  await expect(page.getByRole('heading', { name: 'What would happen' })).toBeVisible();
  // The file and its report sit under the template's columns: show just that part.
  const yourFile = page.getByRole('region', { name: '2. Your file' });
  await step(
    'Upload the filled-in template and check it',
    'Upload the file and check it first: each row shows the catalogue product it matched and what would happen. Nothing is listed yet.',
    { target: yourFile },
  );
  await page.getByRole('button', { name: `Apply ${PRODUCTS.length} rows` }).click();
  await expect(page.getByRole('heading', { name: 'What happened' })).toBeVisible();
  await expect(counts).toContainText(`${PRODUCTS.length} listed`);
  await step(
    'Apply it',
    'Apply the checked file and the rows become offers on sale, with their price and stock.',
    { target: yourFile },
  );

  // The offers, and stock kept by hand on one of them.
  await page.goto('/offers');
  await expect(page.locator('[data-slot="figure"]', { hasText: 'On sale' })).toContainText(
    String(PRODUCTS.length),
  );
  await step(
    'See your offers',
    'Offers lists everything you sell with its price, stock and dispatch time, and counts what is running low or due a recount. Open an offer to see its listing quality and what to fix.',
    { fullPage: true },
  );
  await page.getByRole('link', { name: PRODUCTS[0]!.title, exact: true }).click();
  await expect(page.getByRole('heading', { name: PRODUCTS[0]!.title })).toBeVisible();
  await act(page, 'Confirm this count', 'stock_confirmed');
  const change = page.getByRole('form', { name: 'Record a stock change' });
  await change.getByLabel(/^What happened/).selectOption('received');
  await change.getByLabel(/^Units/).fill('5');
  await change.getByLabel(/^Reason/).fill('Delivery from the factory');
  await act(page, 'Record the change', 'stock_received');
  await expect(page.getByRole('table', { name: 'The latest stock movements' })).toContainText(
    'Delivery from the factory',
  );
  await step(
    'Keep stock right by hand',
    'On any offer, confirm the count in one tap or record units received, sold or damaged with a reason. Every change is kept as a stock movement.',
    { fullPage: true },
  );

  // A discount of the seller's own.
  await page.goto('/promotions');
  await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
  await page.getByLabel('Name buyers see').fill('Tile week');
  await page.getByLabel('Percentage off').fill('10');
  await page.getByLabel(new RegExp(exact(PRODUCTS[0]!.title))).check();
  const last = new Date(Date.now() + 30 * 86_400_000);
  await page
    .getByLabel('Last day')
    .fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(last));
  await page.getByLabel('Budget, ₹').fill('5000');
  await step(
    'Write a promotion',
    'Name the discount buyers see, choose the percentage off, the offers it covers, its last day and a budget.',
    { target: page.getByRole('region', { name: 'New promotion' }) },
  );
  await act(page, 'Save the promotion', 'promotion_created');
  await expect(page.getByRole('row', { name: /Tile week/ })).toContainText('Draft');
  await act(page, 'Start Tile week', 'promotion_activate');
  await expect(page.getByRole('row', { name: /Tile week/ })).toContainText('Running');
  await step(
    'Start it',
    'A saved promotion is a draft until you start it. Running, it comes off your line in the buyer’s cart before GST, until its budget or last day.',
  );

  // A sponsored campaign, sent for review.
  await page.goto('/ads');
  await expect(page.getByRole('heading', { name: 'Sponsored ads', level: 1 })).toBeVisible();
  await page.getByLabel('Campaign name').fill('Floor tile week');
  await page.getByLabel(new RegExp(exact(PRODUCTS[1]!.title))).check();
  await page.getByLabel(/^Keywords/).fill('floor tiles');
  await page.getByLabel('Bid per click for these keywords, ₹').fill('9');
  await page.getByLabel('Daily budget, ₹').fill('500');
  await step(
    'Write a sponsored campaign',
    'Choose the offers to show, the search words to bid on, what you pay per click and a daily budget.',
    { target: page.getByRole('region', { name: 'New campaign' }) },
  );
  await act(page, 'Save the campaign', 'campaign_created');
  await expect(page.getByRole('row', { name: /Floor tile week/ })).toContainText('Draft');
  await act(page, 'Send for review Floor tile week', 'campaign_submit');
  await expect(page.getByRole('row', { name: /Floor tile week/ })).toContainText('In review');
  await step(
    'Send it for review',
    'Our team reviews each campaign. Once approved, your offers show in search labelled as sponsored, and you see clicks and spend each day.',
  );
});
