// R3-06 (docs/design/seller-promotions.md §8): a seller's owner writes a 10% discount on its own
// offer in Seller Hub, starts it, and a buyer's cart shows it taken off the seller's line before
// GST, as the checkout will charge; another business cannot read or run it. Needs the local stack,
// as seller.spec.ts. Axe finds no serious violations and the page fits every width.
import { expect, test, type Page } from '@playwright/test';
import {
  aggregator,
  coreApi,
  customerToken,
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
const CATEGORY = `E2E Promotions ${RUN}`;
const SKU = `E2EP${RUN}-1`;

async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** Ops' catalogue: a category and one published tile at 18% GST. */
async function catalogue(staff: string) {
  const api = coreApi(staff);
  const category = await api.POST('/admin/catalogue/categories', {
    body: { slug: `e2e-promotions-${RUN.toLowerCase()}`, name: CATEGORY } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const made = await api.POST('/admin/catalogue/products', {
    body: {
      categoryId,
      slug: `e2e-promotions-${RUN.toLowerCase()}-1`,
      title: `E2E Promotions Tile ${RUN}`,
      brand: 'E2E Ceramics',
      description: 'A tile for the promotions test.',
      hsn: '6907',
      attributes: {},
      variants: [{ sku: SKU, attributes: {} }],
    } as never,
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const published = await api.POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: made.data!.product.id } },
    body: { status: 'active' },
  });
  expect(published.data, JSON.stringify(published.error)).toBeTruthy();
  return { categoryId, variantId: made.data!.product.variants[0]!.id as string };
}

/** A verified seller with a shop in Bengaluru, the category approved and a payout account. */
async function seller(page: Page, staff: string, categoryId: string) {
  await signUp(page, `promo-e2e-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Promotions ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  await page
    .getByLabel('Legal name (as on your PAN)')
    .fill(`E2E Promotions ${RUN} Private Limited`);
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
      name: 'Hosur Road warehouse',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
      pickupContact: { name: 'Dispatch desk', phone: '9876543210' },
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
  await page.goto('/onboarding');
  await page
    .getByLabel('Email for payout notices')
    .fill(`promo-payouts-${RUN.toLowerCase()}@example.com`);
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
  // Until core-api sees the activation, the buyer's line is `seller_ineligible` and gets no price.
  await untilEligible(token, orgId);
  return { token, orgId, locationId: location.data!.id };
}

test('a seller runs its own 10% discount and the buyer’s cart takes it off the seller’s line @materials', async ({
  page,
}) => {
  const staff = await staffToken();
  const { categoryId, variantId } = await catalogue(staff);
  const { token, orgId, locationId } = await seller(page, staff, categoryId);
  const saved = await coreApi(token).PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId } },
    body: { variantId, locationId, pricePaise: '100000', unit: 'BOX', stock: 25 } as never,
  });
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  const offerId = saved.data!.offer.id;

  // The owner writes the promotion in Seller Hub and starts it.
  await page.goto('/promotions');
  await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
  await expect(page.getByText('No promotion yet')).toBeVisible();
  await page.getByLabel('Name buyers see').fill('Tile week');
  await page.getByLabel('Percentage off').fill('10');
  await page.getByLabel(new RegExp(`E2E Promotions Tile ${RUN}`)).check();
  const last = new Date(Date.now() + 30 * 86_400_000);
  await page
    .getByLabel('Last day')
    .fill(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(last));
  await page.getByLabel('Budget, ₹').fill('5000');
  await act(page, 'Save the promotion', 'promotion_created');
  const row = page.getByRole('row', { name: /Tile week/ });
  await expect(row).toContainText('Draft');
  await expect(row).toContainText('10% off');

  // FS-07: the draft opens on its own page and changes there.
  await page.getByRole('link', { name: 'Tile week' }).click();
  await expect(page.getByRole('heading', { name: 'Tile week', level: 1 })).toBeVisible();
  await page.getByLabel('Budget, ₹').fill('6000');
  await act(page, 'Save the draft', 'promotion_saved');
  await expect(page.getByText('₹0 of ₹6,000')).toBeVisible();
  await noSeriousViolations(page);
  await page.goto('/promotions');
  await act(page, 'Start Tile week', 'promotion_activate');
  await expect(page.getByRole('row', { name: /Tile week/ })).toContainText('Running');
  await noSeriousViolations(page);
  await fitsEveryWidth(page);

  // A buyer's cart: four boxes at ₹1,000, 10% off before GST, GST on ₹3,600.
  const buyer = coreApi(await customerToken(`promo-buyer-${RUN.toLowerCase()}@example.com`));
  const line = await buyer.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity: 4, offerId },
  });
  expect(line.data, JSON.stringify(line.error)).toBeTruthy();
  const cart = await buyer.GET('/v1/cart', { params: { query: {} } });
  expect(cart.data?.sellerPromotions).toEqual([
    expect.objectContaining({ name: 'Tile week', amountPaise: '40000', sellerOrgId: orgId }),
  ]);
  expect(cart.data?.lines[0]).toMatchObject({
    sellerDiscountPaise: '40000',
    taxablePaise: '360000',
    gstPaise: '64800',
  });

  // Running, it may only take a larger budget (or a later end, or a new name).
  await page.goto('/promotions');
  await page.getByRole('link', { name: 'Tile week' }).click();
  await expect(page.getByLabel('Percentage off')).toHaveCount(0);
  await page.getByLabel('Budget, ₹').fill('7000');
  await act(page, 'Save the changes', 'promotion_saved');
  await expect(page.getByText(/of ₹7,000/)).toBeVisible();

  // FS-07: the seller's offers as a file, copied in and checked; nothing is saved.
  await page.goto('/offers/sync');
  await page.getByRole('button', { name: 'Copy your offers in' }).click();
  await page.getByRole('button', { name: 'Send the file' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Checked 1 row:' })).toBeVisible();
  await expect(page.getByRole('table', { name: /What the file would do/ })).toBeVisible();
  await noSeriousViolations(page);

  // Another business cannot read or run it.
  const otherToken = await customerToken(`promo-other-${RUN.toLowerCase()}@example.com`);
  const other = await identityApi(otherToken).POST('/v1/orgs', {
    body: { kind: 'seller', displayName: `E2E Promotions Two ${RUN}` },
  });
  expect(other.error, JSON.stringify(other.error)).toBeUndefined();
  await identityApi(otherToken).POST('/v1/me/active-org', { body: { orgId: other.data!.id } });
  const peek = await coreApi(otherToken).GET('/v1/orgs/{orgId}/promotions', {
    params: { path: { orgId } },
  });
  expect(peek.response.status).toBe(403);

  // Ended from Seller Hub, the cart no longer gets it.
  await page.goto('/promotions');
  await act(page, 'End Tile week', 'promotion_end');
  const after = await buyer.GET('/v1/cart', { params: { query: {} } });
  expect(after.data?.sellerPromotions).toEqual([]);
  expect(after.data?.lines[0]?.taxablePaise).toBe('400000');
});
