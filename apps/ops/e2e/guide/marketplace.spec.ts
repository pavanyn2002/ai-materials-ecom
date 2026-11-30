// The guide's marketplace flow: a product found by its SKU and a seller's offer of it taken down and
// restored, a smart collection made by rule and published, then a failed delivery on the orders
// board worked through the exception workspace to resolved. Derived from marketplace.spec.ts (the
// product, the offer, the board and the order's note), smart-collections.spec.ts (the collection)
// and order-exceptions.spec.ts (the workspace). Set up through the APIs as they do: a product of
// the run on sale at the smoke seller, a customer's paid order, Ops accept it for the seller and
// the mock carrier reports the failed attempt.
import { expect, test } from '@playwright/test';
import { acceptForSeller, carrier, eventually, paidOrder } from '../market';
import { coreApi, signIn, staffSession } from '../support';
import { guide, productOnSale, unitOfRun } from './guide-kit';

const shot = guide('marketplace');
const run = unitOfRun();
const SKU = `KVR-IVR-6060-${run}`;
const TITLE = 'Ivory matt floor tile, 600 x 600 mm';
const BRAND = 'Kaveri Ceramics';
const CATEGORY = 'smoke-site-materials';

test('guide: moderate the marketplace and resolve a failed delivery @materials', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const staff = await staffSession(page);
  const { productId, variantId, offerId } = await productOnSale(staff, {
    sku: SKU,
    slug: `kaveri-ivory-matt-${run}`,
    title: TITLE,
    brand: BRAND,
    description: 'Glazed vitrified floor tile, four to a box.',
  });

  // A product found by its SKU; a seller's offer of it taken down, then restored.
  await page.goto(`/search?q=${encodeURIComponent(SKU)}`);
  await page.getByRole('link', { name: TITLE }).first().click();
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${productId}`));
  await expect(page.getByLabel(`Why take ${SKU} down`)).toBeVisible();
  await shot(
    page,
    1,
    'Open a product and its sellers’ offers',
    'Search finds a product by its exact SKU. Its page shows the product as customers see it and, at the foot, every seller’s offer of it with price and stock; scroll the offers table sideways to reach the take-down button.',
    { fullPage: true },
  );
  await page.getByLabel(`Why take ${SKU} down`).fill('Price far above the MRP on the box.');
  await page.getByRole('button', { name: 'Take down' }).click();
  await expect(page.getByText('Taken down').first()).toBeVisible();
  // The offers sit below the product's details: capture them, the taken-down offer in its row.
  const offers = page.getByRole('region', { name: 'Sellers’ offers', exact: true });
  await expect(offers.getByRole('button', { name: new RegExp(`^Restore ${SKU}`) })).toBeVisible();
  await shot(
    page,
    2,
    'Take down an offer that breaks the rules',
    'Give the reason and take the offer down; customers stop seeing it at once. Restore it when the seller has fixed it.',
    { target: offers },
  );
  await page.getByRole('button', { name: new RegExp(`^Restore ${SKU}`) }).click();
  await expect(page.getByLabel(`Why take ${SKU} down`)).toBeVisible();

  // A collection by rule, placed on Tiles, published; the list says it is by rule.
  const collection = 'Ivory floor tiles in stock';
  await page.goto('/catalogue/collections/new');
  await page.getByLabel('Slug').fill(`ivory-floor-tiles-${run}`);
  await page.getByLabel('Title').fill(collection);
  await page.getByRole('radio', { name: /Smart \(by rule\)/ }).check();
  await page.getByLabel('Category', { exact: true }).selectOption(CATEGORY);
  await page.getByLabel('Brands (optional)').fill(BRAND);
  await page.getByLabel('How many to show').fill('8');
  await page.getByRole('checkbox', { name: 'Tiles', exact: true }).check();
  await shot(
    page,
    3,
    'Make a collection by rule',
    'A smart collection fills itself: choose a category, brands and how many to show, and the storefront lists the matching products that are in stock. Tick the category pages it should appear on.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Create collection' }).click();
  await expect(page.getByRole('heading', { level: 1, name: collection })).toBeVisible();
  await expect(page.getByLabel('Brands (optional)')).toHaveValue(BRAND);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published').first()).toBeVisible();
  await shot(
    page,
    4,
    'Publish the collection',
    'A collection is saved as a draft. Publish it and it shows on the category pages you chose.',
  );
  await page.goto('/catalogue/collections');
  await expect(page.getByRole('row').filter({ hasText: collection }).first()).toContainText(
    'By rule, up to 8',
  );
  await shot(
    page,
    5,
    'See every collection',
    'The collections list shows each collection and how it is filled: a fixed list of products, or a rule and how many it shows.',
  );

  // A paid order whose delivery fails: on the board, then in the exception workspace.
  const { orderId } = await paidOrder(page, staff, {
    email: `nikhil.rao.${run}@example.com`,
    variantId,
    offerId,
    quantity: 3,
  });
  const shipmentId = await acceptForSeller(staff, orderId);
  await carrier(staff, shipmentId, ['picked_up', 'out_for_delivery', 'failed']);
  await page.goto('/marketplace');
  await expect(page.getByRole('heading', { level: 1, name: 'Marketplace orders' })).toBeVisible();
  const failed = page.getByRole('region', { name: /^Delivery failed \(\d+\)$/ });
  const boardRow = failed.getByRole('row').filter({ hasText: orderId });
  await expect(boardRow).toBeVisible();
  await expect(boardRow.getByText('Site locked, nobody answered')).toBeVisible();
  await shot(
    page,
    6,
    'Watch the orders board',
    'The marketplace orders board groups orders that need attention, such as failed deliveries, with what the carrier reported.',
  );

  await eventually(
    'the failed delivery’s exception',
    async () => {
      const { data } = await coreApi(staff).GET('/admin/order-exceptions', {
        params: { query: { orderId, kind: 'delivery_failed', status: 'open' } },
      });
      return data?.exceptions[0]?.id;
    },
    120,
  );
  await page.goto('/marketplace/exceptions');
  await expect(page.getByRole('heading', { level: 1, name: 'Order exceptions' })).toBeVisible();
  await page.getByLabel('Owner').selectOption({ label: 'Nobody’s yet' });
  await page.getByLabel('Kind').selectOption({ label: 'Delivery failed' });
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/owner=unassigned/);
  const row = page.getByRole('row').filter({ hasText: orderId });
  await expect(row).toBeVisible();
  await expect(row.getByText('Nobody yet')).toBeVisible();
  await shot(
    page,
    7,
    'Pick up an exception nobody owns',
    'Every order problem opens an exception. Filter the queue by owner and kind to find the ones waiting for someone.',
  );

  await row.getByRole('link', { name: 'Delivery failed' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Delivery failed' })).toBeVisible();
  await expect(page.getByText('Site locked, nobody answered').first()).toBeVisible();
  await page.getByRole('button', { name: 'Take it', exact: true }).click();
  await expect(page.getByText('The exception is yours now.')).toBeVisible();
  await page.getByRole('link', { name: 'Answer', exact: true }).click();
  const answer = page.getByRole('dialog', { name: 'Answer it' });
  await expect(answer).toBeVisible();
  await answer.getByLabel('Next step').selectOption({ label: 'Arrange a redelivery' });
  await answer
    .getByLabel('Note (who you called, what was agreed)')
    .fill('Called Kiran: the site opens at 10; the carrier tries again tomorrow.');
  await shot(
    page,
    8,
    'Take it and answer with the next step',
    'Take the exception so everyone knows it is yours, then record the next step and a note of who you called and what was agreed.',
  );
  await answer.getByRole('button', { name: 'Save the answer' }).click();
  await expect(page.getByText('Your answer is recorded with its next step.')).toBeVisible();
  await expect(page.getByText('Answered: next, arrange a redelivery.')).toBeVisible();

  await page.getByRole('link', { name: 'Resolve', exact: true }).click();
  const resolve = page.getByRole('dialog', { name: 'Resolve it' });
  await resolve.getByLabel('How it was resolved').selectOption({ label: 'Redelivery arranged' });
  await resolve
    .getByLabel('Evidence (what closed it)')
    .fill('The carrier rebooked the delivery for tomorrow at 10.');
  await resolve.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.getByText('Exception resolved.')).toBeVisible();
  await expect(page.getByText('Resolved: redelivery arranged.')).toBeVisible();
  await shot(
    page,
    9,
    'Resolve it with the evidence',
    'When the problem is fixed, say how it was resolved and what shows it. The exception closes with its full history.',
  );

  await page.goto(`/marketplace/orders/${orderId}`);
  await expect(page.getByRole('heading', { name: 'Handovers' })).toBeVisible();
  await page
    .getByLabel('Add a note (who you called, what was agreed)')
    .fill('Called Kiran again: the site will be open from 10 tomorrow.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Called Kiran again: the site will be open')).toBeVisible();
  await shot(
    page,
    10,
    'Keep notes on the order',
    'The order’s page shows its lines, shipments, handovers and exceptions. Add a note whenever you speak to the customer or the seller.',
    { fullPage: true },
  );
});
