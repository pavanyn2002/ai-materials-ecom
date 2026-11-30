// The guide's selling flow in Seller Hub: a ready seller accepts a buyer's paid order, hands it to
// the carrier against the driver's code, sees it delivered and its payout's breakdown; bills a walk-in
// customer at the shop counter; and makes an API key for its own software. From seller.spec.ts (the
// order to the payout), pos.spec.ts (the counter) and integrations.spec.ts (the key), on a seller
// readied as promotions.spec.ts does.
import { expect, test } from '@playwright/test';
import {
  carrierEvents,
  coreApi,
  driverPickupCode,
  ean13,
  eventually,
  paymentsService,
  staffToken,
} from '../stack';
import { act, BATCH, COLLECTION, buyerOrders, catalogue, guide, readySeller } from './guide-kit';

const RUN = Date.now().toString(36).toUpperCase();
const CATEGORY = `${COLLECTION} wall tiles`;
// The seller's own orders, offers and counter find it: the name needs no run code.
const TITLE = 'Ocean Blue Glossy 300x600';
const GTIN = ean13(`4${String(Date.now() % 10_000_000).padStart(7, '0')}0001`);

/** The financial year's digits in IST, as a bill number carries them: `2627`. */
function yearDigits(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${String(start).slice(2)}${String((start + 1) % 100).padStart(2, '0')}`;
}
const billNumber = (n: number) => `POS/${yearDigits()}/${String(n).padStart(6, '0')}`;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

test('a seller ships an order, is paid out, bills at the counter and connects its software @materials', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const staff = await staffToken();
  const step = guide(page, 'seller-sell');
  const { categoryId, variants } = await catalogue(
    staff,
    `guide-wall-${RUN.toLowerCase()}`,
    CATEGORY,
    [{ title: TITLE, sku: `WT${BATCH}-1`, gtin: GTIN }],
  );
  const variantId = variants[0]!.variantId;

  // What a buyer's order needs from Ops: freight GST, the category's commission and parcel size.
  const api = coreApi(staff);
  const now = new Date().toISOString();
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '996812', rateBps: 1800, effectiveFrom: now },
  });
  const rule = {
    kind: 'commission' as const,
    scope: `category:${categoryId}`,
    rateBps: 800,
    effectiveFrom: now,
  };
  const previewed = await api.POST('/admin/customise/previews', { body: { pricingRules: [rule] } });
  expect(previewed.data, JSON.stringify(previewed.error)).toBeTruthy();
  const commission = await api.POST('/admin/pricing/rules', { body: rule });
  expect(commission.data, JSON.stringify(commission.error)).toBeTruthy();
  const parcel = await api.PUT('/admin/logistics/parcel-defaults/{categoryId}', {
    params: { path: { categoryId } },
    body: { weightGrams: 20_000, lengthMm: 600, widthMm: 600, heightMm: 100 },
  });
  expect(parcel.data, JSON.stringify(parcel.error)).toBeTruthy();

  const { token, orgId, locationId } = await readySeller(
    page,
    staff,
    categoryId,
    CATEGORY,
    `guide-shop-${RUN.toLowerCase()}@example.com`,
    'Venkatesh Ceramics',
  );
  const saved = await coreApi(token).PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId } },
    body: {
      variantId,
      locationId,
      pricePaise: '100000',
      mrpPaise: '130000',
      unit: 'BOX',
      stock: 60,
    } as never,
  });
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);

  // A buyer's paid order waits for the seller.
  const orderId = await buyerOrders(`guide-buyer-${RUN.toLowerCase()}@example.com`, variantId, RUN);
  const toAccept = page
    .getByRole('table', { name: 'To accept' })
    .getByRole('row')
    .filter({ has: page.locator(`a[href="/seller-orders/${orderId}"]`) });
  await expect(async () => {
    await page.goto('/orders');
    await expect(toAccept).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(toAccept).toContainText(TITLE);
  await step(
    'See new orders',
    'Orders lists what buyers have paid for. The ones to accept come first, and the menu counts them.',
  );
  await toAccept.getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'What to pack' })).toBeVisible();
  await step(
    'Open the order',
    'The order shows what to pack and where it goes. Accept it to book the carrier’s pickup from your address.',
  );
  await act(page, 'Accept the order', 'order_accepted');
  await expect(page.getByRole('heading', { name: 'Shipment' })).toBeVisible();

  // The carrier collects against the driver's pickup code.
  const { data: accepted } = await api.GET('/admin/seller-orders/{id}', {
    params: { path: { id: orderId } },
  });
  expect(accepted?.shipment?.id, JSON.stringify(accepted)).toBeTruthy();
  await page.goto(`/seller-orders/${orderId}`);
  await expect(page.getByText('The carrier sends')).toBeVisible();
  await page
    .getByLabel('The driver’s pickup code')
    .fill(await driverPickupCode(staff, accepted!.shipment!.id));
  // The shipment, its pickup code with it, is the column beside the order.
  const shipmentAndPayout = page.getByRole('complementary', { name: 'Shipment and payout' });
  await step(
    'Hand the goods to the carrier',
    'Print the packing slip from the order. When the driver comes, ask for their pickup code and enter it here, so the goods go only to the right carrier.',
    { target: shipmentAndPayout },
  );
  await act(page, 'Confirm the pickup', 'pickup_confirmed');
  await expect(page.getByText(/Handed over against the driver’s code on /)).toBeVisible();

  // Delivered; the payout expected, then released after the return window.
  await carrierEvents(staff, accepted!.shipment!.id, [
    'picked_up',
    'in_transit',
    'out_for_delivery',
    'delivered',
  ]);
  const delivered = await eventually('the order delivered with its release scheduled', async () => {
    const { data } = await api.GET('/admin/seller-orders/{id}', {
      params: { path: { id: orderId } },
    });
    return data?.status === 'delivered' && data.release ? data : undefined;
  });
  await page.goto(`/seller-orders/${orderId}`);
  await expect(page.getByRole('heading', { name: 'Your payout' })).toBeVisible();
  await expect(page.getByText(/^Expected on /)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Invoices' })).toContainText('SP/');
  await step(
    'Follow it to delivery',
    'The order tracks the shipment to the buyer’s door. Once delivered, the tax invoice is issued in your name and the order shows when your payout is expected.',
    { target: shipmentAndPayout },
  );
  const payments = await paymentsService();
  const holds = await payments.GET('/v1/holds', { params: { query: { purposeRef: orderId } } });
  const { netPaise: _net, ...breakdown } = delivered.release!;
  const released = await payments.POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId: holds.data!.holds[0]!.id } },
    body: breakdown as never,
  });
  expect(released.data, JSON.stringify(released.error)).toBeTruthy();
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Paid. These are the figures we released.')).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const statement = page.locator('[data-slot="statement"]');
  for (const line of ['Goods with GST', 'Commission', 'TCS']) {
    await expect(statement).toContainText(line);
  }
  await step(
    'Read your payout',
    'After the return window the payout is released, with every figure shown: the goods with GST, commission, TCS and what reaches your bank. Payouts and GST reports gather each month for your accountant.',
    { target: page.getByRole('region', { name: 'Your payout', exact: true }) },
  );

  // The shop counter: a tablet registered, a bill made from stock by barcode.
  await page.goto('/pos/setup');
  await expect(page.getByRole('heading', { name: 'Counter set-up' })).toBeVisible();
  await page.getByLabel('Numbers per block').fill('10');
  await act(page, 'Save counter settings', 'pos_settings_saved');
  await page.getByLabel('Tablet name').fill('Counter 1');
  await act(page, 'Register tablet', 'pos_device_registered');
  await step(
    'Set up the shop counter',
    'Sell to walk-in customers from the same stock. Register each counter tablet; it draws its own bill numbers, so it can keep billing with no signal.',
    { fullPage: true },
  );
  await page.getByRole('link', { name: 'Open the counter on this tablet' }).click();
  await expect(page.getByRole('status')).toHaveText('Online');
  await eventually('two blocks on the tablet', async () => {
    await page.getByRole('button', { name: 'Sync now' }).click();
    const text = await page.locator('[data-slot="pos-queue"]').textContent();
    return text?.includes('20 numbers left') ? true : undefined;
  });
  await page.getByLabel('Scan or search').fill(GTIN);
  await page.getByLabel('Scan or search').press('Enter');
  await page.getByLabel(`Quantity of ${TITLE}`).fill('2');
  await step(
    'Bill a customer at the counter',
    'Scan a barcode or search, set the quantity and save the bill. Bills made with no signal wait on the tablet and sync once it is back.',
  );
  await page.getByRole('button', { name: 'Save bill' }).click();
  await expect(page.getByRole('article', { name: `Bill ${billNumber(1)}` })).toBeVisible();
  await page.getByRole('button', { name: 'New bill' }).click();
  await expect(page.locator('[data-slot="pos-queue"]')).toContainText('Every bill is synced.', {
    timeout: 60_000,
  });
  await page.goto(`/pos/day-end?date=${istToday()}`);
  await expect(page.getByText(`Bills ${billNumber(1)} to ${billNumber(1)}`)).toBeVisible();
  await step(
    'Close the day',
    'The day-end lists the day’s bills in number order, with no gaps, and what was taken.',
  );

  // An API key for the seller's own software.
  await page.goto('/integrations/api-keys');
  await expect(page.getByRole('heading', { name: 'API keys', level: 1 })).toBeVisible();
  await page.getByLabel('Key name').fill('Shop billing software');
  await page.getByLabel('Set stock on hand').check();
  await page.getByRole('button', { name: 'Make an API key' }).click();
  await expect(page.getByLabel('Your new API key')).toHaveValue(
    /^sak_[0-9A-Z]{26}\.[A-Za-z0-9_-]{43}$/,
  );
  // The key is shown under the form, below the fold: the whole page shows both.
  await step(
    'Connect your own software',
    'Make an API key for your billing or stock software and choose what it may do. The key is shown once; copy it into your software, which can then read your offers and set stock.',
    { fullPage: true },
  );
});
