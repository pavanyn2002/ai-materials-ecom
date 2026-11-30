// R2-03's promotions in the shop (docs/design/promotions.md §6, §8): Ops issue and activate a coupon
// through the API (their screen has its own spec), a customer puts a tile in the cart, has an
// unknown code refused in words, applies the coupon and sees what it takes off, checks out with
// the discount and the amount to pay shown before paying, and pays the discounted price once on
// the mock aggregator. The order shows the discount and what was paid; the seller's order stays at
// the full price (P3). Axe finds no serious violation, and nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its Bengaluru
// location with a pickup contact, the smoke category's parcel size and commission.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cachedSellerToken, coreApi, customerSession, identityApi, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const TILE = 'e2e-promo-tile';
const NAME = 'E2E festive tiles';
/** A coupon code of its own each run: running coupons' codes are unique (promotions.md §2). */
const CODE = `E2E${Date.now().toString(36).toUpperCase()}`;
let promotionId = '';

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

/** Rupees as the app writes them: Indian grouping, paise only when there are some. */
function inr(paise: bigint): string {
  const whole = new Intl.NumberFormat('en-IN').format(paise / 100n);
  const fraction = paise % 100n;
  return `₹${whole}${fraction === 0n ? '' : `.${String(fraction).padStart(2, '0')}`}`;
}

/** The smoke seller's located offer of a tile for this spec, and a running 10% coupon. */
test.beforeAll(async () => {
  test.setTimeout(180_000);
  const ops = coreApi(await staffToken());
  const now = Date.now();
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: new Date(now).toISOString() },
  });
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        {
          categoryId: categoryId!,
          slug: TILE,
          title: 'Promotion floor tile 600 x 600',
          brand: 'E2E',
          description: 'Made by the promotions spec: one seller’s located offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-PRM-TILE', attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId, JSON.stringify(imported.error ?? result)).toBeTruthy();
  const detail = (
    await ops.GET('/admin/catalogue/products/{id}', {
      params: { path: { id: result!.productId! } },
    })
  ).data!;
  if (detail.product.status !== 'active') {
    await ops.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: result!.productId! } },
      body: { status: 'active' },
    });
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

  // Ops issue the coupon as a draft, then start it (promotions.md §3).
  const created = await ops.POST('/admin/pricing/promotions', {
    body: {
      name: NAME,
      kind: 'coupon',
      code: CODE,
      benefit: { kind: 'percent', bps: 1000, capPaise: null },
      minGoodsPaise: '0',
      scope: {},
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
      budgetPaise: '10000000',
      perCustomer: 1,
      totalUses: null,
      ownerRef: null,
    },
  });
  expect(created.data?.status, JSON.stringify(created.error)).toBe('draft');
  promotionId = created.data!.id;
  const started = await ops.POST('/admin/pricing/promotions/{id}/status', {
    params: { path: { id: promotionId } },
    body: { move: 'activate', version: created.data!.version },
  });
  expect(started.data?.status, JSON.stringify(started.error)).toBe('active');
});

/** The coupon ends with the run, so it is never left open on the stack. */
test.afterAll(async () => {
  if (!promotionId) return;
  const ops = coreApi(await staffToken());
  const current = await ops.GET('/admin/pricing/promotions/{id}', {
    params: { path: { id: promotionId } },
  });
  if (current.data?.status !== 'active') return;
  await ops.POST('/admin/pricing/promotions/{id}/status', {
    params: { path: { id: promotionId } },
    body: { move: 'end', version: current.data.version },
  });
});

test('a customer applies a coupon in the cart and pays the discounted price @materials', async ({
  page,
  context,
}) => {
  const run = Date.now().toString(36).toUpperCase();
  const token = await customerSession(context, `promo-${Date.now()}@example.com`, WEB);
  const api = coreApi(token);

  // Four boxes at ₹1,000 with 18% GST: ₹4,720 of goods.
  await page.goto(`/products/${TILE}?quantity=4`);
  await page.getByRole('button', { name: /^Add 4 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible();
  const summary = page.locator('[data-slot="cart-summary-money"]');
  await expect(summary).toContainText('₹4,720');

  // A code nobody issued is refused in words, and the box takes another.
  await page.getByLabel('Coupon code', { exact: true }).fill(`nosuch${run}`);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/cart=coupon_refused/);
  await expect(page.getByText('We do not know this code. Check it, or remove it.')).toBeVisible();
  await accessible(page);

  // The coupon Ops issued, typed in small letters: 10% off the goods.
  await page.getByLabel('Another coupon code').fill(CODE.toLowerCase());
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/cart=coupon_applied/);
  await expect(page.locator('[data-slot="coupon-box"]')).toContainText(`${CODE}: ₹472 off.`);
  await expect(summary).toContainText(`${NAME} (${CODE})`);
  await expect(summary).toContainText('−₹472');
  // Another running promotion (a first order offer) may add to the discount: the page shows
  // core-api's whole discount off the goods.
  const cart = (await api.GET('/v1/cart')).data!;
  expect(cart.coupon).toEqual({ code: CODE, refusal: null });
  expect(cart.promotions.find((p) => p.code === CODE)?.amountPaise).toBe('47200');
  await expect(summary.locator('[data-slot="cart-summary-pay"]')).toContainText(
    inr(472_000n - BigInt(cart.discountPaise)),
  );
  await accessible(page);

  // At checkout, with delivery to the site: the total, the discount, and what to pay, on the
  // button too, before anything is paid.
  await page.getByRole('link', { name: 'Check out' }).click();
  await page.getByLabel('Address', { exact: true }).fill('5, 1st Main, Koramangala');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560034');
  await page.getByLabel('Who takes the goods').fill('Kavya Rao');
  await page.getByLabel('Their mobile number').fill('91234 56782');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
  const addressId = new URL(page.url()).searchParams.get('address')!;
  const priced = (await api.GET('/v1/cart', { params: { query: { addressId } } })).data!;
  expect(priced.payPaise).toBe(
    String(BigInt(priced.totals!.totalPaise) - BigInt(priced.discountPaise)),
  );
  const pay = inr(BigInt(priced.payPaise!));
  const breakdown = page.locator('[data-slot="checkout-money"]');
  await expect(breakdown.locator('div', { hasText: 'Total' })).toContainText(
    inr(BigInt(priced.totals!.totalPaise)),
  );
  await expect(breakdown.locator('div', { hasText: `${NAME} (${CODE})` })).toContainText('−₹472');
  await expect(breakdown.locator('div', { hasText: 'You pay' })).toContainText(pay);
  await expect(page.getByText(/each seller’s tax invoice shows the full price/)).toBeVisible();
  await accessible(page);

  // The aggregator is asked for the discounted amount only.
  await page.getByRole('button', { name: `Pay ${pay}` }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await expect(page.getByRole('heading', { name: `Pay ${pay}` })).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  const checkoutId = page.url().split('/account/orders/')[1]!.split('?')[0]!;

  // The order, once Payments' capture lands: what was paid beside the total, and who paid the
  // discount.
  const paid = page.locator('[data-slot="order-totals"] > div', { hasText: 'You paid' });
  await expect(async () => {
    await page.reload();
    await expect(paid).toContainText(pay, { timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(page.getByText(/paid ₹[\d,.]+ of it to the sellers/)).toBeVisible();
  await expect(page.locator('[data-slot="shop-order"]')).toContainText('You paid for this part');
  const { data: checkout } = await api.GET('/v1/checkouts/{id}', {
    params: { path: { id: checkoutId } },
  });
  expect(checkout?.totals.payPaise).toBe(priced.payPaise);
  expect(checkout?.promotions.map((p) => p.code)).toContain(CODE);
  await accessible(page);

  // P3: the seller's order and its lines stay at the full price; the platform pays the rest.
  const ops = coreApi(await staffToken());
  const { data: orders } = await ops.GET('/admin/seller-orders', {
    params: { query: { checkoutId } },
  });
  expect(orders?.orders[0]?.lines[0]).toMatchObject({
    taxablePaise: '400000',
    totalPaise: '472000',
  });

  // The coupon was used once: paying its checkout cleared it from the cart, so the next cart has
  // none, and typing it again is refused in words.
  await page.goto(`/products/${TILE}?quantity=1`);
  await page.getByRole('button', { name: /^Add 1 box to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  const box = page.locator('[data-slot="coupon-box"]');
  await expect(page.getByLabel('Coupon code', { exact: true })).toBeVisible();
  await expect(box.getByText(CODE, { exact: true })).toHaveCount(0);
  expect((await api.GET('/v1/cart')).data?.coupon).toBeNull();
  await page.getByLabel('Coupon code', { exact: true }).fill(CODE);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/cart=coupon_refused/);
  await expect(box).toContainText(
    'You have used this coupon already, or it is no longer available.',
  );
  await expect(summary).not.toContainText(`(${CODE})`);
  await box.getByRole('button', { name: `Remove the coupon ${CODE}` }).click();
  await expect(page).toHaveURL(/cart=coupon_removed/);
  await expect(page.getByLabel('Coupon code', { exact: true })).toBeVisible();
  await accessible(page);
});
