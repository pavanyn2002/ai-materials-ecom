// R3-10's verify (docs/design/supply-chain.md §8): a brand (the second seller) claims its brand in
// Seller Hub, Ops verify it through the API, it restricts a tile and authorises the smoke seller as
// its distributor and a new trade firm as a gold dealer; the distributor saves its gold B2B price
// list in Seller Hub; the product page shows "Authorised distributor"; the firm orders the tile
// from its upstream catalogue at its tier, pays, the seller (Ops for it) accepts, the carrier
// delivers, and the tax invoice carries both GSTINs. A customer the brand never authorised finds
// the tile refused in its cart. Axe finds no serious violation; nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its SMK-BLR-1
// location, the second seller, the smoke category; Seller Hub on its port.
import AxeBuilder from '@axe-core/playwright';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  cachedSecondSellerToken,
  cachedSellerToken,
  carrierEvents,
  coreApi,
  customerSession,
  customerToken,
  identityApi,
  staffToken,
} from './stack';

const SLUG = 'e2e-supply-tile';
const TITLE = 'Supply chain floor tile 600 x 600';
const BRAND = 'E2E Supply';
const SELLER_HUB = process.env.SELLER_URL ?? 'http://localhost:3002';
const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const env = JSON.parse(
  readFileSync(new URL('../../../.local/env.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const paymentsApi = (token: string) =>
  createPaymentsClient({
    baseUrl: env['core-api']?.PAYMENTS_URL ?? 'http://localhost:4003',
    getToken: () => token,
  });

let productId = '';
let variantId = '';
let offerId = '';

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

const orgOf = async (token: string) => (await identityApi(token).GET('/v1/me')).data!.activeOrgId!;

async function gstinOf(token: string) {
  const orgId = await orgOf(token);
  const view = await coreApi(token).GET('/v1/orgs/{orgId}/network', {
    params: { path: { orgId } },
  });
  return { orgId, gstin: view.data!.party.gstin! };
}

/** Seller Hub in this browser as the seller whose session it is. */
async function sellerHub(context: BrowserContext, token: string) {
  await context.addCookies([
    { name: 'seller_session', value: token, url: SELLER_HUB, httpOnly: true, sameSite: 'Lax' },
  ]);
}

/** A trade firm verified by Ops: the dealer, new each run. */
async function tradeFirm(token: string, run: number) {
  const { pan, gstin } = firmIds();
  const legalName = `E2E Tile Dealers ${run} Private Limited`;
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
        line1: '22 Sampige Road',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560003',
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
  return { orgId, gstin, legalName };
}

/** The tile of brand "E2E Supply", and the smoke seller's located offer of it. */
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
          brand: BRAND,
          description: 'Made by the supply-chain spec: a brand’s restricted line.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-SUP-TILE', attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId, JSON.stringify(imported.error ?? result)).toBeTruthy();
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
  variantId = detail.product.variants[0]!.id;
  const seller = await cachedSellerToken();
  const orgId = await orgOf(seller);
  const api = coreApi(seller);
  const path = { params: { path: { orgId } } };
  const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
    ...path,
    body: { variantId, locationId: location!.id, pricePaise: '100000', unit: 'BOX', stock: 500 },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  offerId = saved.data!.offer.id;
});

test('a brand authorises a distributor and a dealer; the dealer orders upstream at its tier @materials', async ({
  page,
}) => {
  const run = Date.now();
  const staff = await staffToken();
  const ops = coreApi(staff);
  // The dealer first: its session's memberships then settle while the brand works.
  const email = `dealer-${run}@example.com`;
  const dealerToken = await customerSession(page.context(), email, WEB);
  const firm = await tradeFirm(dealerToken, run);
  const brandToken = await cachedSecondSellerToken();
  const distributorToken = await cachedSellerToken();
  const distributor = await gstinOf(distributorToken);
  const brandOrg = await orgOf(brandToken);
  const brandApi = coreApi(brandToken);
  const ownBrand = async () =>
    (
      await brandApi.GET('/v1/orgs/{orgId}/brands', { params: { path: { orgId: brandOrg } } })
    ).data!.brands.find(
      (b) => b.name === BRAND && (b.status === 'pending' || b.status === 'verified'),
    );

  // The brand claims its brand in Seller Hub (once: later runs find it verified).
  await sellerHub(page.context(), brandToken);
  await page.goto(`${SELLER_HUB}/brands`);
  await expect(page.getByRole('heading', { level: 1, name: 'Your brands' })).toBeVisible();
  if (!(await ownBrand())) {
    await page.getByLabel('Brand, as your products name it').fill(BRAND);
    await page.getByLabel('Trade mark registration number').fill('4455667');
    await page.getByRole('button', { name: 'Claim the brand' }).click();
    await expect(page.getByText('Brand claimed.')).toBeVisible();
  }
  const claimed = (await ownBrand())!;
  if (claimed.status === 'pending') {
    const verified = await ops.POST('/admin/network/brands/{brandId}/decision', {
      params: { path: { brandId: claimed.id } },
      body: { decision: 'approve', note: 'Trade mark checked at the registry.' },
    });
    expect(verified.data?.status, JSON.stringify(verified.error)).toBe('verified');
  }
  await page.goto(`${SELLER_HUB}/brands`);
  const section = page.locator(`section[id="${claimed.id}"]`);
  await expect(section.getByText('Verified', { exact: true })).toBeVisible();
  await accessible(page);

  // The tile is a restricted line; the smoke seller distributes in Karnataka.
  await section.getByLabel('Product pages, one per line').fill(`${WEB}/products/${SLUG}`);
  await section.getByRole('button', { name: 'Save restricted lines' }).click();
  await expect(page.getByText('Restricted lines saved.')).toBeVisible();
  const held = await brandApi.GET('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
    params: { path: { orgId: brandOrg, brandId: claimed.id } },
  });
  const distributes = held.data!.authorisations.some(
    (a) =>
      a.partner.orgId === distributor.orgId && a.role === 'distributor' && a.status === 'active',
  );
  const authorise = async (gstin: string, role: string, tier?: string) => {
    await section.getByLabel('Their GSTIN').fill(gstin);
    await section.getByRole('combobox', { name: 'As', exact: true }).selectOption(role);
    await section.getByLabel('States (letters or GST codes)').fill('KA');
    await section.getByLabel('Dealer tier (dealers only)').fill(tier ?? '');
    await section.getByRole('button', { name: 'Authorise', exact: true }).click();
    await expect(page.getByText('Authorised. The business can trade')).toBeVisible();
  };
  if (!distributes) await authorise(distributor.gstin, 'distributor');
  await authorise(firm.gstin, 'dealer', 'gold');
  await expect(section.getByText(firm.legalName, { exact: true })).toBeVisible();
  await accessible(page);

  // The distributor sees its new dealer and saves its gold list: 10% off, the tile 20%.
  await sellerHub(page.context(), distributorToken);
  await page.goto(`${SELLER_HUB}/distribution`);
  const own = page.locator(`section[id="${claimed.id}"]`);
  await expect(own.getByText(firm.legalName, { exact: true }).first()).toBeVisible();
  await own.getByLabel('Off the whole brand (%), Gold tier').fill('10');
  await own.getByLabel('Products of their own, Gold tier: page, percentage').fill(`${SLUG}, 20`);
  await own.getByRole('button', { name: 'Save the gold tier list' }).click();
  await expect(page.getByText('Price list saved.')).toBeVisible();
  await accessible(page);

  // The product page names the authorised distributor.
  await page.goto(`/products/${SLUG}`);
  await expect(page.getByText(`Authorised distributor of ${BRAND}`).first()).toBeVisible();

  // The dealer's upstream catalogue: the tile at its tier; ordered into the cart for the firm.
  await page.goto('/account/supply');
  await expect(page.getByRole('heading', { level: 2, name: BRAND })).toBeVisible();
  await expect(page.getByText('₹800 a box before GST, 20% off ₹1,000').first()).toBeVisible();
  await accessible(page);
  // core-api's principal may hold the firm's membership back for up to a minute (60 s cache).
  await expect(async () => {
    await page.goto('/account/supply');
    await page.getByLabel(`Quantity of ${TITLE}`).first().fill('4');
    await page
      .getByRole('button', { name: `Order ${TITLE}` })
      .first()
      .click();
    await expect(page).toHaveURL(/cart=upstream_added/, { timeout: 10_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000, 10_000] });
  // TD-28 (price-levels.md L4): a distributor's B2B list is named as the dealer's own price.
  await expect(page.locator('[data-slot="cart-line-trade"]')).toHaveText(
    'Your dealer price, 20% off',
  );
  await accessible(page);

  // The checkout is bought for the firm and pays once.
  await page.getByRole('link', { name: 'Check out' }).click();
  await page.getByLabel('Address', { exact: true }).fill('22 Sampige Road, Malleshwaram');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560003');
  await page.getByLabel('Who takes the goods').fill('Store manager');
  await page.getByLabel('Their mobile number').fill('91234 56782');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByText(`Buying for ${firm.legalName}, GSTIN ${firm.gstin}`)).toBeVisible();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  const checkoutId = page.url().split('/account/orders/')[1]!.split('?')[0]!;

  // The distributor accepts (Ops for it); the carrier delivers; the invoice has both GSTINs.
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.map((o) => o.status)).toEqual(['paid']);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const order = (await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } })).data!
    .orders[0]!;
  // 4 boxes at ₹1,000 less the tile's 20%: ₹3,200 before GST.
  expect(order.lines[0]).toMatchObject({ taxablePaise: '320000' });
  const accepted = await ops.POST('/admin/seller-orders/{id}/accept', {
    params: { path: { id: order.id } },
    body: {} as never,
  });
  expect(accepted.data?.shipmentId, JSON.stringify(accepted.error)).toBeTruthy();
  await carrierEvents(staff, accepted.data!.shipmentId!, ['picked_up', 'delivered']);
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders/{id}', {
      params: { path: { id: order.id } },
    });
    expect(data?.status).toBe('delivered');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const held2 = (await ops.GET('/admin/seller-orders/{id}', { params: { path: { id: order.id } } }))
    .data!;
  const invoices = await paymentsApi(staff).GET('/v1/invoices', {
    params: { query: { holdId: held2.holdId } },
  });
  const supply = invoices.data?.invoices.find((i) => i.kind === 'supply');
  expect(supply, JSON.stringify(invoices.error)).toMatchObject({
    issuerGstin: distributor.gstin,
    recipientName: firm.legalName,
    recipientGstin: firm.gstin,
  });

  // A customer the brand never authorised: the tile is refused on the server.
  const outsider = coreApi(await customerToken(`outsider-${run}@example.com`));
  const added = await outsider.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity: 4, offerId },
  });
  expect(added.response.status, JSON.stringify(added.error)).toBe(200);
  const cart = (await outsider.GET('/v1/cart', {})).data!;
  expect(cart.lines.find((l) => l.variantId === variantId)?.problems).toEqual(['brand_restricted']);
  expect(productId).toBeTruthy();
});
