// The product guide's Seller Hub flows (docs/guide): a numbered step recorder, and the setup the
// Seller Hub specs already prove, gathered from them: Ops' catalogue (promotions.spec.ts,
// pos.spec.ts), a seller ready to sell (promotions.spec.ts's `seller`), and a buyer's paid order
// (seller.spec.ts).
import { randomUUID } from 'node:crypto';
import { guideProductPhoto, guideStep, type GuideStep } from '@brand/site-ui/e2e';
import { expect, test, type Page } from '@playwright/test';
import {
  aggregator,
  coreApi,
  customerToken,
  identityApi,
  paymentsService,
  sessionOf,
  signUp,
  untilEligible,
} from '../stack';

type Extra = Pick<GuideStep, 'fullPage' | 'target'>;

/** A flow's steps, numbered in the order they are captured. */
export function guide(page: Page, flow: string) {
  let step = 0;
  return async (title: string, caption: string, extra: Extra = {}) => {
    step += 1;
    await guideStep(page, test.info(), { app: 'seller', flow, step, title, caption, ...extra });
  };
}

/**
 * A short number for this attempt of a flow, 100 to 999, read as a range, batch or unit number in
 * the names the guide shows. A retry starts a fresh worker, so it gets another one; codes the API
 * needs unique (emails, slugs, SKUs) keep the run's own code out of sight.
 */
export const BATCH = 100 + (Math.floor(Date.now() / 1000) % 900);

/** Place names a range of tiles is sold under. */
const COLLECTIONS = [
  'Hampi',
  'Mysuru',
  'Coorg',
  'Udupi',
  'Badami',
  'Belur',
  'Halebidu',
  'Gokarna',
  'Kabini',
  'Nandi',
  'Sakleshpur',
  'Malnad',
  'Karwar',
  'Bidar',
  'Hassan',
  'Pattadakal',
  'Shravanabelagola',
  'Agumbe',
  'Dandeli',
  'Murudeshwar',
  'Kodachadri',
  'Sringeri',
  'Talakadu',
  'Bylakuppe',
  'Chitradurga',
  'Melukote',
  'Yercaud',
  'Kudremukh',
  'Bhadra',
  'Tunga',
];

/**
 * A range name for this attempt, picked by BATCH: a category a flow makes is named like a
 * seller's range ("Hampi vitrified tiles") and still differs on a retry, which gets another BATCH.
 */
export const COLLECTION = COLLECTIONS[BATCH % COLLECTIONS.length]!;

/** Escapes text for a regular expression. */
export const exact = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Submits a server action and waits for its notice (and no error) in the URL. */
export async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

export interface Product {
  title: string;
  sku: string;
  gtin?: string;
}

/**
 * A catalogue photo of the product, uploaded by staff and resized by the workers before the
 * product goes live, so its card and page show it (as apps/web/e2e/guide/guide-kit.ts does).
 */
async function catalogueImage(api: ReturnType<typeof coreApi>, title: string): Promise<string> {
  const png = guideProductPhoto(title);
  const upload = await api.POST('/v1/media/uploads', {
    body: { purpose: 'catalogue_image', contentType: 'image/png', sizeBytes: png.byteLength },
  });
  expect(upload.data, JSON.stringify(upload.error)).toBeTruthy();
  const mediaId = upload.data!.id;
  const put = await fetch(upload.data!.upload.url, {
    method: 'PUT',
    headers: upload.data!.upload.headers as Record<string, string>,
    body: png,
  });
  expect(put.ok, `catalogue image upload: HTTP ${put.status}`).toBe(true);
  await api.POST('/v1/media/{mediaId}/complete', { params: { path: { mediaId } } });
  await expect
    .poll(
      async () =>
        (await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } })).data?.status,
      { timeout: 60_000, intervals: [500, 1_000, 2_000] },
    )
    .toBe('ready');
  return mediaId;
}

/** Ops' catalogue: a category and its products, published, at 18% GST under HSN 6907. */
export async function catalogue(staff: string, slug: string, name: string, products: Product[]) {
  const api = coreApi(staff);
  const category = await api.POST('/admin/catalogue/categories', {
    body: { slug, name } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const variants: { variantId: string; productId: string }[] = [];
  for (const [i, p] of products.entries()) {
    const made = await api.POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug: `${slug}-${i + 1}`,
        title: p.title,
        brand: 'Hampi Ceramics',
        description: 'Glazed vitrified tile for floors.',
        hsn: '6907',
        attributes: {},
        imageIds: [await catalogueImage(api, p.title)],
        variants: [{ sku: p.sku, ...(p.gtin ? { gtin: p.gtin } : {}), attributes: {} }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const published = await api.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: made.data!.product.id } },
      body: { status: 'active' },
    });
    expect(published.data, JSON.stringify(published.error)).toBeTruthy();
    variants.push({
      variantId: made.data!.product.variants[0]!.id as string,
      productId: made.data!.product.id,
    });
  }
  return { categoryId, variants };
}

/**
 * A verified seller with a shop in Bengaluru, the category approved and an active payout account,
 * eligible to sell: as promotions.spec.ts's `seller`, with no captures.
 */
export async function readySeller(
  page: Page,
  staff: string,
  categoryId: string,
  category: string,
  email: string,
  business: string,
) {
  await signUp(page, email);
  await page.getByLabel('Business name').fill(business);
  await act(page, 'Set up the business', 'org_created');
  await page.getByLabel('Legal name (as on your PAN)').fill(`${business} Private Limited`);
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
  const row = page.getByRole('row', { name: new RegExp(exact(category)) });
  await row.getByText(`Ask for ${category}`).click();
  await act(page, `Ask to sell in ${category}`, 'category_requested');
  await page.goto('/onboarding');
  await act(page, 'Send the application', 'application_submitted');
  const approved = await coreApi(staff).POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId } },
    body: { decision: 'approve', note: 'Guide: GST registration and references checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  const allowed = await coreApi(staff).POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'Guide: the range fits the category.' },
    },
  );
  expect(allowed.data?.status, JSON.stringify(allowed.error)).toBe('approved');
  await page.goto('/onboarding');
  await page.getByLabel('Email for payout notices').fill(email.replace('@', '-payouts@'));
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

/** A buyer in Bengaluru orders two boxes and pays once on the mock aggregator (seller.spec.ts). */
export async function buyerOrders(buyerEmail: string, variantId: string, ref: string) {
  const token = await customerToken(buyerEmail);
  const site = await identityApi(token).POST('/v1/me/addresses', {
    body: {
      label: 'Site',
      line1: '12, 4th Cross, Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Kiran Reddy',
    },
  });
  expect(site.data, JSON.stringify(site.error)).toBeTruthy();
  const buyer = coreApi(token);
  const line = await buyer.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity: 2, city: 'Bengaluru', pincode: '560038' },
  });
  expect(line.data, JSON.stringify(line.error)).toBeTruthy();
  const atSite = await buyer.GET('/v1/cart', { params: { query: { addressId: site.data!.id } } });
  expect(atSite.data, JSON.stringify(atSite.error)).toBeTruthy();
  const placed = await buyer.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      addressId: site.data!.id,
      contact: { name: 'Kiran Reddy', phone: '9123456780' },
      floor: 'Ground floor',
    },
  });
  expect(placed.data?.checkout.orders, JSON.stringify(placed.error)).toHaveLength(1);
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data!.payment['orderRef']),
    providerPaymentRef: `pay_guide_${ref}`,
    amountPaise: placed.data!.checkout.totals.totalPaise,
    method: 'upi',
  });
  return placed.data!.checkout.orders[0]!.id;
}
