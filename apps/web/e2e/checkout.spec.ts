// R1-16's checkout (docs/design/storefront.md slice F; marketplace-orders.md §4, §10): a guest
// fills the cart from two sellers' product pages, signs in by code at checkout (the cart moves in,
// SF11), adds the site with who takes the goods, sees each seller's freight and promise, and pays
// once on the mock aggregator. Ops accept for the sellers, the mock carrier's signed webhooks
// deliver both, the customer returns one box with a photo and sees its refund's date, confirms
// the other arrived, and buys the same again. A second test cancels before dispatch. Axe finds no
// serious violation, and nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup): both smoke sellers, their Bengaluru
// locations with pickup contacts, the smoke category's parcel size and commission.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  cachedSecondSellerToken,
  cachedSellerToken,
  carrierEvents,
  codeFor,
  coreApi,
  identityApi,
  mailMark,
  staffToken,
} from './stack';

const TILE = 'e2e-checkout-tile';
const ADHESIVE = 'e2e-checkout-adhesive';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

/** Each smoke seller's own located offer of a product made for this spec, with stock. */
test.beforeAll(async () => {
  test.setTimeout(180_000);
  const staff = await staffToken();
  const ops = coreApi(staff);
  const now = new Date().toISOString();
  for (const code of ['69072100', '3214', '996812']) {
    await ops.POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const product = (slug: string, title: string, hsn: string, sku: string) => ({
    categoryId: categoryId!,
    slug,
    title,
    brand: 'E2E',
    description: 'Made by the checkout spec: one seller’s located offer each.',
    hsn,
    attributes: {},
    imageIds: [],
    variants: [{ sku, attributes: {} }],
  });
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        product(TILE, 'Checkout floor tile 600 x 600', '69072100', 'E2E-CHK-TILE'),
        product(ADHESIVE, 'Checkout tile adhesive 20 kg', '3214', 'E2E-CHK-ADH'),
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
      await ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: productId! } },
        body: { status: 'active' },
      });
    }
    variants.push(detail.product.variants[0]!.id);
  }
  const sellers = [
    { token: await cachedSellerToken(), code: 'SMK-BLR-1', price: '100000', unit: 'BOX' },
    { token: await cachedSecondSellerToken(), code: 'SMK-BLR-2', price: '40000', unit: 'BAG' },
  ] as const;
  for (const [i, s] of sellers.entries()) {
    const orgId = (await identityApi(s.token).GET('/v1/me')).data?.activeOrgId;
    expect(orgId, `seller ${i + 1}’s organisation`).toBeTruthy();
    const api = coreApi(s.token);
    const path = { params: { path: { orgId: orgId! } } };
    const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
      (l) => l.code === s.code,
    );
    expect(location, `${s.code}, made by the smoke run`).toBeTruthy();
    const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: {
        variantId: variants[i]!,
        locationId: location!.id,
        pricePaise: s.price,
        unit: s.unit,
        stock: 500,
      },
    });
    expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  }
});

/** As a guest: the product page's buy box puts `quantity` in the cart on this device. */
async function addToCart(page: Page, slug: string, quantity: number, label: RegExp) {
  await page.goto(`/products/${slug}?quantity=${quantity}`);
  await page.getByRole('button', { name: label }).click();
  await expect(page.getByText('In your cart on this device at this quantity.')).toBeVisible();
}

/** From the cart, sign in by code: checkout opens with the cart moved into the account. */
async function signInAtCheckout(page: Page, email: string) {
  await page.getByRole('link', { name: 'Sign in and check out' }).click();
  await page.getByLabel('Email address or mobile number').fill(email);
  const seen = await mailMark(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  // A new account declares its holder is 18 or over (dpdp-loose-ends.md A1).
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
}

/** A new address with who takes the goods, their mobile and the floor. */
async function newSite(page: Page) {
  await page.getByLabel('Address', { exact: true }).fill('12, 4th Cross, Indiranagar');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560038');
  await page.getByLabel('Who takes the goods').fill('Meera Iyer');
  await page.getByLabel('Their mobile number').fill('91234 56780');
  await page.getByLabel('Floor and lift (optional)').fill('2nd floor, lift works');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
}

/** Pays on the mock aggregator's page; returns the checkout's id. */
async function pay(page: Page) {
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  return page.url().split('/account/orders/')[1]!.split('?')[0]!;
}

/** Ops accept each seller's paid order for it; the platform's carrier picks up and delivers. */
async function acceptAndDeliver(staff: string, checkoutId: string) {
  const ops = coreApi(staff);
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.map((o) => o.status)).toEqual(expect.arrayContaining(['paid']));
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
  return data!.orders.map((o) => o.id);
}

test('a guest fills a two-seller cart, checks out, and follows delivery, a return and a refund @materials', async ({
  page,
}) => {
  const staff = await staffToken();
  const email = `checkout-${Date.now()}@example.com`;

  // The cart on this device, from two sellers' product pages.
  await addToCart(page, TILE, 4, /^Add 4 boxes to cart/);
  await addToCart(page, ADHESIVE, 2, /^Add 2 bags to cart/);
  await page.goto('/cart');
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible();
  await expect(page.locator('[data-slot="cart-group"]')).toHaveCount(2);
  await expect(
    page.locator('[data-slot="cart-line-title"]', { hasText: 'Checkout floor tile' }),
  ).toBeVisible();
  await accessible(page);

  // Sign in at checkout: the cart moves into the account, then the site and paying.
  await signInAtCheckout(page, email);
  await accessible(page);
  await newSite(page);
  await expect(page.locator('[data-slot="cart-group"]')).toHaveCount(2);
  await expect(page.locator('[data-slot="cart-group-delivery"]').first()).toContainText(
    'Arrives by',
  );
  await expect(page.getByLabel('Who takes the goods')).toHaveValue('Meera Iyer');
  await expect(page.getByLabel('Their mobile number')).toHaveValue('9123456780');
  await accessible(page);
  const checkoutId = await pay(page);
  await expect(page.getByText('Payment received. We are confirming it.')).toBeVisible();

  // Each seller accepts (Ops for them); the carrier picks up and delivers with proof.
  await acceptAndDeliver(staff, checkoutId);
  await expect(async () => {
    await page.reload();
    await expect(
      page.locator('[data-slot="shop-order-status"]').filter({ hasText: /^Delivered$/ }),
    ).toHaveCount(2, {
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(page.getByText(/Tax invoice SP\//).first()).toBeVisible();
  await accessible(page);

  // One box of the tile comes back with a photo; its refund shows with the date it is due.
  const tileOrder = page.locator('[data-slot="shop-order"]', { hasText: 'Checkout floor tile' });
  await tileOrder.getByText(/^Return something/).click();
  const returnForm = tileOrder.locator('form', {
    has: page.getByRole('button', { name: 'Ask to return it' }),
  });
  await returnForm.getByLabel('Why are you returning it?').selectOption('damaged');
  await returnForm.getByLabel(/^Checkout floor tile/).fill('1');
  await returnForm.getByLabel('What is wrong?').fill('One box arrived with cracked tiles.');
  await returnForm.getByLabel(/Photos of the goods/).setInputFiles({
    name: 'cracked.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(returnForm.getByText('cracked.png: uploaded')).toBeVisible();
  await returnForm.getByRole('button', { name: 'Ask to return it' }).click();
  await expect(page).toHaveURL(/notice=return_requested/);
  await expect(page.getByText(/Your return \(arrived damaged, a refund\)/)).toBeVisible();
  const ops = coreApi(staff);
  const { data: orders } = await ops.GET('/admin/seller-orders', {
    params: { query: { checkoutId } },
  });
  const returned = orders!.orders.find((o) => o.lines.some((l) => l.sku === 'E2E-CHK-TILE'))!;
  const detail = (
    await ops.GET('/admin/seller-orders/{id}', { params: { path: { id: returned.id } } })
  ).data!;
  await carrierEvents(staff, detail.return!.pickup!.id, ['picked_up', 'delivered']);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/on its way back to the way you paid, expected by/)).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 90_000, intervals: [2_000] });
  await accessible(page);

  // The other part arrived in full; then the same things again, into the cart.
  const adhesiveOrder = page.locator('[data-slot="shop-order"]', {
    hasText: 'Checkout tile adhesive',
  });
  await adhesiveOrder.getByRole('button', { name: 'Everything arrived: confirm delivery' }).click();
  await expect(page).toHaveURL(/notice=order_received/);
  await page.getByRole('button', { name: 'Buy these again' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=reordered/);
  await expect(page.locator('[data-slot="cart-line"]')).toHaveCount(2);

  await page.goto('/account/orders');
  await expect(page.locator(`a[href="/account/orders/${checkoutId}"]`)).toContainText('2 sellers');
  await accessible(page);
  await page.goto('/account/addresses');
  await expect(page.getByText('12, 4th Cross, Indiranagar')).toBeVisible();
  await expect(page.getByText('Meera Iyer · 9123456780 · 2nd floor, lift works')).toBeVisible();
  await accessible(page);
});

test('a seller’s part is cancelled before dispatch and refunded with its date @materials', async ({
  page,
}) => {
  const email = `checkout-cancel-${Date.now()}@example.com`;
  await addToCart(page, ADHESIVE, 3, /^Add 3 bags to cart/);
  await page.goto('/cart');
  await signInAtCheckout(page, email);
  await newSite(page);
  const checkoutId = await pay(page);
  // The page reads itself again until Payments' held event lands.
  await expect(async () => {
    await page.reload();
    await expect(page.locator('[data-slot="shop-order-status"]')).toContainText('Paid', {
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page.getByText('Cancel this part of the order').click();
  await page.getByLabel('Why are you cancelling?').fill('Bought from a shop nearby.');
  await page.getByRole('button', { name: /^Cancel and refund ₹/ }).click();
  await expect(page).toHaveURL(
    new RegExp(`/account/orders/${checkoutId}\\?notice=order_cancelled`),
  );
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/Cancelled: ₹[\d,.]+ (on its way back|refunded)/)).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await accessible(page);
});
