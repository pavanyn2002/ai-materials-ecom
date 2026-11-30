// R1-31 Verify (docs/design/seller-analytics.md §8): a guest views a product the anchor seller
// sells, adds 3 boxes from the buy box, signs in at checkout and pays on the mock aggregator; the
// seller's insights for today then count the view, its offer shown, the cart and the order, as
// core-api answers them and as Seller Hub shows them to its owner, money included. Axe finds no
// serious violation on the insights page, and it fits the phone.
//
// Needs the local stack after the smoke run (global setup), with the storefront's service client
// (`WEB_CLIENT_ID`, `pnpm db:reset`) and Seller Hub on its port.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cachedSellerToken, codeFor, coreApi, identityApi, mailMark, staffToken } from './stack';

const SLUG = 'e2e-insights-tile';
const TITLE = 'Insights floor tile 600 x 600';
const SELLER_HUB = process.env.SELLER_URL ?? 'http://localhost:3002';
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

let productId = '';
let orgId = '';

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

/** The anchor seller's own located offer of a product made for this spec, with stock. */
test.beforeAll(async () => {
  test.setTimeout(180_000);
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
      products: [
        {
          categoryId: categoryId!,
          slug: SLUG,
          title: TITLE,
          brand: 'E2E',
          description: 'Made by the insights spec: one seller’s located offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-INS-TILE', attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId, JSON.stringify(imported.error ?? imported.data)).toBeTruthy();
  productId = result!.productId!;
  const detail = (
    await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId } } })
  ).data!;
  if (detail.product.status !== 'active') {
    await ops.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: productId } },
      body: { status: 'active' },
    });
  }
  const seller = await cachedSellerToken();
  orgId = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const api = coreApi(seller);
  const path = { params: { path: { orgId } } };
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
});

/** Today's figures for the spec's product, as the seller's API answers them. */
async function todays(seller: string) {
  const today = istToday();
  const { data, error } = await coreApi(seller).GET('/v1/orgs/{orgId}/insights', {
    params: { path: { orgId }, query: { from: today, to: today } },
  });
  expect(data, JSON.stringify(error)).toBeTruthy();
  const row = data!.products.find((p) => p.productId === productId);
  return {
    viewed: row?.viewed ?? 0,
    shown: row?.shown ?? 0,
    carted: row?.carted ?? 0,
    cartedUnits: row?.cartedUnits ?? 0,
    orders: row?.orders ?? 0,
    units: row?.units ?? 0,
  };
}

test('a seller’s insights count a shopper’s view, cart and order, and its owner sees the money @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const seller = await cachedSellerToken();
  const before = await todays(seller);

  // The shopper: a guest's view and add from the buy box, then checkout and payment.
  await page.goto(`/products/${SLUG}?quantity=3`);
  await page.getByRole('button', { name: /^Add 3 boxes to cart/ }).click();
  await expect(page.getByText('In your cart on this device at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await page.getByRole('link', { name: 'Sign in and check out' }).click();
  const email = `insights-${Date.now()}@example.com`;
  await page.getByLabel('Email address or mobile number').fill(email);
  const seen = await mailMark(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  // A new account declares its holder is 18 or over (dpdp-loose-ends.md A1).
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
  await page.getByLabel('Address', { exact: true }).fill('12, 4th Cross, Indiranagar');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560038');
  await page.getByLabel('Who takes the goods').fill('Meera Iyer');
  await page.getByLabel('Their mobile number').fill('91234 56780');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);

  // The counts land after each response, the order once the payment reaches core-api.
  await expect(async () => {
    const after = await todays(seller);
    // One view, its offer first; the page the add returns to is not another view.
    expect(after.viewed).toBe(before.viewed + 1);
    expect(after.shown).toBe(before.shown + 1);
    expect(after.carted).toBe(before.carted + 1);
    expect(after.cartedUnits).toBe(before.cartedUnits + 3);
    expect(after.orders).toBe(before.orders + 1);
    expect(after.units).toBe(before.units + 3);
  }).toPass({ timeout: 90_000, intervals: [2_000] });

  // Seller Hub: the owner's insights for today, with the product and the money.
  await context.addCookies([
    { name: 'seller_session', value: seller, url: SELLER_HUB, httpOnly: true, sameSite: 'Lax' },
  ]);
  const today = istToday();
  await page.goto(`${SELLER_HUB}/insights?from=${today}&to=${today}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible();
  await expect(page.getByText(TITLE).first()).toBeVisible();
  await expect(page.getByText('Net sales').first()).toBeVisible();
  await accessible(page);
});
