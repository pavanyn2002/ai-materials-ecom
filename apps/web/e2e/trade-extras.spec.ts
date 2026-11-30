// R2-19's trade buying extras (docs/design/trade-extras.md §8): a verified trade buyer labels the
// order with its client and project and collects the seller's part at the store (E4: no freight);
// Ops accept for the seller and the seller marks it ready, so the buyer asks a new code shown once;
// the month's statement lists the order's tax invoice under its client (E2); the orders list finds
// it by its client (E1); a scheduled reorder made from the order is priced now and put in the cart
// (E3), with nothing paid. Axe finds no serious violation, and nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its Bengaluru
// location SMK-BLR-1 with a pickup contact, and the smoke category.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cachedSellerToken, coreApi, customerSession, identityApi, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const TILE = 'e2e-trade-extras-tile';
const TITLE = 'Trade extras floor tile 600 x 600';
const TIER = 'e2e_extras';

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

let sellerOrgId = '';

/** The tier at 10% off, and the smoke seller's located offer (so pickup is offered) of a tile. */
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
          title: TITLE,
          brand: 'E2E',
          description: 'Made by the trade extras spec: one seller’s located offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-TRX-TILE', attributes: {} }],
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
  sellerOrgId = (await identityApi(seller).GET('/v1/me')).data?.activeOrgId ?? '';
  expect(sellerOrgId, 'the smoke seller’s organisation').toBeTruthy();
  const api = coreApi(seller);
  const path = { params: { path: { orgId: sellerOrgId } } };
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

/** A designer's firm, applied for through the API and verified by Ops at the tier. */
async function verifiedFirm(token: string, firm: string) {
  const { pan, gstin } = firmIds();
  const people = identityApi(token);
  const created = await people.POST('/v1/orgs', {
    body: { kind: 'trade_buyer', displayName: firm, legalName: firm },
  });
  const orgId = created.data?.id;
  expect(orgId, JSON.stringify(created.error)).toBeTruthy();
  await people.POST('/v1/me/active-org', { body: { orgId: orgId! } });
  const api = coreApi(token);
  const at = { params: { path: { orgId: orgId! } } };
  const saved = await api.PUT('/v1/orgs/{orgId}/network', {
    ...at,
    body: {
      legalName: firm,
      businessType: 'private_limited',
      pan,
      profession: 'interior_designer',
      suppliesMaterials: false,
      trades: [],
      servicePincodes: [],
      gstClassification: 'registered',
      gstin,
      registeredAddress: {
        line1: '7 Lavelle Road',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560001',
      },
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  if (saved.data!.party.status === 'draft') {
    const sent = await api.POST('/v1/orgs/{orgId}/network/submit', at);
    expect(sent.error, JSON.stringify(sent.error)).toBeUndefined();
  }
  const ops = coreApi(await staffToken());
  const approved = await ops.POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'PAN and GSTIN checked.', tradeTier: TIER },
  });
  expect(approved.data?.party.tradeTier, JSON.stringify(approved.error)).toBe(TIER);
  return { orgId: orgId!, gstin };
}

test('a trade buyer collects at the store, sees it on the statement and reorders it @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const run = Date.now();
  const firm = `E2E Extras Studio ${run} Private Limited`;
  const client = `Mehta ${run}`;
  const token = await customerSession(context, `trade-extras-${run}@example.com`, WEB);
  const { orgId } = await verifiedFirm(token, firm);

  // The tile in the cart, priced for the firm.
  await page.goto(`/products/${TILE}?quantity=4`);
  await page.getByRole('button', { name: /^Add 4 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await page.getByLabel(new RegExp(`^${firm}`)).check();
  await page.getByRole('button', { name: 'Price the cart for this' }).click();
  await expect(page).toHaveURL(/cart=buyer_business/);

  // Checkout: the site, then collecting the seller's part at its store, with no freight.
  await page.getByRole('link', { name: 'Check out' }).click();
  await page.getByLabel('Address', { exact: true }).fill('3, 2nd Main, Jayanagar');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560041');
  await page.getByLabel('Who takes the goods').fill('Ravi Kumar');
  await page.getByLabel('Their mobile number').fill('91234 56781');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(
    page.getByRole('heading', { name: 'Collect from the store instead?' }),
  ).toBeVisible();
  // The tick applies itself (the button is for browsers without scripts).
  await page.getByRole('checkbox', { name: /goods, from its store$/ }).check();
  await expect(page).toHaveURL(/pickup=slo_[0-9A-Z]{26}/);
  await expect(page.getByText(/You collect it from the seller’s store/)).toBeVisible();
  await expect(
    page.locator('[data-slot="checkout-money"] > div', { hasText: 'Delivery with GST' }),
  ).toContainText('₹0');
  await page.getByLabel('For which client (optional)').fill(client);
  await page.getByLabel('For which project (optional)').fill('Kitchen');
  await accessible(page);
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  const checkoutId = page.url().split('/account/orders/')[1]!.split('?')[0]!;
  await expect(page.getByText(`For ${client} · Kitchen`).first()).toBeVisible();

  // Ops accept for the seller; the seller marks it ready at the counter (no shipment).
  const ops = coreApi(await staffToken());
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.map((o) => o.status)).toEqual(['paid']);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const orderId = (await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } }))
    .data!.orders[0]!.id;
  const accepted = await ops.POST('/admin/seller-orders/{id}/accept', {
    params: { path: { id: orderId } },
    body: {} as never,
  });
  expect(accepted.data, JSON.stringify(accepted.error)).toBeTruthy();
  expect(accepted.data!.shipmentId).toBeFalsy();
  const ready = await coreApi(await cachedSellerToken()).POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/ready-for-pickup',
    { params: { path: { orgId: sellerOrgId, id: orderId } } },
  );
  expect(ready.data, JSON.stringify(ready.error)).toBeTruthy();

  // The buyer sees it ready, with where to collect, and asks a new code, shown once.
  await page.reload();
  await expect(page.getByText('Ready to collect at the store')).toBeVisible();
  await expect(page.getByText('Collect from', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Get a new pickup code' }).click();
  await expect(page.locator('[data-slot="pickup-code-digits"]')).toHaveText(/^\d{6}$/);
  await accessible(page);

  // The month's statement, its owner's, lists the order's tax invoice under its client.
  await page.goto(`/account/trade/statement?org=${orgId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Trade statement' })).toBeVisible();
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('rowheader', { name: /Tax invoice SP\// }).first()).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const invoiceRow = page.getByRole('row', { name: new RegExp(`${client} · Kitchen`) });
  await expect(invoiceRow.getByRole('link', { name: 'the order' })).toHaveAttribute(
    'href',
    `/account/orders/${checkoutId}`,
  );
  await expect(page.getByRole('rowheader', { name: client, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible();
  await accessible(page);

  // The orders list finds it by its client, exactly as typed.
  await page.goto('/account/orders');
  await page.getByLabel('Client', { exact: true }).fill(client);
  await page.getByRole('button', { name: 'Find orders' }).click();
  await expect(page.getByRole('list', { name: 'Orders' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText(`For ${client} · Kitchen`)).toBeVisible();

  // A reorder from the order, priced now, then put in the cart: nothing is paid.
  await page.goto(`/account/orders/${checkoutId}`);
  await page.getByRole('link', { name: 'Reorder on a schedule' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New reorder' })).toBeVisible();
  await page.getByLabel('Name it').fill(`Site tiles ${run}`);
  await page.getByLabel('Every how many weeks (1 to 12)').fill('2');
  await accessible(page);
  await page.getByRole('button', { name: 'Save the reorder' }).click();
  await expect(page).toHaveURL(/\/account\/reorders\/rod_[0-9A-Z]{26}\?notice=reorder_made/);
  await expect(page.getByText('Every 2 weeks', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('rowheader', { name: new RegExp(TITLE) })).toBeVisible();
  await accessible(page);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=reorder_carted/);
  await expect(page.getByText('Your reorder is in your cart')).toBeVisible();
  await expect(page.getByText(TITLE).first()).toBeVisible();
});
