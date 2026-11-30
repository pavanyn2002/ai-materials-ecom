// TD-17 (docs/design/supplier-credit.md §6): a verified business buys on its supplier's own credit.
// The smoke seller offers credit and opens an account for the business (through the API, as Seller
// Hub's spec drives those screens); at checkout the business accepts the supplier's terms, buys on
// the credit with nothing to pay here, and its order says what is owed to the supplier rather than
// "paid"; a second order above what is left is asked of the supplier, approved, and placed with the
// approval; the business's credit page shows the account, its orders and when they fall due.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its Bengaluru
// location and the smoke category. The feature's switch is turned on through Ops' API.
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { cachedSellerToken, coreApi, identityApi, signIn, staffToken } from './stack';

const TILE = 'e2e-supplier-credit-tile';
const SWITCH = 'commerce.supplier_credit.enabled';

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run. */
function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** The browser's customer session, for the API calls made as the same person. */
async function sessionOf(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === 'web_session');
  if (!cookie) throw new Error('not signed in');
  return cookie.value;
}

/** A trade firm of the signed-in customer, verified by Ops, made the session's organisation. */
async function verifiedFirm(token: string, run: number) {
  const { pan, gstin } = firmIds();
  const legalName = `E2E Supplier Credit ${run} Private Limited`;
  const created = await identityApi(token).POST('/v1/orgs', {
    body: { kind: 'trade_buyer', displayName: legalName, legalName },
  });
  const orgId = created.data!.id;
  await identityApi(token).POST('/v1/me/active-org', { body: { orgId } });
  const api = coreApi(token);
  const at = { params: { path: { orgId } } };
  const saved = await api.PUT('/v1/orgs/{orgId}/network', {
    ...at,
    body: {
      legalName,
      businessType: 'private_limited',
      pan,
      gstClassification: 'registered',
      gstin,
      suppliesMaterials: false,
      profession: 'contractor',
      registeredAddress: {
        line1: '7 Cunningham Road',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560052',
      },
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  await api.POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await coreApi(await staffToken()).POST(
    '/admin/network/parties/{orgId}/decision',
    { ...at, body: { decision: 'approve', note: 'PAN and GSTIN checked.' } },
  );
  expect(approved.data?.party.status, JSON.stringify(approved.error)).toBe('verified');
  return { orgId, legalName, gstin };
}

/** The feature switched on, the smoke seller's tile at ₹1,000 a box, and its offer of credit. */
test.beforeAll(async () => {
  test.setTimeout(180_000);
  const ops = coreApi(await staffToken());
  const set = await ops.POST('/admin/settings/{key}/values', {
    params: { path: { key: SWITCH } },
    body: { value: true },
  });
  expect(set.response.ok, JSON.stringify(set.error)).toBe(true);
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
          title: 'Supplier credit floor tile 600 x 600',
          brand: 'E2E',
          description: 'Made by the supplier credit spec: one seller’s located offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-SCR-TILE', attributes: {} }],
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
      stock: 5000,
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  const offered = await api.PUT('/v1/orgs/{orgId}/credit-offer', {
    ...path,
    body: { offered: true },
  });
  expect(offered.data?.offered, JSON.stringify(offered.error)).toBe(true);
});

/** Boxes of the tile in the cart, bought for the firm, at the checkout's pay step. */
async function toCheckout(page: Page, boxes: number, firm: { legalName: string; gstin: string }) {
  await page.goto(`/products/${TILE}?quantity=${boxes}`);
  await page.getByRole('button', { name: new RegExp(`^Add ${boxes} boxes to cart`) }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  const business = page.getByLabel(new RegExp(`^${firm.legalName} · GSTIN ${firm.gstin}`));
  if (!(await business.isChecked())) {
    await business.check();
    await page.getByRole('button', { name: 'Price the cart for this' }).click();
    await expect(page).toHaveURL(/cart=buyer_business/);
  }
  await page.getByRole('link', { name: 'Check out' }).click();
  // The delivery step first: asked before the page arrives, the address would look absent.
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
  const fresh = page.getByLabel('Address', { exact: true });
  if (await fresh.isVisible()) {
    await fresh.fill('4, 2nd Main, Jayanagar');
    await page.getByLabel('City').fill('Bengaluru');
    await page.getByLabel('PIN code').fill('560041');
    await page.getByLabel('Who takes the goods').fill('Ravi Kumar');
    await page.getByLabel('Their mobile number').fill('91234 56783');
  }
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByText(`Buying for ${firm.legalName}, GSTIN ${firm.gstin}`)).toBeVisible();
}

test('a business buys on its supplier’s credit, asks to go above the limit, and sees what it owes @materials', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const run = Date.now();
  await signIn(page, `supplier-credit-${run}@example.com`);
  const firm = await verifiedFirm(await sessionOf(page), run);

  // The supplier opens an account: ₹20,000 within 30 days of delivery.
  const seller = await cachedSellerToken();
  const sellerOrg = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const opened = await coreApi(seller).PUT('/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}', {
    params: { path: { orgId: sellerOrg, buyerOrgId: firm.orgId } },
    body: { limitPaise: '2000000', termsDays: 30 },
  });
  expect(opened.data?.status, JSON.stringify(opened.error)).toBe('active');
  const accountId = opened.data!.id;

  // At checkout: the terms first, then the credit among the ways to pay.
  await toCheckout(page, 4, firm);
  const panel = page.locator('[data-slot="supplier-credit"]');
  await expect(panel).toHaveAttribute('data-state', 'terms');
  await expect(panel).toContainText('credit of up to ₹20,000');
  await noSeriousViolations(page);
  await panel.getByRole('checkbox', { name: /credit terms for/ }).check();
  await panel.getByRole('button', { name: 'Accept the terms' }).click();
  await expect(page).toHaveURL(/[?&]credit=accepted/);
  await expect(page.getByText(/^Terms accepted\./)).toBeVisible();
  await page.getByRole('radio', { name: /^Buy on .*’s credit: ₹/ }).check();
  await expect(page.getByText(/does not collect or lend this money/).first()).toBeVisible();
  await noSeriousViolations(page);
  await page.getByRole('button', { name: 'Place the order and pay' }).click();
  await expect(page).toHaveURL(
    /\/account\/orders\/chk_[0-9A-Z]{26}\?notice=supplier_credit_placed/,
  );
  await expect(page.getByText(/Order placed on the supplier’s credit/)).toBeVisible();
  // TD-12: owed to the supplier, never "paid".
  await expect(page.locator('[data-slot="order-credit"]').first()).toContainText(
    'On the supplier’s credit',
  );
  await noSeriousViolations(page);

  // Above what is left: asked of the supplier, approved, placed with the approval.
  await toCheckout(page, 20, firm);
  await expect(panel).toHaveAttribute('data-state', 'over');
  await panel.getByLabel(/^Note to /).fill('Tiles for the second floor.');
  await panel.getByRole('button', { name: /^Ask .* to approve this order$/ }).click();
  await expect(page).toHaveURL(/[?&]credit=asked/);
  await expect(page.getByText(/^Asked\./)).toBeVisible();
  await expect(panel).toContainText('Withdraw the request');
  const detail = await coreApi(seller).GET('/v1/orgs/{orgId}/credit-accounts/{accountId}', {
    params: { path: { orgId: sellerOrg, accountId } },
  });
  const request = detail.data?.overLimits.find((o) => o.status === 'asked');
  expect(request, JSON.stringify(detail.error ?? detail.data)).toBeTruthy();
  const decided = await coreApi(seller).POST(
    '/v1/orgs/{orgId}/credit-accounts/{accountId}/over-limit/{id}/decide',
    { params: { path: { orgId: sellerOrg, accountId, id: request!.id } }, body: { approve: true } },
  );
  expect(decided.data?.status, JSON.stringify(decided.error)).toBe('approved');
  await page.reload();
  await page.getByRole('radio', { name: /approved this order above the limit/ }).check();
  await page.getByRole('button', { name: 'Place the order and pay' }).click();
  await expect(page).toHaveURL(/notice=supplier_credit_placed/);

  // The business's credit page: the account, its two orders, not due until delivered.
  await page.goto(`/account/purchases/credit?for=${firm.orgId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Supplier credit' })).toBeVisible();
  const account = page.locator('[data-slot="supplier-credit-account"]');
  await expect(account).toContainText('Orders open: 2');
  await expect(account).toContainText('Terms accepted');
  await noSeriousViolations(page);
  await account.getByRole('link', { name: /^Orders and payments/ }).click();
  const entries = page.locator('[data-slot="supplier-credit-entries"]');
  await expect(entries.getByRole('row')).toHaveCount(3);
  await expect(entries).toContainText('Not due yet');
  await expect(entries).toContainText('Set at delivery');
  await noSeriousViolations(page);
});
