// R2-10's samples (docs/design/samples.md, D22): a signed-in customer orders three samples from
// their product pages ("Order a sample"), checks them out (delivered free, in their own seller
// order) and pays; Ops accept and the mock carrier delivers them; the order shows them as not
// returnable, with each fee waiting for the product. The customer then orders one of the products;
// once it is delivered, that sample's fee goes back to the payment method (never a balance). A
// sixth sample is refused: the product page's button is disabled once five are in the box, and
// core-api answers SAMPLE_LIMIT. Axe finds no serious violation, and nothing is wider than the
// phone.
//
// Needs the local stack after the smoke run (global setup): the first smoke seller, its Bengaluru
// location with a pickup contact, the smoke category's parcel size and commission.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  cachedSellerToken,
  carrierEvents,
  coreApi,
  customerSession,
  identityApi,
  staffToken,
} from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
/** Six tiles of the first smoke seller, each with a sample at ₹300 before GST. */
const SLUGS = [1, 2, 3, 4, 5, 6].map((n) => `e2e-sample-tile-${n}`);
/** Their variants, by the same index, once the set-up made them. */
const VARIANTS: string[] = [];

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
  const staff = await staffToken();
  const ops = coreApi(staff);
  const now = new Date().toISOString();
  for (const code of ['69072100', '996812']) {
    await ops.POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: SLUGS.map((slug, i) => ({
        categoryId: categoryId!,
        slug,
        title: `Sample tile ${i + 1}`,
        brand: 'E2E',
        description: 'Made by the samples spec: one seller’s located offer with a sample.',
        hsn: '69072100',
        attributes: {},
        imageIds: [],
        variants: [{ sku: `E2E-SMP-${i + 1}`, attributes: {} }],
      })) as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);
  const variants = VARIANTS;
  variants.length = 0;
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
    variants.push(detail.product.variants[0]!.id);
  }
  const seller = await cachedSellerToken();
  const orgId = (await identityApi(seller).GET('/v1/me')).data?.activeOrgId;
  expect(orgId, 'the smoke seller’s organisation').toBeTruthy();
  const api = coreApi(seller);
  const path = { params: { path: { orgId: orgId! } } };
  const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  for (const variantId of variants) {
    const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: {
        variantId,
        locationId: location!.id,
        pricePaise: '100000',
        unit: 'BOX',
        stock: 500,
      },
    });
    expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
    // Seller Hub's sample of the offer: ₹300 before GST, plenty on hand, next day in Bengaluru.
    const sampled = await api.PUT('/v1/orgs/{orgId}/offers/{offerId}/sample', {
      params: { path: { orgId: orgId!, offerId: saved.data!.offer.id } },
      body: { pricePaise: '30000', stock: 500, nextDay: true, active: true },
    });
    expect(sampled.data, JSON.stringify(sampled.error)).toBeTruthy();
  }
});

/** "Order a sample" on a product's page puts its sample in the box. */
async function orderSample(page: Page, slug: string) {
  await page.goto(`/products/${slug}`);
  const box = page.locator('[data-slot="order-sample"]');
  await expect(box).toContainText('₹354 with GST');
  await box.getByRole('button', { name: 'Order a sample' }).click();
  await expect(page.getByText('In your sample box.')).toBeVisible();
}

/** At checkout: the saved address (or a new one the first time), then the mock aggregator. */
async function checkOutAndPay(page: Page, first: boolean) {
  await page.goto('/account/checkout');
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
  if (first) {
    await page.getByLabel('Address', { exact: true }).fill('9, 2nd Cross, HSR Layout');
    await page.getByLabel('City').fill('Bengaluru');
    await page.getByLabel('PIN code').fill('560102');
    await page.getByLabel('Who takes the goods').fill('Ritu Menon');
    await page.getByLabel('Their mobile number').fill('91234 56783');
  }
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
  await accessible(page);
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  return page.url().split('/account/orders/')[1]!.split('?')[0]!;
}

/** Ops accept each paid order of the checkout; the platform's carrier picks up and delivers. */
async function acceptAndDeliver(staff: string, checkoutId: string) {
  const ops = coreApi(staff);
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.length).toBeGreaterThan(0);
    expect(data?.orders.every((o) => o.status === 'paid')).toBe(true);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
  for (const order of data!.orders) {
    const accepted = await ops.POST('/admin/seller-orders/{id}/accept', {
      params: { path: { id: order.id } },
      body: {} as never,
    });
    expect(accepted.data?.shipmentId, JSON.stringify(accepted.error)).toBeTruthy();
    await carrierEvents(staff, accepted.data!.shipmentId!, ['picked_up', 'delivered']);
  }
  return data!.orders;
}

test('three samples → delivered → the product ordered → the sample fee refunded to source; a sixth refused @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const staff = await staffToken();
  const token = await customerSession(context, `samples-${Date.now()}@example.com`, WEB);

  // Three samples into the box from their product pages; the cart shows the box and its cap.
  for (const slug of SLUGS.slice(0, 3)) await orderSample(page, slug);
  await page.goto('/cart');
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible();
  await expect(page.locator('[data-slot="cart-group-title"]')).toContainText(['Samples from']);
  await expect(page.locator('[data-slot="cart-line-sample"]')).toHaveCount(3);
  await expect(page.locator('[data-slot="cart-summary-samples"]')).toContainText(
    '3 of 5 samples in your box.',
  );
  await accessible(page);

  // Checked out and paid; the samples travel free, in their own seller order.
  const sampleCheckout = await checkOutAndPay(page, true);
  const [sampleOrder] = await acceptAndDeliver(staff, sampleCheckout);
  expect(sampleOrder?.sample).toBe(true);
  expect(sampleOrder?.money.freightPaise).toBe('0');
  await expect(async () => {
    await page.reload();
    await expect(
      page.locator('[data-slot="shop-order-status"]').filter({ hasText: /^Delivered$/ }),
    ).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const samples = page.locator('[data-slot="shop-order"][data-sample]');
  await expect(samples.getByText('Samples · not returnable')).toBeVisible();
  await expect(samples.getByText(/^Return something/)).toHaveCount(0);
  await expect(samples.locator('[data-slot="shop-order-sample-fees"] li')).toHaveCount(3);
  await expect(
    samples.getByText(/Order this product by .* sample fee comes back/).first(),
  ).toBeVisible();
  await accessible(page);

  // The first tile's product, ordered and delivered: its sample's fee goes back to the payment.
  await page.goto(`/products/${SLUGS[0]}?quantity=2`);
  await page.getByRole('button', { name: /^Add 2 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  const goodsCheckout = await checkOutAndPay(page, false);
  await acceptAndDeliver(staff, goodsCheckout);
  await page.goto(`/account/orders/${sampleCheckout}`);
  await expect(async () => {
    await page.reload();
    await expect(
      page
        .locator('[data-slot="shop-order-sample-fees"] li')
        .filter({ hasText: /sample fee (is on its way back to|refunded to) your payment method/ }),
    ).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [2_000] });
  // No balance appears anywhere: the fee went back to the payment, not into an account.
  await expect(page.getByText(/wallet|balance/i)).toHaveCount(0);
  await accessible(page);
  await page.goto('/account/orders');
  await expect(page.getByText(/wallet|balance/i)).toHaveCount(0);

  // A sixth sample is refused: five fill the box, the sixth page's button is disabled, and
  // core-api says no as well.
  for (const slug of SLUGS.slice(0, 5)) await orderSample(page, slug);
  await page.goto(`/products/${SLUGS[5]}`);
  const sixth = page.locator('[data-slot="order-sample"]');
  await expect(sixth.getByRole('button', { name: 'Order a sample' })).toBeDisabled();
  await expect(sixth).toContainText('Your sample box is full: 5 of 5');
  const cart = await coreApi(token).GET('/v1/cart');
  expect(cart.data?.samples).toEqual({ count: 5, max: 5 });
  const refused = await coreApi(token).PUT('/v1/cart/samples/{variantId}', {
    params: { path: { variantId: VARIANTS[5]! } },
    body: { city: 'Bengaluru' },
  });
  expect(refused.response.status).toBe(409);
  expect(refused.error?.error.code).toBe('SAMPLE_LIMIT');
  await accessible(page);
});
