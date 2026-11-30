// The guide's shopping flow: a visitor browses the materials shop, finds a tile by search, puts it
// and an adhesive from another seller in the cart, signs in at checkout, gives the site, pays once
// and follows both deliveries to the tax invoice. Derived from storefront.spec.ts (the shop's
// front, a search, the indexer awaited) and checkout.spec.ts (each smoke seller's located offer,
// the guest cart, signing in at checkout, the site, paying, Ops accepting and the mock carrier
// delivering, confirming a delivery).
import { expect, test, type Page } from '@playwright/test';
import {
  cachedSecondSellerToken,
  cachedSellerToken,
  codeFor,
  coreApi,
  mailMark,
  staffToken,
} from '../stack';
import {
  acceptAndDeliver,
  deliverTo,
  guide,
  liveProducts,
  offerAt,
  payOnTestPage,
} from './guide-kit';

const TILE = {
  slug: 'guide-satin-grey-floor-tile',
  title: 'Satin grey vitrified floor tile 600 x 600',
  sku: 'GD-SHOP-TILE',
  description: 'A matt grey vitrified tile for living rooms and kitchens, 4 tiles a box.',
};
const ADHESIVE = {
  slug: 'guide-tile-adhesive-20kg',
  title: 'Polymer tile adhesive 20 kg',
  sku: 'GD-SHOP-ADH',
  description: 'A grey cement adhesive for vitrified tiles on floors and walls.',
  brand: 'Nandi Building Products',
  hsn: '3214',
};

/** As a guest: the product page's buy box puts `quantity` in the cart on this device. */
async function addToCart(page: Page, slug: string, quantity: number, label: RegExp) {
  await page.goto(`/products/${slug}?quantity=${quantity}`);
  await page.getByRole('button', { name: label }).click();
  await expect(page.getByText('In your cart on this device at this quantity.')).toBeVisible();
}

test('buy materials: browse, search, cart, check out and follow the delivery @materials', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const shot = guide(page, 'buy-materials');
  const staff = await staffToken();
  const ops = coreApi(staff);
  const [tile, adhesive] = await liveProducts(ops, [TILE, ADHESIVE]);
  await offerAt(await cachedSellerToken(), 'SMK-BLR-1', tile!.variantId, '100000', 'BOX');
  await offerAt(await cachedSecondSellerToken(), 'SMK-BLR-2', adhesive!.variantId, '40000', 'BAG');
  // The indexer picks the tile up from its catalogue events (storefront.spec.ts).
  await expect(async () => {
    const found = await fetch('http://localhost:4006/v1/search/products?q=satin%20grey');
    const body = (await found.json()) as { hits: { slug: string }[] };
    expect(body.hits.map((h) => h.slug)).toContain(TILE.slug);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.goto('/products');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('priced with GST');
  await expect(page.getByRole('searchbox', { name: 'Search materials' })).toBeVisible();
  await shot(
    'Open the materials shop',
    'The shop sells tiles, adhesives, fittings and other building materials from checked sellers, with prices that include tax. Browse by category or search.',
  );

  await page.goto('/search?q=satin+grey+tile');
  await expect(page.getByRole('link', { name: new RegExp(TILE.title) })).toBeVisible();
  await shot(
    'Search for what you need',
    'Type what you are looking for. The search forgives small spelling mistakes and shows each product with its price.',
    { fullPage: true },
  );

  await page.goto(`/products/${TILE.slug}?quantity=4`);
  await expect(page.getByRole('heading', { level: 1, name: TILE.title })).toBeVisible();
  await expect(page.locator('#buy')).toContainText('Sold by');
  await shot(
    'Read the product page',
    'A product page shows the price, who sells it, when it can reach you and the product’s details. Choose how many boxes you need.',
    { target: page.locator('#buy') },
  );
  await page.getByRole('button', { name: /^Add 4 boxes to cart/ }).click();
  await expect(page.getByText('In your cart on this device at this quantity.')).toBeVisible();
  await addToCart(page, ADHESIVE.slug, 2, /^Add 2 bags to cart/);

  await page.goto('/cart');
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible();
  await expect(page.locator('[data-slot="cart-group"]')).toHaveCount(2);
  await shot(
    'Check your cart',
    'Your cart groups the items by seller, as each seller delivers their own part. You can shop without signing in; you sign in only to check out.',
    { fullPage: true },
  );

  // Sign in at checkout: the cart moves into the account (checkout.spec.ts).
  const email = `rohan.shetty.${Date.now()}@example.com`;
  await page.getByRole('link', { name: 'Sign in and check out' }).click();
  await page.getByLabel('Email address or mobile number').fill(email);
  const seen = await mailMark(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
  await deliverTo(page, {
    address: '12, 4th Cross, Indiranagar',
    pincode: '560038',
    name: 'Rohan Shetty',
    phone: '91234 56780',
  });
  await page.getByLabel('Floor and lift (optional)').fill('2nd floor, lift works');
  await shot(
    'Say where to deliver',
    'Give the site’s address, who will take the goods and their mobile number. Mention the floor and the lift so the delivery team comes prepared.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
  await expect(page.locator('[data-slot="cart-group-delivery"]').first()).toContainText(
    'Arrives by',
  );
  await shot(
    'Review delivery and pay once',
    'Each seller’s part shows its delivery charge and the day it should arrive. Pay once for everything.',
    { fullPage: true },
  );

  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  const checkoutId = await payOnTestPage(page);
  await expect(page.getByText('Payment received. We are confirming it.')).toBeVisible();
  // The aggregator's word lands a moment after the redirect: wait until the order no longer asks
  // to be paid.
  await expect(async () => {
    await page.reload();
    await expect(page.locator('#pay-title')).toHaveCount(0, { timeout: 2_000 });
    await expect(page.locator('[data-slot="shop-order-status"]')).toHaveCount(2, {
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await shot(
    'Your order is placed',
    'The order page confirms your payment and shows each seller’s part with its own progress. On a phone, scroll each part’s list of items sideways to see their prices.',
    { fullPage: true },
  );

  // Each seller accepts (Ops for them); the carrier picks up and delivers.
  await acceptAndDeliver(staff, checkoutId);
  await expect(async () => {
    await page.reload();
    await expect(
      page.locator('[data-slot="shop-order-status"]').filter({ hasText: /^Delivered$/ }),
    ).toHaveCount(2, { timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(page.getByText(/Tax invoice SP\//).first()).toBeVisible();
  await shot(
    'Follow the delivery',
    'Each seller’s part is tracked to your door, with its tracking number. Once delivered, its tax invoice is ready to download from the order. Scroll the list of items sideways to see their prices.',
    { target: page.locator('[data-slot="shop-order"]', { hasText: TILE.title }) },
  );

  const adhesiveOrder = page.locator('[data-slot="shop-order"]', { hasText: ADHESIVE.title });
  await adhesiveOrder.getByRole('button', { name: 'Everything arrived: confirm delivery' }).click();
  await expect(page).toHaveURL(/notice=order_received/);
  await shot(
    'Confirm what arrived',
    'Confirm when everything has arrived in good condition. If something is broken or missing, report it or ask to return it from the same order instead.',
    { target: adhesiveOrder },
  );
});
