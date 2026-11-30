// R1-14's trade accounts (docs/design/trade-accounts.md §8): a designer signs up their firm for a
// trade account with GST, Ops verify it with a tier through the API, the cart shows list prices
// for the designer and the tier's prices for the firm, the checkout pays, the seller (Ops for it)
// accepts, the carrier delivers, and the order's tax invoice names the firm and its GSTIN. Axe finds
// no serious violation, and nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its Bengaluru
// location with a pickup contact, the smoke category's parcel size and commission.
import AxeBuilder from '@axe-core/playwright';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  cachedSellerToken,
  carrierEvents,
  coreApi,
  identityApi,
  signIn,
  staffToken,
} from './stack';

const TILE = 'e2e-trade-tile';
const TIER = 'e2e_gold';
const env = JSON.parse(
  readFileSync(new URL('../../../.local/env.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const paymentsApi = (token: string) =>
  createPaymentsClient({
    baseUrl: env['core-api']?.PAYMENTS_URL ?? 'http://localhost:4003',
    getToken: () => token,
  });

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

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run. */
function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** The tier at 10% off by default, and the smoke seller's located offer of a tile for this spec. */
test.beforeAll(async () => {
  test.setTimeout(180_000);
  const ops = coreApi(await staffToken());
  const now = new Date().toISOString();
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: now },
  });
  const tier = await ops.POST('/admin/pricing/trade-tiers', {
    body: { tier: TIER, scope: 'default', discountBps: 1000, effectiveFrom: now },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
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
          title: 'Trade floor tile 600 x 600',
          brand: 'E2E',
          description: 'Made by the trade spec: one seller’s located offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-TRD-TILE', attributes: {} }],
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
});

test('a designer’s firm gets a trade account, buys at its tier and is invoiced with its GSTIN @materials', async ({
  page,
}) => {
  const staff = await staffToken();
  const ops = coreApi(staff);
  const run = Date.now();
  const email = `trade-${run}@example.com`;
  const firm = `E2E Design Studio ${run} Private Limited`;
  const { pan, gstin } = firmIds();

  // The designer applies for the firm, registered for GST.
  await signIn(page, email);
  await page.goto('/account/trade');
  await expect(page.getByRole('heading', { level: 1, name: 'Trade account' })).toBeVisible();
  await accessible(page);
  await page.getByLabel('Legal name of the business').fill(firm);
  await page.getByLabel('What it is').selectOption('private_limited');
  await page.getByLabel('What it does').selectOption('interior_designer');
  await page.getByLabel('The business’s PAN').fill(pan);
  await page.getByRole('textbox', { name: 'GSTIN' }).fill(gstin);
  await page.getByLabel('Address', { exact: true }).fill('7 Lavelle Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560001');
  await page.getByRole('button', { name: 'Apply for a trade account' }).click();
  await expect(page).toHaveURL(/notice=trade_sent/);
  await expect(page.getByRole('heading', { name: 'We are checking your business' })).toBeVisible();

  // Ops verify it with the tier, through the API (the queue's screen is Ops').
  const listed = await ops.GET('/admin/network/parties', {
    params: { query: { kind: 'trade_buyer', status: 'in_review', q: firm } },
  });
  const orgId = listed.data?.parties[0]?.orgId;
  expect(orgId, JSON.stringify(listed.error ?? listed.data)).toBeTruthy();
  const approved = await ops.POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId: orgId! } },
    body: { decision: 'approve', note: 'PAN and GSTIN checked.', tradeTier: TIER },
  });
  expect(approved.data?.party.tradeTier, JSON.stringify(approved.error)).toBe(TIER);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Verified, on the E2e gold tier' })).toBeVisible();
  await accessible(page);

  // For themselves the designer pays list prices; for the firm, the tier's.
  await page.goto(`/products/${TILE}?quantity=4`);
  await page.getByRole('button', { name: /^Add 4 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await expect(page.getByRole('heading', { name: 'Buying for' })).toBeVisible();
  await expect(page.locator('[data-slot="cart-line-trade"]')).toHaveCount(0);
  await page.getByLabel(new RegExp(`^${firm} · GSTIN ${gstin}`)).check();
  await page.getByRole('button', { name: 'Price the cart for this' }).click();
  await expect(page).toHaveURL(/cart=buyer_business/);
  await expect(page.locator('[data-slot="cart-line-trade"]')).toHaveText('Trade price, 10% off');
  // 4 boxes at ₹1,000 less 10%: ₹400 off before GST.
  await expect(page.locator('[data-slot="cart-summary-money"]')).toContainText('₹400');
  await accessible(page);

  // The checkout is bought for the firm and pays once.
  await page.getByRole('link', { name: 'Check out' }).click();
  await page.getByLabel('Address', { exact: true }).fill('3, 2nd Main, Jayanagar');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560041');
  await page.getByLabel('Who takes the goods').fill('Ravi Kumar');
  await page.getByLabel('Their mobile number').fill('91234 56781');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByText(`Buying for ${firm}, GSTIN ${gstin}`)).toBeVisible();
  await accessible(page);
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  const checkoutId = page.url().split('/account/orders/')[1]!.split('?')[0]!;
  await expect(page.getByRole('heading', { name: 'Billed to' })).toBeVisible();
  await expect(page.getByText(`GSTIN ${gstin}`)).toBeVisible();

  // The seller accepts (Ops for it); the carrier delivers; the tax invoice names the firm.
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.map((o) => o.status)).toEqual(['paid']);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const { data: orders } = await ops.GET('/admin/seller-orders', {
    params: { query: { checkoutId } },
  });
  const order = orders!.orders[0]!;
  expect(order.lines[0]).toMatchObject({ taxablePaise: '360000' });
  const accepted = await ops.POST('/admin/seller-orders/{id}/accept', {
    params: { path: { id: order.id } },
    body: {} as never,
  });
  expect(accepted.data?.shipmentId, JSON.stringify(accepted.error)).toBeTruthy();
  await carrierEvents(staff, accepted.data!.shipmentId!, ['picked_up', 'delivered']);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/Tax invoice SP\//).first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const held = (await ops.GET('/admin/seller-orders/{id}', { params: { path: { id: order.id } } }))
    .data!;
  const invoices = await paymentsApi(staff).GET('/v1/invoices', {
    params: { query: { holdId: held.holdId } },
  });
  const supply = invoices.data?.invoices.find((i) => i.kind === 'supply');
  expect(supply, JSON.stringify(invoices.error)).toMatchObject({
    recipientName: firm,
    recipientGstin: gstin,
    recipientAddress: '7 Lavelle Road, Bengaluru, KA 560001',
  });
  await accessible(page);
});
