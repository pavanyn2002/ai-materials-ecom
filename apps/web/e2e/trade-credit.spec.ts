// R2-20 (docs/design/trade-credit.md §8): a designer's verified firm applies to the mock lender for
// a credit line with the consent written out, accepts its key facts, buys for the firm and pays
// with the line at checkout; the stand-in lender's transfer funds the order's holds like any
// payment, and the credit page shows the lender's figures and the order paid with it. Ops act
// through the API; the stand-in transfer goes to the mock aggregator's webhook.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its Bengaluru
// location, the smoke category, and the mock lender (`LENDING_PROVIDER=mock`).
import { expect, test } from '@playwright/test';
import { act, noSeriousViolations } from './journey';
import { cachedSellerToken, coreApi, identityApi, signIn, staffToken } from './stack';

const TILE = 'e2e-credit-tile';

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run. */
function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** The smoke seller's tile at ₹1,000 a box, for this spec. */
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
          slug: TILE,
          title: 'Credit floor tile 600 x 600',
          brand: 'E2E',
          description: 'Made by the trade credit spec: one seller’s located offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-CRD-TILE', attributes: {} }],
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

test('a verified firm pays for its order with a credit line from the lending partner @materials', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const ops = coreApi(await staffToken());
  const run = Date.now();
  const firm = `E2E Credit Studio ${run} Private Limited`;
  const { pan, gstin } = firmIds();

  // The firm's trade account, verified by Ops through the API.
  await signIn(page, `credit-${run}@example.com`);
  await page.goto('/account/trade');
  await page.getByLabel('Legal name of the business').fill(firm);
  await page.getByLabel('What it is').selectOption('private_limited');
  await page.getByLabel('What it does').selectOption('interior_designer');
  await page.getByLabel('The business’s PAN').fill(pan);
  await page.getByRole('textbox', { name: 'GSTIN' }).fill(gstin);
  await page.getByLabel('Address', { exact: true }).fill('9 Lavelle Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560001');
  await page.getByRole('button', { name: 'Apply for a trade account' }).click();
  await expect(page).toHaveURL(/notice=trade_sent/);
  const listed = await ops.GET('/admin/network/parties', {
    params: { query: { kind: 'trade_buyer', status: 'in_review', q: firm } },
  });
  const orgId = listed.data?.parties[0]?.orgId;
  expect(orgId, JSON.stringify(listed.error ?? listed.data)).toBeTruthy();
  const approved = await ops.POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId: orgId! } },
    body: { decision: 'approve', note: 'PAN and GSTIN checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);

  // Apply: the consent is written out and ticked before anything goes to the lender.
  await page.goto('/account/trade/credit');
  await expect(page.getByRole('heading', { level: 1, name: 'Trade credit' })).toBeVisible();
  await noSeriousViolations(page);
  await page.getByLabel('Credit limit you ask for (₹)').fill('5,00,000');
  await page.getByRole('checkbox', { name: /a regulated lender/ }).check();
  await act(page, 'Send my application');
  await expect(page.getByText('The lender approved a credit line.')).toBeVisible();

  // The key facts, read and accepted.
  await expect(page.locator('[data-slot="trade-credit-kfs"]')).toContainText('Interest-free');
  await noSeriousViolations(page);
  await page.getByRole('checkbox', { name: /I have read the key facts/ }).check();
  await act(page, 'Accept the credit line');
  await expect(page.locator('[data-slot="trade-credit-line"]')).toContainText('Left to use');

  // Bought for the firm and paid with the line at checkout.
  await page.goto(`/products/${TILE}?quantity=4`);
  await page.getByRole('button', { name: /^Add 4 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await page.getByLabel(new RegExp(`^${firm} · GSTIN ${gstin}`)).check();
  await page.getByRole('button', { name: 'Price the cart for this' }).click();
  await expect(page).toHaveURL(/cart=buyer_business/);
  await page.getByRole('link', { name: 'Check out' }).click();
  await page.getByLabel('Address', { exact: true }).fill('4, 2nd Main, Jayanagar');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560041');
  await page.getByLabel('Who takes the goods').fill('Ravi Kumar');
  await page.getByLabel('Their mobile number').fill('91234 56783');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByText(`Buying for ${firm}, GSTIN ${gstin}`)).toBeVisible();
  await page.getByRole('radio', { name: /^Trade credit from/ }).check();
  await noSeriousViolations(page);
  await page.getByRole('button', { name: 'Place the order and pay' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=lender_paying/);
  await expect(page.getByRole('heading', { name: /^Your lender is paying ₹/ })).toBeVisible();
  await noSeriousViolations(page);

  // The stand-in lender's transfer funds the order's holds: it is paid like any order.
  await act(page, /^Stand-in lender: send the transfer/);
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Your lender is paying/ })).toHaveCount(0, {
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const checkoutId = new URL(page.url()).pathname.split('/').pop()!;
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.map((o) => o.status)).toEqual(['paid']);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });

  // The credit page: the order paid by the lender, and what the firm owes the lender.
  await page.goto('/account/trade/credit');
  await expect(async () => {
    await page.reload();
    await expect(page.locator('[data-slot="trade-credit-drawdowns"]')).toContainText(
      'Paid by the lender',
      { timeout: 2_000 },
    );
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(page.locator('[data-slot="trade-credit-line"]')).toContainText('You owe the lender');
  await noSeriousViolations(page);
});
