// R1-30 (docs/design/seller-hub.md §8): a new seller signs up, gives its business details, adds a
// pickup address with who hands goods to the carrier, and asks for a category; Ops approve the
// application and the category through the API; the seller opens its payout account, downloads
// the category's template, uploads 100 rows matched by SKU, by barcode and by brand and model,
// checks them, applies them, and finds 100 offers with their quality; on one it confirms the count
// and records units received by hand (TD-08c). Then the plan's finish line:
// a buyer orders and pays once on the mock aggregator; the seller accepts in Seller Hub and opens
// the packing slip, enters the carrier driver's pickup code (pickup-otp.md), the mock carrier
// collects and delivers, the hold is released as Payments' job
// would after the return window, and the seller sees the payout's breakdown on the order, the
// month on its payouts page and its GST report, with their CSVs. Then a store pickup (R2-19): the
// buyer collects a second order at the counter, the seller readies it and enters the buyer's
// code, first wrong, then right. Axe finds no serious violations
// on any page, and every page fits at 320, 375, 768 and 1440 px.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  aggregator,
  carrierEvents,
  codeFor,
  coreApi,
  customerToken,
  driverPickupCode,
  ean13,
  eventually,
  fitsEveryWidth,
  identityApi,
  mailMark,
  noSeriousViolations,
  paymentsService,
  sessionOf,
  signUp,
  staffToken,
} from './stack';

const ROWS = 100;
const RUN = Date.now().toString(36).toUpperCase();
/** Unique per run, so earlier runs' products never make a barcode or a brand ambiguous. */
const BRAND = `E2E Ceramics ${RUN}`;
const CATEGORY = `E2E Tiles ${RUN}`;
const sku = (n: number) => `E2E${RUN}-${n}`;
const gtin = (n: number) =>
  ean13(`2${String(Date.now() % 10_000_000).padStart(7, '0')}${String(n).padStart(4, '0')}`);
const title = (n: number) => `E2E Tile ${RUN} ${n}`;

/** Submits a server action and waits for its notice (and no error) in the URL. */
async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** A page is checked for accessibility and width once it shows what it should. */
async function checked(page: Page) {
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
}

/**
 * Ops' catalogue for the run: a category with size and finish, and 100 draft products of one
 * brand. Products 71 to 100 come in matt and glossy, so brand and model alone do not choose one.
 */
async function catalogueFor(staff: string, gtins: Map<number, string>) {
  const api = coreApi(staff);
  const category = await api.POST('/admin/catalogue/categories', {
    body: {
      slug: `e2e-tiles-${RUN.toLowerCase()}`,
      name: CATEGORY,
      attributes: [
        { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
        {
          key: 'finish',
          label: 'Finish',
          type: 'enum',
          options: ['matt', 'glossy'],
          level: 'variant',
          required: true,
          facet: true,
        },
      ],
    } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  const products = Array.from({ length: ROWS }, (_, i) => {
    const n = i + 1;
    const matt = {
      sku: sku(n),
      gtin: gtins.get(n) ?? null,
      attributes: { size: '600 x 600 mm', finish: 'matt' },
    };
    const glossy = { sku: `${sku(n)}-G`, attributes: { size: '600 x 600 mm', finish: 'glossy' } };
    return {
      categoryId,
      slug: `e2e-tile-${RUN.toLowerCase()}-${n}`,
      title: title(n),
      brand: BRAND,
      hsn: '6907',
      attributes: {},
      variants: n > 70 ? [matt, glossy] : [matt],
    };
  });
  const imported = await api.POST('/admin/catalogue/import', {
    body: { dryRun: false, products } as never,
  });
  expect(imported.response.status, JSON.stringify(imported.error)).toBe(200);
  expect(imported.data!.results.filter((r) => r.outcome !== 'created')).toEqual([]);
  return { categoryId, firstProductId: imported.data!.results[0]!.productId! };
}

/**
 * What a buyer's order needs from Ops: tile and freight GST rates, the category's commission
 * (never a silent zero, Pricing) and parcel size, and product 1 published so it can be bought.
 */
async function sellable(staff: string, categoryId: string, productId: string) {
  const api = coreApi(staff);
  const now = new Date().toISOString();
  for (const code of ['6907', '996812']) {
    await api.POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  // A commission rule is added after a preview of it (adaptability.md §10.2, A6).
  const rule = {
    kind: 'commission' as const,
    scope: `category:${categoryId}`,
    rateBps: 800,
    effectiveFrom: now,
  };
  const previewed = await api.POST('/admin/customise/previews', {
    body: { pricingRules: [rule] },
  });
  expect(previewed.data, JSON.stringify(previewed.error)).toBeTruthy();
  const commission = await api.POST('/admin/pricing/rules', { body: rule });
  expect(commission.data, JSON.stringify(commission.error)).toBeTruthy();
  const parcel = await api.PUT('/admin/logistics/parcel-defaults/{categoryId}', {
    params: { path: { categoryId } },
    body: { weightGrams: 20_000, lengthMm: 600, widthMm: 600, heightMm: 100 },
  });
  expect(parcel.data, JSON.stringify(parcel.error)).toBeTruthy();
  const published = await api.POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: productId } },
    body: { status: 'active' },
  });
  expect(published.data, JSON.stringify(published.error)).toBeTruthy();
  const detail = await api.GET('/admin/catalogue/products/{id}', {
    params: { path: { id: productId } },
  });
  return detail.data!.product.variants[0]!.id;
}

const BUYER = `buyer-e2e-${RUN.toLowerCase()}@example.com`;
/** Signed in once: a second code for the same address inside Identity's window is OTP_RATE_LIMITED. */
let buyerToken: Promise<string> | undefined;

/**
 * A buyer in Bengaluru orders two boxes and pays once on the mock aggregator; with `pickup`, they
 * collect them at the seller's counter instead (trade-extras.md E4): no freight.
 */
async function buyerOrders(variantId: string, pickup = false) {
  const token = await (buyerToken ??= customerToken(BUYER));
  const site = await identityApi(token).POST('/v1/me/addresses', {
    body: {
      label: 'E2E site',
      line1: '12, 4th Cross, Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'E2E Buyer',
    },
  });
  expect(site.data, JSON.stringify(site.error)).toBeTruthy();
  const buyer = coreApi(token);
  const line = await buyer.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity: 2, city: 'Bengaluru', pincode: '560038' },
  });
  expect(line.data, JSON.stringify(line.error)).toBeTruthy();
  // Consignments are quoted only for a site, as the checkout page asks.
  const atSite = await buyer.GET('/v1/cart', { params: { query: { addressId: site.data!.id } } });
  expect(atSite.data, JSON.stringify(atSite.error)).toBeTruthy();
  const counter = atSite.data!.consignments.find((c) => c.pickupOffered)?.locationId;
  if (pickup) expect(counter, JSON.stringify(atSite.data!.consignments)).toBeTruthy();
  const placed = await buyer.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      addressId: site.data!.id,
      contact: { name: 'E2E Buyer', phone: '9123456780' },
      floor: 'Ground floor',
      ...(pickup ? { pickupLocationIds: [counter!] } : {}),
    },
  });
  expect(placed.data?.checkout.orders, JSON.stringify(placed.error)).toHaveLength(1);
  if (pickup) expect(placed.data!.checkout.totals.freightPaise).toBe('0');
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data!.payment['orderRef']),
    providerPaymentRef: `pay_e2e_seller_${RUN}${pickup ? '_pickup' : ''}`,
    amountPaise: placed.data!.checkout.totals.totalPaise,
    method: 'upi',
  });
  return placed.data!.checkout.orders[0]!.id;
}

/** The text of a download. */
async function downloaded(page: Page, click: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  return readFileSync((await download.path())!, 'utf8');
}

/** The template's header, filled with 100 rows: by SKU, by barcode, then by brand and model. */
function filledTemplate(header: string, gtins: Map<number, string>): string {
  const columns = header.trim().split(',');
  const rows = Array.from({ length: ROWS }, (_, i) => {
    const n = i + 1;
    const cells: Record<string, string> = {
      seller_sku: `MINE-${n}`,
      location_code: 'BLR-1',
      price: String(1_000 + n),
      stock: '50',
      low_stock_at: '5',
      unit: 'BOX',
      ...(n <= 40 ? { sku: sku(n) } : {}),
      ...(n > 40 && n <= 70 ? { gtin: gtins.get(n)! } : {}),
      ...(n > 70 ? { brand: BRAND, model: title(n), size: '600x600 mm', finish: 'Glossy' } : {}),
    };
    return columns.map((c) => cells[c] ?? '').join(',');
  });
  return [header.trim(), ...rows].join('\n');
}

test('a new seller onboards and lists 100 products from the template @materials', async ({
  page,
}) => {
  const staff = await staffToken();
  const gtins = new Map(Array.from({ length: 30 }, (_, i) => [41 + i, gtin(41 + i)] as const));
  const { categoryId, firstProductId } = await catalogueFor(staff, gtins);

  // Sign up and set up the business.
  await signUp(page, `seller-e2e-${RUN.toLowerCase()}@example.com`);
  await checked(page);
  await page.getByLabel('Business name').fill(`E2E Supplies ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  await expect(page.getByRole('heading', { name: 'Onboarding' })).toBeVisible();
  await checked(page);

  // Business details, checked at the source (the mock verifies this PAN and GSTIN).
  await page.getByLabel('Legal name (as on your PAN)').fill(`E2E Supplies ${RUN} Private Limited`);
  await page.getByLabel('Business type').selectOption('private_limited');
  await page.getByLabel('PAN', { exact: true }).fill('AABCE1234F');
  await page.getByLabel('GSTIN').fill('29AABCE1234F1Z5');
  await page.getByLabel('Building and street').fill('22 Hosur Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560068');
  await act(page, 'Save and check PAN and GST', 'application_saved');
  await expect(
    page.getByText('PAN ending 234F verified, GSTIN 29AABCE1234F1Z5 active.'),
  ).toBeVisible();

  // A pickup address.
  await page.goto('/locations');
  await expect(page.getByText('No pickup address yet')).toBeVisible();
  await checked(page);
  await page.getByRole('textbox', { name: /^Code/ }).fill('BLR-1');
  await page.getByLabel('Name', { exact: true }).fill('Hosur Road warehouse');
  await page.getByLabel('Building and street').fill('22 Hosur Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560068');
  await page.getByLabel('Who hands goods to the carrier').fill('Ravi Kumar');
  await page.getByLabel('Their mobile number').fill('9876543210');
  await act(page, 'Add the address', 'location_added');
  await expect(page.getByText('Pickup: Ravi Kumar, 9876543210')).toBeVisible();
  // The code's cell: the row's Change cell names BLR-1 too.
  await expect(page.getByRole('cell', { name: /^BLR-1\b/ })).toBeVisible();
  await checked(page);

  // Ask for the category.
  await page.goto('/categories');
  const row = page.getByRole('row', { name: new RegExp(CATEGORY) });
  await row.getByText(`Ask for ${CATEGORY}`).click();
  await row.getByLabel('What you stock (optional)').fill('E2E: glazed vitrified floor tiles.');
  await act(page, `Ask to sell in ${CATEGORY}`, 'category_requested');
  await expect(row).toContainText('Asked: with us');
  await checked(page);

  // Send the application.
  await page.goto('/onboarding');
  await act(page, 'Send the application', 'application_submitted');
  await checked(page);

  // FG-06 (seller-invoicing.md §5): the written authority for us to issue its tax invoices in its
  // name, and its turnover band, accepted and declared on the onboarding page.
  await page.goto('/onboarding');
  const authority = page.getByTestId('invoicing-authority');
  await expect(authority).toHaveAttribute('data-status', 'missing');
  await authority.getByLabel(/I have read this authority and accept it/).check();
  await act(page, 'Accept the authority', 'authority_accepted');
  await expect(page.getByTestId('invoicing-authority')).toHaveAttribute('data-status', 'current');
  await page
    .getByLabel('Highest aggregate turnover in any financial year since 2017-18')
    .selectOption('upto_5cr');
  await act(page, 'Save the turnover band', 'band_declared');
  await expect(page.getByText('your invoices need no IRN')).toBeVisible();
  await checked(page);

  // Ops approve the application and the category.
  const me = await identityApi(await sessionOf(page)).GET('/v1/me');
  const orgId = me.data!.activeOrgId!;
  const approved = await coreApi(staff).POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId } },
    body: { decision: 'approve', note: 'E2E: GST registration and references checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  const allowed = await coreApi(staff).POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'E2E: the range fits the category.' },
    },
  );
  expect(allowed.data?.status, JSON.stringify(allowed.error)).toBe('approved');

  // The payout account, once verified.
  await page.goto('/onboarding');
  await expect(page.getByRole('heading', { name: 'Payout account' })).toBeVisible();
  await page
    .getByLabel('Email for payout notices')
    .fill(`payouts-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Account number').fill('000123456789');
  await page.getByLabel('IFSC').fill('HDFC0001234');
  await act(page, 'Open the payout account', 'payout_opened');
  await checked(page);
  // The aggregator activates the account after its KYC; the mock does it when told to.
  const payments = await paymentsService();
  const account = await payments.GET('/v1/sub-merchants/{partyRef}', {
    params: { path: { partyRef: orgId } },
  });
  expect(account.data, JSON.stringify(account.error)).toBeTruthy();
  if (account.data!.status !== 'activated') {
    await aggregator({
      type: 'submerchant.updated',
      providerAccountRef: account.data!.providerAccountRef,
      status: 'activated',
    });
  }

  // Readiness (seller-hub.md §3.1, TD-08b): once the bank activates the account, ready to sell,
  // with the address that ships and the approved category.
  const standing = page.getByRole('region', { name: 'Where you stand' });
  await eventually('ready to sell', async () => {
    await page.goto('/onboarding');
    const ready = standing.getByRole('heading', { name: 'Ready to sell' });
    return (await ready.count()) > 0 ? true : undefined;
  });
  await expect(standing).toContainText('Ships orders');
  await expect(standing).toContainText(CATEGORY);
  await checked(page);

  // The template, downloaded for the category.
  await page.goto(`/listings/upload?category=${categoryId}`);
  await expect(page.getByRole('heading', { name: 'Bulk upload' })).toBeVisible();
  await checked(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: `Download the ${CATEGORY} template` }).click(),
  ]);
  const header = readFileSync((await download.path())!, 'utf8');
  expect(header).toMatch(/^seller_sku,sku,gtin,brand,model,size,finish,location_code,price,/);

  // 100 rows: checked first, then applied.
  await page.getByLabel('Your filled-in template').setInputFiles({
    name: 'tiles.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(filledTemplate(header, gtins)),
  });
  await expect(page.getByText(`tiles.csv: ${ROWS} rows`)).toBeVisible();
  await page.getByRole('button', { name: 'Check the file' }).click();
  const counts = page.getByRole('list', { name: 'Counts' });
  await expect(counts).toContainText(`${ROWS} to list`);
  await expect(counts).toContainText('0 not listed');
  await expect(page.getByRole('heading', { name: 'What would happen' })).toBeVisible();
  await expect(page.getByText('by brand and model').first()).toBeVisible();
  await checked(page);
  await page.getByRole('button', { name: `Apply ${ROWS} rows` }).click();
  await expect(page.getByRole('heading', { name: 'What happened' })).toBeVisible();
  await expect(counts).toContainText(`${ROWS} listed`);
  await checked(page);

  // The offers, their stock and their quality.
  await page.goto('/offers');
  await expect(page.locator('[data-slot="figure"]', { hasText: 'On sale' })).toContainText(
    String(ROWS),
  );
  await expect(page.getByRole('link', { name: title(71) })).toBeVisible();
  await checked(page);
  await page.getByRole('link', { name: title(1), exact: true }).click();
  await expect(page.getByRole('heading', { name: title(1) })).toBeVisible();
  // A draft product: the catalogue team's fix is named, and the score says so.
  await expect(page.getByText('The catalogue team publishes it')).toBeVisible();
  await checked(page);
  // The manual path while the seller's own system is down (offers.md §3.1, TD-08c): the count
  // confirmed in one tap, then units received recorded with their reason; both are movements.
  await act(page, 'Confirm this count', 'stock_confirmed');
  const moves = page.getByRole('table', { name: 'The latest stock movements' });
  await expect(moves).toContainText('Confirmed as counted');
  const change = page.getByRole('form', { name: 'Record a stock change' });
  await change.getByLabel(/^What happened/).selectOption('received');
  await change.getByLabel(/^Units/).fill('5');
  await change.getByLabel(/^Reason/).fill('Delivery from the factory');
  await act(page, 'Record the change', 'stock_received');
  await expect(moves).toContainText('Delivery from the factory');
  await checked(page);

  await page.goto('/quality');
  await expect(page.getByRole('img', { name: /^Quality \d+ of 100/ }).first()).toBeVisible();
  await checked(page);

  await page.goto('/');
  await expect(page.locator('[data-slot="figure"]', { hasText: 'Offers on sale' })).toContainText(
    String(ROWS),
  );
  await checked(page);

  // A buyer orders product 1 and pays; the order waits for the seller.
  const variantId = await sellable(staff, categoryId, firstProductId);
  const orderId = await buyerOrders(variantId);
  const toAccept = page
    .getByRole('table', { name: 'To accept' })
    .getByRole('row')
    .filter({ has: page.locator(`a[href="/seller-orders/${orderId}"]`) });
  await expect(async () => {
    await page.goto('/orders');
    await expect(toAccept).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(toAccept).toContainText(title(1));
  await expect(
    page.getByRole('navigation', { name: 'Seller Hub' }).getByRole('link', {
      name: 'Orders, 1 to accept',
    }),
  ).toBeVisible();
  await checked(page);

  // The seller accepts: our carrier's pickup is booked from BLR-1.
  await toAccept.getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'What to pack' })).toBeVisible();
  await checked(page);
  await act(page, 'Accept the order', 'order_accepted');
  await expect(page.getByRole('heading', { name: 'Shipment' })).toBeVisible();
  await checked(page);

  // The packing slip, a page of its own to print.
  await page.goto(`/seller-orders/${orderId}/packing-slip`);
  await expect(page.getByText(title(1)).first()).toBeVisible();
  await noSeriousViolations(page);

  // The carrier collects against the driver's pickup code, entered on the order (pickup-otp.md).
  const { data: accepted } = await coreApi(staff).GET('/admin/seller-orders/{id}', {
    params: { path: { id: orderId } },
  });
  expect(accepted?.shipment?.id, JSON.stringify(accepted)).toBeTruthy();
  await page.goto(`/seller-orders/${orderId}`);
  await expect(page.getByText('The carrier sends')).toBeVisible();
  await page
    .getByLabel('The driver’s pickup code')
    .fill(await driverPickupCode(staff, accepted!.shipment!.id));
  await act(page, 'Confirm the pickup', 'pickup_confirmed');
  await expect(page.getByText(/Handed over against the driver’s code on /)).toBeVisible();
  await checked(page);

  // It travels and is delivered; the order is invoiced in the seller's name.
  await carrierEvents(staff, accepted!.shipment!.id, [
    'picked_up',
    'in_transit',
    'out_for_delivery',
    'delivered',
  ]);
  const delivered = await eventually('the order delivered with its release scheduled', async () => {
    const { data } = await coreApi(staff).GET('/admin/seller-orders/{id}', {
      params: { path: { id: orderId } },
    });
    return data?.status === 'delivered' && data.release ? data : undefined;
  });
  await page.goto(`/seller-orders/${orderId}`);
  await expect(page.getByRole('heading', { name: 'Your payout' })).toBeVisible();
  await expect(page.getByText(/^Expected on /)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Invoices' })).toContainText('SP/');
  await checked(page);

  // The return window over, the hold is released with the breakdown core-api scheduled, as
  // Payments' auto-release job does 7 days after delivery.
  const holds = await payments.GET('/v1/holds', { params: { query: { purposeRef: orderId } } });
  const { netPaise, ...breakdown } = delivered.release!;
  const released = await payments.POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId: holds.data!.holds[0]!.id } },
    body: breakdown as never,
  });
  expect(released.data, JSON.stringify(released.error)).toBeTruthy();

  // The payout's breakdown on the order, ending in what reaches the bank.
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
  const net = Number(netPaise) / 100;
  await expect(statement.locator('[data-kind="net"] dd')).toHaveText(
    `₹${net.toLocaleString('en-IN', { minimumFractionDigits: net % 1 ? 2 : 0 })}`,
  );
  await checked(page);

  // The month on the payouts page, and as CSV for the accountant.
  await page.goto('/payouts');
  await expect(page.getByRole('heading', { name: 'Payouts', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Releases' })).toBeVisible();
  await checked(page);
  const payoutsFile = await downloaded(page, () =>
    page.getByRole('link', { name: /^Download .* \(CSV\)$/ }).click(),
  );
  expect(payoutsFile).toMatch(/^Released \(IST\),Order,Goods with GST,/);
  expect(payoutsFile).toContain(orderId);

  // The GST month: the tax invoice in the seller's name, its HSN, and the TCS we collected.
  await page.goto('/gst');
  await expect(page.getByRole('heading', { name: 'GST reports', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Tax invoices and credit notes' })).toContainText(
    'SP/',
  );
  await expect(page.getByRole('table', { name: 'HSN summary' })).toContainText('6907');
  await checked(page);
  const section = (heading: string) =>
    page.locator('section', { has: page.getByRole('heading', { name: heading }) });
  const supplies = await downloaded(page, () =>
    section('Tax invoices and credit notes').getByRole('link', { name: 'Download (CSV)' }).click(),
  );
  expect(supplies).toMatch(/^Document,Number,Date \(IST\),/);
  expect(supplies).toMatch(/\r\nTax invoice,SP\//);
  const tcs = await downloaded(page, () =>
    section('TCS collected from you').getByRole('link', { name: 'Download (CSV)' }).click(),
  );
  expect(tcs).toContain('29AABCE1234F1Z5');

  // Store pickup (trade-extras.md E4): the buyer orders again and collects at BLR-1's counter. No
  // shipment and no freight; the seller readies it, a wrong code is refused with the tries left,
  // and the buyer's own code hands the goods over and delivers the order.
  const pickupId = await buyerOrders(variantId, true);
  const pickupRow = page
    .getByRole('table', { name: 'To accept' })
    .getByRole('row')
    .filter({ has: page.locator(`a[href="/seller-orders/${pickupId}"]`) });
  await expect(async () => {
    await page.goto('/orders');
    await expect(pickupRow).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(pickupRow).toContainText('the buyer collects from your store, no freight');
  await pickupRow.getByRole('link').first().click();
  await act(page, 'Accept the order', 'order_accepted_pickup');
  await expect(page.getByRole('heading', { name: 'Store pickup' })).toBeVisible();
  await expect(page.getByText('The carrier sends')).toHaveCount(0);
  await checked(page);
  const mailed = await mailMark(BUYER);
  await act(page, 'Ready for pickup', 'order_ready_for_pickup');
  const buyerCode = await codeFor(BUYER, mailed, /ready to collect/i);
  const wrong = String((Number(buyerCode) + 1) % 1_000_000).padStart(6, '0');
  await page.getByLabel('The buyer’s pickup code').fill(wrong);
  await page.getByRole('button', { name: 'Hand over the goods' }).click();
  await expect(page).toHaveURL(/[?&]error=counter_code_invalid/);
  await expect(
    page.getByText('That is not the buyer’s pickup code.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(/4 tries left/)).toBeVisible();
  await page.getByLabel('The buyer’s pickup code').fill(buyerCode);
  await act(page, 'Hand over the goods', 'counter_picked_up');
  await expect(page.getByText(/Collected by the buyer against their code on /)).toBeVisible();
  await checked(page);
});
