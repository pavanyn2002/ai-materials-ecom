// R2-15's RFQs for bulk quantities (docs/design/rfqs.md): a signed-in buyer asks for a bulk quote
// on the screen, naming a product by its SKU; both smoke sellers bid on it through core-api from
// their own Bengaluru offers; the buyer compares the bids, one seller withdraws (its bid is tagged
// "Withdrawn" and can no longer be chosen), the buyer orders the other's bid and pays on the mock
// page; Ops accept and the mock carrier delivers, and the RFQ shows as ordered with its order.
// Axe finds no serious violation, and nothing is wider than the phone.
//
// An expired bid is not driven here: a bid's validUntil must be in the future when it is placed,
// and the stack's clock cannot be moved, so "Expired" is asserted in the unit tests instead.
//
// Needs the local stack after the smoke run (global setup): both smoke sellers, approved for the
// smoke category (S2), their Bengaluru locations SMK-BLR-1 and SMK-BLR-2 with pickup contacts.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  cachedSecondSellerToken,
  cachedSellerToken,
  carrierEvents,
  coreApi,
  customerSession,
  identityApi,
  staffToken,
} from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const SLUG = 'e2e-rfq-tile';
const SKU = 'E2E-RFQ-1';
const QUANTITY = 40;
/** Each seller's organisation and its offer of the RFQ's tile, once the set-up made them. */
const SELLERS: { token: string; orgId: string; offerId: string; pricePaise: string }[] = [];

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

/** A date `days` ahead, `YYYY-MM-DD` in IST. */
const daysAhead = (days: number) =>
  new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

test.beforeAll(async () => {
  test.setTimeout(240_000);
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
          title: 'Bulk tile',
          brand: 'E2E',
          description: 'Made by the RFQs spec: one tile both smoke sellers offer.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: SKU, attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId && !result.error, JSON.stringify(imported.error ?? result)).toBeTruthy();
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
  const variantId = detail.product.variants[0]!.id;
  SELLERS.length = 0;
  const sellers = [
    { token: await cachedSellerToken(), code: 'SMK-BLR-1', pricePaise: '95000' },
    { token: await cachedSecondSellerToken(), code: 'SMK-BLR-2', pricePaise: '90000' },
  ];
  for (const s of sellers) {
    const orgId = (await identityApi(s.token).GET('/v1/me')).data?.activeOrgId;
    expect(orgId, `${s.code}’s organisation`).toBeTruthy();
    const api = coreApi(s.token);
    const path = { params: { path: { orgId: orgId! } } };
    const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
      (l) => l.code === s.code,
    );
    expect(location, `${s.code}, made by the smoke run`).toBeTruthy();
    const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: { variantId, locationId: location!.id, pricePaise: '100000', unit: 'BOX', stock: 500 },
    });
    expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
    SELLERS.push({
      token: s.token,
      orgId: orgId!,
      offerId: saved.data!.offer.id,
      pricePaise: s.pricePaise,
    });
  }
});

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

test('an RFQ posted → two sellers bid → one withdraws → the other ordered, paid and delivered @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const staff = await staffToken();
  const token = await customerSession(context, `rfqs-${Date.now()}@example.com`, WEB);
  const saved = await identityApi(token).POST('/v1/me/addresses', {
    body: {
      label: 'Site',
      line1: '9, 2nd Cross, HSR Layout',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560102',
      contactName: 'Ritu Menon',
      contactPhone: '9123456783',
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();

  // The buyer asks on the screen, naming the tile by its SKU.
  await page.goto('/account/rfqs');
  await expect(page.getByRole('heading', { level: 1, name: 'Bulk quotes' })).toBeVisible();
  await expect(page.getByText('No bulk quote requests yet')).toBeVisible();
  await page.getByRole('link', { name: 'Ask for a bulk quote' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ask for a bulk quote' })).toBeVisible();
  const wantedBy = daysAhead(10);
  await page.getByLabel('Wanted by').fill(wantedBy);
  const first = page.getByRole('group', { name: 'Item 1' });
  await first.getByLabel('SKU (if you know it)').fill(SKU);
  await first.getByLabel('Quantity').fill(String(QUANTITY));
  await first.getByLabel('Unit (optional)').fill('boxes');
  await page.getByLabel('A note for the sellers (optional)').fill('Unloading by hand at the gate');
  await accessible(page);
  await page.getByRole('button', { name: 'Ask for bids' }).click();
  await expect(page).toHaveURL(/\/account\/rfqs\/rfq_[0-9A-Z]{26}\?notice=rfq_posted/);
  await expect(page.getByRole('status')).toContainText('Request sent.');
  await expect(page.getByText('No bids for this item yet.')).toBeVisible();
  const rfqId = page.url().split('/account/rfqs/')[1]!.split('?')[0]!;

  // Both sellers bid on the line from their own offers.
  const validUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();
  for (const s of SELLERS) {
    const bid = await coreApi(s.token).PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: s.orgId, id: rfqId } },
      body: {
        validUntil,
        note: 'From stock',
        lines: [
          { lineNo: 1, offerId: s.offerId, unitPricePaise: s.pricePaise, deliveryBy: wantedBy },
        ],
      },
    });
    expect(bid.data?.bid?.status, JSON.stringify(bid.error)).toBe('submitted');
  }
  await page.reload();
  const line = page.getByRole('group', { name: /^Item 1: 40 boxes of / });
  await expect(line.getByRole('radio', { name: /bid for item 1$/ })).toHaveCount(2);
  await expect(line.getByText('₹900', { exact: true })).toBeVisible();
  await expect(line.getByText('₹36,000', { exact: true })).toBeVisible();
  await accessible(page);

  // The first seller withdraws: its bid is tagged and can no longer be chosen.
  const withdrawn = await coreApi(SELLERS[0]!.token).POST(
    '/v1/orgs/{orgId}/rfqs/{id}/bid/withdraw',
    { params: { path: { orgId: SELLERS[0]!.orgId, id: rfqId } } },
  );
  expect(withdrawn.data, JSON.stringify(withdrawn.error)).toBeTruthy();
  await page.reload();
  await expect(line.getByText('· Withdrawn')).toBeVisible();
  await expect(line.getByRole('radio', { name: /bid for item 1$/ })).toHaveCount(1);

  // The buyer orders the second seller's bid and pays on the mock page.
  await line.getByRole('radio', { name: /bid for item 1$/ }).check();
  await page.getByLabel('Their name').fill('Ritu Menon');
  await page.getByLabel('Their mobile number').fill('91234 56783');
  await page.getByRole('button', { name: 'Order the chosen bids' }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  const checkoutId = page.url().split('/account/orders/')[1]!.split('?')[0]!;

  // Ops accept and the carrier delivers; the order is at the bid's price (R5).
  const [order] = await acceptAndDeliver(staff, checkoutId);
  expect(order?.seller.orgId).toBe(SELLERS[1]!.orgId);
  expect(order?.lines.map((l) => [l.sku, l.quantity, l.unitPricePaise])).toEqual([
    [SKU, QUANTITY, SELLERS[1]!.pricePaise],
  ]);
  await expect(async () => {
    await page.reload();
    await expect(
      page.locator('[data-slot="shop-order-status"]').filter({ hasText: /^Delivered$/ }),
    ).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });

  // The RFQ shows as ordered, with the way to its order and no choices left.
  await page.goto(`/account/rfqs/${rfqId}`);
  await expect(page.getByText('Ordered', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'See the order' })).toHaveAttribute(
    'href',
    `/account/orders/${checkoutId}`,
  );
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText('· Chosen')).toBeVisible();
  await accessible(page);
  await page.goto('/account/rfqs');
  await expect(page.getByRole('link', { name: /Bengaluru · wanted by/ })).toContainText('Ordered');
});
