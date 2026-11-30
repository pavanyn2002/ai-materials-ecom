// R2-40's warranty wallet (docs/design/warranties.md): a product with 12 months' warranty terms
// (set by Ops) is bought by a new customer, paid, accepted by Ops and delivered by the mock carrier;
// the wallet then shows its warranty once, covered from the IST delivery date to the day before the
// same date a year on (W2), with the terms; a second delivery event or a page reload adds nothing.
// Axe finds no serious violation, and nothing is wider than the phone.
// R2-41 (warranties.md §3, W6): from that warranty the customer files a claim with a photo; the
// seller accepts it through its API; the carrier collects the goods and delivers the replacement;
// the claim is resolved and the order's status is untouched.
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
const SLUG = 'e2e-warranty-tile';
const TITLE = 'Warranty tile';
const TERMS = 'Manufacturing defects: cracks, warping and colour fade under normal use.';

/** The IST calendar date at `at`, `YYYY-MM-DD`. */
const istDate = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** W2 for 12 months: the day before the same date a year on (29 February ends on the 28th). */
function yearEnd(startsOn: string): string {
  const [y, m, d] = startsOn.split('-').map(Number) as [number, number, number];
  const lacks = d > new Date(Date.UTC(y + 1, m, 0)).getUTCDate();
  const end = lacks ? new Date(Date.UTC(y + 1, m, 0)) : new Date(Date.UTC(y + 1, m - 1, d - 1));
  return end.toISOString().slice(0, 10);
}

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
  test.setTimeout(180_000);
  const staff = await staffToken();
  const ops = coreApi(staff);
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
          description: 'Made by the warranties spec: a tile with a year’s warranty.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: 'E2E-WTY-1', attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId, JSON.stringify(imported.error ?? result)).toBeTruthy();
  const productId = result!.productId!;
  let detail = (
    await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId } } })
  ).data!;
  if (detail.product.status !== 'active') {
    await ops.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: productId } },
      body: { status: 'active' },
    });
    detail = (
      await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId } } })
    ).data!;
  }
  // Ops' warranty terms on the product (warranties.md §2), as the product page saves them.
  const terms = await ops.PUT('/admin/catalogue/products/{id}/warranty', {
    params: { path: { id: productId } },
    body: { version: detail.product.version, warrantyMonths: 12, warrantyTerms: TERMS },
  });
  expect(terms.data?.product.warrantyMonths, JSON.stringify(terms.error)).toBe(12);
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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A new customer buys two boxes, pays; Ops accept; the mock carrier delivers them. */
async function deliveredTile(page: Page, staff: string) {
  // Two boxes to the cart from the product page, checked out to a new address, paid.
  await page.goto(`/products/${SLUG}?quantity=2`);
  await page.getByRole('button', { name: /^Add 2 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/account/checkout');
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
  await page.getByLabel('Address', { exact: true }).fill('9, 2nd Cross, HSR Layout');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560102');
  await page.getByLabel('Who takes the goods').fill('Ritu Menon');
  await page.getByLabel('Their mobile number').fill('91234 56783');
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  const checkoutId = page.url().split('/account/orders/')[1]!.split('?')[0]!;

  // Ops accept; the mock carrier picks up and delivers (the delivery registers the warranty).
  const ops = coreApi(staff);
  await expect(async () => {
    const { data } = await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } });
    expect(data?.orders.length).toBe(1);
    expect(data?.orders[0]?.status).toBe('paid');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const order = (await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } })).data!
    .orders[0]!;
  const accepted = await ops.POST('/admin/seller-orders/{id}/accept', {
    params: { path: { id: order.id } },
    body: {} as never,
  });
  expect(accepted.data?.shipmentId, JSON.stringify(accepted.error)).toBeTruthy();
  const before = istDate(new Date());
  await carrierEvents(staff, accepted.data!.shipmentId!, ['picked_up', 'delivered']);

  return { checkoutId, order, shipmentId: accepted.data!.shipmentId!, before };
}

test('a delivered tile with warranty terms → the wallet shows it once, ending a year on @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const staff = await staffToken();
  const token = await customerSession(context, `warranty-${Date.now()}@example.com`, WEB);
  const { checkoutId, order, shipmentId, before } = await deliveredTile(page, staff);
  // The carrier's delivery replayed: the order is delivered already, and W1 registers once.
  await carrierEvents(staff, shipmentId, ['delivered']).catch(() => undefined);

  // The wallet: one warranty, from the delivery date for 12 months.
  const wallet = coreApi(token);
  await expect(async () => {
    const { data } = await wallet.GET('/v1/warranties');
    expect(data?.warranties.length).toBe(1);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const after = istDate(new Date());
  const [warranty] = (await wallet.GET('/v1/warranties')).data!.warranties;
  expect(warranty).toMatchObject({
    kind: 'product',
    sourceKind: 'order_line',
    sourceId: order.id,
    title: TITLE,
    months: 12,
    terms: TERMS,
    status: 'active',
    covered: true,
  });
  expect([before, after]).toContain(warranty!.startsOn);
  expect(warranty!.endsOn).toBe(yearEnd(warranty!.startsOn));

  await page.goto('/account/warranties');
  await expect(page.getByRole('heading', { level: 1, name: 'Your warranties' })).toBeVisible();
  const rows = page.getByRole('list', { name: 'Warranties' }).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(TITLE);
  await expect(rows.first()).toContainText('Covered');
  await accessible(page);

  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/account/warranties/${warranty!.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  await expect(page.getByText(TERMS)).toBeVisible();
  await expect(page.getByRole('link', { name: 'The order' })).toHaveAttribute(
    'href',
    `/account/orders/${checkoutId}`,
  );
  await expect(page.getByRole('heading', { name: 'Your documents' })).toBeVisible();
  await accessible(page);

  // Reloaded later: still once.
  await page.goto('/account/warranties');
  await expect(rows).toHaveCount(1);
});

test('a claim on the tile → the seller accepts → collected and replaced → resolved (W6) @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const staff = await staffToken();
  const token = await customerSession(context, `claim-${Date.now()}@example.com`, WEB);
  const { checkoutId, order } = await deliveredTile(page, staff);
  const wallet = coreApi(token);
  await expect(async () => {
    const { data } = await wallet.GET('/v1/warranties');
    expect(data?.warranties.length).toBe(1);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const [warranty] = (await wallet.GET('/v1/warranties')).data!.warranties;

  // The claim from the warranty's page, with a photo: to the seller while covered (W3).
  await page.goto(`/account/warranties/${warranty!.id}`);
  await expect(page.getByRole('heading', { name: 'Ask for service' })).toBeVisible();
  await page.getByLabel('What is wrong?').fill('Two tiles have hairline cracks across the glaze.');
  await page.getByLabel(/Photos of what is wrong/).setInputFiles({
    name: 'cracks.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(page.getByText('cracks.png: uploaded')).toBeVisible();
  await page.getByRole('button', { name: 'Send the claim' }).click();
  await expect(page).toHaveURL(/\/account\/service-requests\/srq_[0-9A-Z]{26}/);
  const requestId = page.url().split('/account/service-requests/')[1]!.split(/[?#]/)[0]!;
  await expect(page.getByRole('heading', { level: 1 })).toContainText(TITLE);
  await accessible(page);
  const claim = (
    await wallet.GET('/v1/service-requests/{id}', { params: { path: { id: requestId } } })
  ).data!;
  expect(claim).toMatchObject({ route: 'seller', status: 'open' });
  expect(claim.respondBy).not.toBeNull();

  // The seller accepts: a warranty return, never a dispute or refund of the order.
  const seller = await cachedSellerToken();
  const orgId = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const accepted = await coreApi(seller).POST('/v1/orgs/{orgId}/warranty-claims/{id}/accept', {
    params: { path: { orgId, id: requestId } },
    body: { quantity: 1 },
  });
  expect(accepted.data, JSON.stringify(accepted.error)).toMatchObject({ status: 'in_progress' });
  const returnId = accepted.data!.returnId!;
  const ops = coreApi(staff);
  const shipment = async (kind: string) => {
    const { data } = await ops.GET('/admin/logistics/shipments', {
      params: { query: { referenceId: returnId } },
    });
    return data?.shipments.find((s) => s.referenceKind === kind);
  };
  const pickup = await shipment('seller_order_return');
  expect(pickup, 'the pickup from the site').toBeTruthy();
  await carrierEvents(staff, pickup!.id, ['picked_up', 'delivered']);
  // Back with the seller: a replacement from the same offer is booked by core-api's consumer.
  await expect(async () => {
    expect(await shipment('seller_order_replacement')).toBeTruthy();
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await carrierEvents(staff, (await shipment('seller_order_replacement'))!.id, [
    'picked_up',
    'delivered',
  ]);
  await expect(async () => {
    const { data } = await wallet.GET('/v1/service-requests/{id}', {
      params: { path: { id: requestId } },
    });
    expect(data?.status).toBe('resolved');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });

  // W6: the order is as it was; the request page says it is resolved.
  const orders = (await ops.GET('/admin/seller-orders', { params: { query: { checkoutId } } }))
    .data!.orders;
  expect(orders.find((o) => o.id === order.id)?.status).toBe('delivered');
  await page.reload();
  await expect(page.getByText(/resolved/i).first()).toBeVisible();
  await accessible(page);
});
