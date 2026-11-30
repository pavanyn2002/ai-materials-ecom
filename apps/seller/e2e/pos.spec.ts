// R2-50 (docs/design/seller-pos.md §8), the plan's verify: a seller sets up the counter and
// registers a tablet, the tablet draws two blocks of numbers, loses its signal, bills 20 times
// from the shop's stock by barcode, gets its signal back and syncs; the day-end shows 20 bills
// numbered 1 to 20 with no duplicate and no gap, the stock fell once per bill, and a variant the
// counter sold out leaves the marketplace's buy box. Needs the local stack, as seller.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import {
  aggregator,
  coreApi,
  ean13,
  eventually,
  fitsEveryWidth,
  identityApi,
  noSeriousViolations,
  paymentsService,
  sessionOf,
  signUp,
  staffToken,
  untilEligible,
} from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const CATEGORY = `E2E Counter ${RUN}`;
const BILLS = 20;
const gtinOf = (n: number) =>
  ean13(`3${String(Date.now() % 10_000_000).padStart(7, '0')}${String(n).padStart(4, '0')}`);

/** The financial year's digits in IST, as a bill number carries them: `2627`. */
function yearDigits(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${String(start).slice(2)}${String((start + 1) % 100).padStart(2, '0')}`;
}
const number = (n: number) => `POS/${yearDigits()}/${String(n).padStart(6, '0')}`;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** Ops' catalogue: a category and two published tiles with barcodes, at 18% GST. */
async function catalogue(staff: string) {
  const api = coreApi(staff);
  const category = await api.POST('/admin/catalogue/categories', {
    body: { slug: `e2e-counter-${RUN.toLowerCase()}`, name: CATEGORY } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const variants: { variantId: string; gtin: string; title: string }[] = [];
  for (const n of [1, 2]) {
    const gtin = gtinOf(n);
    const title = `E2E Counter Tile ${RUN} ${n}`;
    const made = await api.POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug: `e2e-counter-${RUN.toLowerCase()}-${n}`,
        title,
        brand: 'E2E Ceramics',
        description: 'A tile for the counter test.',
        hsn: '6907',
        attributes: {},
        variants: [{ sku: `E2EC${RUN}-${n}`, gtin, attributes: {} }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const published = await api.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: made.data!.product.id } },
      body: { status: 'active' },
    });
    expect(published.data, JSON.stringify(published.error)).toBeTruthy();
    variants.push({ variantId: made.data!.product.variants[0]!.id, gtin, title });
  }
  return { categoryId, variants };
}

/** A verified seller with a payout account, a shop in Bengaluru and the category approved. */
async function seller(page: Page, staff: string, categoryId: string) {
  await signUp(page, `pos-e2e-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Counter ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  await page.getByLabel('Legal name (as on your PAN)').fill(`E2E Counter ${RUN} Private Limited`);
  await page.getByLabel('Business type').selectOption('private_limited');
  await page.getByLabel('PAN', { exact: true }).fill('AABCE1234F');
  await page.getByLabel('GSTIN').fill('29AABCE1234F1Z5');
  await page.getByLabel('Building and street').fill('22 Hosur Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560068');
  await act(page, 'Save and check PAN and GST', 'application_saved');
  const token = await sessionOf(page);
  const orgId = (await identityApi(token).GET('/v1/me')).data!.activeOrgId!;
  const location = await coreApi(token).POST('/v1/orgs/{orgId}/locations', {
    params: { path: { orgId } },
    body: {
      code: 'SHOP-1',
      name: 'Hosur Road counter',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(location.response.status, JSON.stringify(location.error)).toBe(201);
  await page.goto('/categories');
  const row = page.getByRole('row', { name: new RegExp(CATEGORY) });
  await row.getByText(`Ask for ${CATEGORY}`).click();
  await act(page, `Ask to sell in ${CATEGORY}`, 'category_requested');
  await page.goto('/onboarding');
  await act(page, 'Send the application', 'application_submitted');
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
  // The payout account makes the seller eligible for the buy box (offers.md O4).
  await page.goto('/onboarding');
  await page
    .getByLabel('Email for payout notices')
    .fill(`pos-payouts-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Account number').fill('000123456789');
  await page.getByLabel('IFSC').fill('HDFC0001234');
  await act(page, 'Open the payout account', 'payout_opened');
  const payments = await paymentsService();
  const account = await payments.GET('/v1/sub-merchants/{partyRef}', {
    params: { path: { partyRef: orgId } },
  });
  if (account.data && account.data.status !== 'activated') {
    await aggregator({
      type: 'submerchant.updated',
      providerAccountRef: account.data.providerAccountRef,
      status: 'activated',
    });
  }
  // Until core-api sees the activation, an offer saved meanwhile stays out of the buy box.
  await untilEligible(token, orgId);
  return { token, orgId, locationId: location.data!.id };
}

test('20 bills made with no signal sync once, numbered 1 to 20, and stock falls once per bill @materials', async ({
  page,
  context,
}) => {
  const staff = await staffToken();
  const { categoryId, variants } = await catalogue(staff);
  const [many, few] = variants as [(typeof variants)[number], (typeof variants)[number]];
  const { token, orgId, locationId } = await seller(page, staff, categoryId);
  const api = coreApi(token);
  for (const [v, stock] of [
    [many, 60],
    [few, 2],
  ] as const) {
    const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
      params: { path: { orgId } },
      body: {
        variantId: v.variantId,
        locationId,
        pricePaise: '100000',
        mrpPaise: '130000',
        unit: 'BOX',
        stock,
      } as never,
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  }

  // The counter's set-up: 10 numbers a block, then a tablet for the shop.
  await page.goto('/pos/setup');
  await expect(page.getByRole('heading', { name: 'Counter set-up' })).toBeVisible();
  await page.getByLabel('Numbers per block').fill('10');
  await act(page, 'Save counter settings', 'pos_settings_saved');
  await page.getByLabel('Tablet name').fill('Counter 1');
  await act(page, 'Register tablet', 'pos_device_registered');
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
  await page.getByRole('link', { name: 'Open the counter on this tablet' }).click();

  // The tablet syncs and draws two blocks of ten.
  await expect(page.getByRole('status')).toHaveText('Online');
  await eventually('two blocks on the tablet', async () => {
    await page.getByRole('button', { name: 'Sync now' }).click();
    const text = await page.locator('[data-slot="pos-queue"]').textContent();
    return text?.includes('20 numbers left') ? true : undefined;
  });
  await noSeriousViolations(page);

  // No signal: 20 bills by barcode, each saved on the tablet with the next number.
  await context.setOffline(true);
  await expect(page.getByRole('status')).toHaveText(/Offline/);
  for (let i = 1; i <= BILLS; i += 1) {
    await page.getByLabel('Scan or search').fill(many.gtin);
    await page.getByLabel('Scan or search').press('Enter');
    await expect(page.getByLabel(`Quantity of ${many.title}`)).toHaveValue('1');
    await page.getByRole('button', { name: 'Save bill' }).click();
    await expect(page.getByRole('article', { name: `Bill ${number(i)}` })).toBeVisible();
    await page.getByRole('button', { name: 'New bill' }).click();
  }
  await expect(page.locator('[data-slot="pos-queue"]')).toContainText(
    `${BILLS} bills waiting to sync`,
  );
  await expect(page.locator('[data-slot="pos-queue"]')).toContainText('0 numbers left');

  // The signal comes back: everything syncs once.
  await context.setOffline(false);
  await expect(page.locator('[data-slot="pos-queue"]')).toContainText('Every bill is synced.', {
    timeout: 60_000,
  });
  const bills = await api.GET('/v1/orgs/{orgId}/pos/bills', {
    params: { path: { orgId }, query: { date: istToday() } },
  });
  const numbers = bills.data!.bills.map((b) => b.number).sort();
  expect(numbers).toEqual(Array.from({ length: BILLS }, (_, i) => number(i + 1)));
  const offers = await api.GET('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId }, query: { locationId } },
  });
  expect(offers.data!.offers.find((o) => o.variantId === many.variantId)?.stock).toMatchObject({
    onHand: 60 - BILLS,
  });

  // Selling the last two of the other tile online takes it off the marketplace.
  const buyBox = () =>
    api.GET('/v1/commerce/variants/{variantId}/buy-box', {
      params: { path: { variantId: few.variantId }, query: { city: 'Bengaluru', quantity: 1 } },
    });
  expect((await buyBox()).data?.winner?.sellerOrgId).toBe(orgId);
  await eventually('numbers again', async () => {
    await page.getByRole('button', { name: 'Sync now' }).click();
    const text = await page.locator('[data-slot="pos-queue"]').textContent();
    return text && !text.includes(' 0 numbers left') ? true : undefined;
  });
  await page.getByLabel('Scan or search').fill(few.gtin);
  await page.getByLabel('Scan or search').press('Enter');
  await page.getByLabel(`Quantity of ${few.title}`).fill('2');
  await page.getByRole('button', { name: 'Save bill' }).click();
  await page.getByRole('button', { name: 'New bill' }).click();
  await expect(page.locator('[data-slot="pos-queue"]')).toContainText('Every bill is synced.', {
    timeout: 60_000,
  });
  expect((await buyBox()).data?.winner).toBeNull();

  // The day-end: 21 bills, nothing unsynced.
  await page.goto(`/pos/day-end?date=${istToday()}`);
  await expect(page.getByText(`Bills ${number(1)} to ${number(BILLS + 1)}`)).toBeVisible();
  await expect(page.getByText(/Not synced yet/)).toHaveCount(0);
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
});
