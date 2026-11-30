// R2-52 (docs/design/listing-extraction.md §8): a seller adds a photo of a product the catalogue
// lacks, asks for its details, and reviews the suggestion: labelled as drafted by AI, the
// seller's word for the finish turned into the catalogue's, a value outside the schema left out.
// Nothing is saved until the seller edits and proposes it. Then the listing checks: a second
// seller lists the same tile, and the first one's price at 3.5× it shows in Ops' flags as far
// above similar offers (the run sets the minimum sample to one seller, and restores it). Axe
// finds no serious violations on the pages.
import { expect, test, type Page } from '@playwright/test';
import {
  coreApi,
  customerToken,
  identityApi,
  noSeriousViolations,
  PNG,
  sessionOf,
  signUp,
  staffToken,
} from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const CATEGORY = `E2E Listing Tiles ${RUN}`;
const BRAND = `E2E Brochure Ceramics ${RUN}`;
const MIN_SELLERS = 'listings.price_check.min_sellers';

/** Submits a server action and waits for its notice (and no error) in the URL. */
async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** Ops' category for the run, compared on finish and size, and one published tile in it. */
async function catalogue(staff: string) {
  const api = coreApi(staff);
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const category = await api.POST('/admin/catalogue/categories', {
    body: {
      slug: `e2e-listing-tiles-${RUN.toLowerCase()}`,
      name: CATEGORY,
      attributes: [
        {
          key: 'finish',
          label: 'Finish',
          type: 'enum',
          options: ['matt', 'glossy'],
          level: 'variant',
          required: true,
          facet: true,
        },
        { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
      ],
    } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  const product = await api.POST('/admin/catalogue/products', {
    body: {
      categoryId,
      slug: `e2e-listing-tile-${RUN.toLowerCase()}`,
      title: `E2E Listing Tile ${RUN}`,
      brand: 'E2E',
      description: 'A tile the listing checks compare prices of.',
      hsn: '6907',
      attributes: {},
      variants: [{ sku: `E2E-LST-${RUN}`, attributes: { finish: 'glossy', size: '600x600' } }],
    } as never,
  });
  expect(product.response.status, JSON.stringify(product.error)).toBe(201);
  const published = await api.POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: product.data!.product.id } },
    body: { status: 'active' },
  });
  expect(published.response.status, JSON.stringify(published.error)).toBe(200);
  return { categoryId, variantId: product.data!.product.variants[0]!.id };
}

/**
 * A seller's business details through core-api as the seller (the mock verifies this PAN and
 * GSTIN, as seller.spec.ts's do), and its request for the category, which Ops approve.
 */
async function sellsIn(staff: string, token: string, orgId: string, categoryId: string) {
  const api = coreApi(token);
  const saved = await api.PUT('/v1/orgs/{orgId}/network', {
    params: { path: { orgId } },
    body: {
      legalName: `E2E Listing Supplies ${RUN} Private Limited`,
      businessType: 'private_limited',
      pan: 'AABCE1234F',
      gstClassification: 'registered',
      gstin: '29AABCE1234F1Z5',
      suppliesMaterials: true,
      trades: [],
      servicePincodes: [],
      registeredAddress: {
        line1: '22 Hosur Road',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560068',
      },
    } as never,
  });
  expect(saved.error, JSON.stringify(saved.error)).toBeUndefined();
  const asked = await api.POST('/v1/orgs/{orgId}/network/categories', {
    params: { path: { orgId } },
    body: { categoryId },
  });
  expect(asked.error, JSON.stringify(asked.error)).toBeUndefined();
  const approved = await coreApi(staff).POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'E2E: the range fits the category.' },
    },
  );
  expect(approved.data?.status, JSON.stringify(approved.error)).toBe('approved');
}

/** Ops' price list for a seller: one city-wide offer of the tile; its id. */
async function price(staff: string, sellerOrgId: string, variantId: string, rupees: number) {
  const res = await coreApi(staff).PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId,
      city: 'Bengaluru',
      items: [{ variantId, pricePaise: String(rupees * 100), unit: 'BOX' } as never],
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.items[0]!.id;
}

test('a seller reviews an AI suggestion before proposing, and Ops see a price far from others @materials', async ({
  page,
}) => {
  const staff = await staffToken();
  const { categoryId, variantId } = await catalogue(staff);

  await signUp(page, `seller-extract-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Listing ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  const token = await sessionOf(page);
  const orgId = (await identityApi(token).GET('/v1/me')).data!.activeOrgId!;

  // Ask for the details of a photo.
  await page.goto('/listings/proposals');
  await page.getByRole('link', { name: 'Fill in from a brochure' }).click();
  await expect(page.getByRole('heading', { name: 'Fill in from a brochure' })).toBeVisible();
  await page.getByLabel('Category').selectOption({ label: CATEGORY });
  await page
    .getByLabel(/^Photos of the product/)
    .setInputFiles({ name: 'tile.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('tile.png: uploaded')).toBeVisible();
  await noSeriousViolations(page);
  // The photo's variants are made by the workers; until then the answer is "still processing".
  await expect(async () => {
    await page.getByRole('button', { name: 'Suggest the details' }).click();
    await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible({ timeout: 4_000 });
  }).toPass({ intervals: [2_000, 4_000, 8_000], timeout: 90_000 });

  // The suggestion, labelled, is not saved: the seller has no proposal yet.
  await expect(page.getByText('Drafted by AI.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Finish')).toHaveValue('matt');
  await expect(page.getByLabel('Size')).toHaveValue('600x600');
  await expect(page.getByLabel('Brand')).toHaveValue('Mock Brand');
  const refused = page.getByRole('region', { name: 'Not used' });
  await expect(refused).toContainText('Warranty years');
  const before = await coreApi(token).GET('/v1/orgs/{orgId}/proposals', {
    params: { path: { orgId } },
  });
  expect(before.data!.proposals).toEqual([]);
  await noSeriousViolations(page);

  // The seller corrects the brand and the finish, and proposes.
  await page.getByLabel('Brand').fill(BRAND);
  await page.getByLabel('Finish').selectOption('glossy');
  await page.getByRole('button', { name: 'Propose the product' }).click();
  await expect(page).toHaveURL(/[?&]notice=proposal_sent/);
  const row = page.getByRole('row', { name: new RegExp(BRAND) });
  await expect(row).toContainText('With us');
  const after = await coreApi(token).GET('/v1/orgs/{orgId}/proposals', {
    params: { path: { orgId } },
  });
  const proposal = after.data!.proposals[0]!;
  expect(proposal).toMatchObject({
    brand: BRAND,
    categoryId,
    attributes: { finish: 'glossy', size: '600x600' },
    ai: { aiGenerated: true },
  });
  // What the seller changed is the seller's; what it left is marked as drafted.
  expect(proposal.ai!.fields).toEqual(expect.arrayContaining(['size', 'model']));
  expect(proposal.ai!.fields).not.toContain('brand');
  expect(proposal.ai!.fields).not.toContain('finish');

  // The listing checks: another seller lists the tile at ₹1,000 a box, this one at ₹3,500.
  const otherEmail = `seller-extract-two-${RUN.toLowerCase()}@example.com`;
  const otherToken = await customerToken(otherEmail);
  const other = await identityApi(otherToken).POST('/v1/orgs', {
    body: { kind: 'seller', displayName: `E2E Listing Two ${RUN}` },
  });
  expect(other.error, JSON.stringify(other.error)).toBeUndefined();
  await identityApi(otherToken).POST('/v1/me/active-org', { body: { orgId: other.data!.id } });
  await sellsIn(staff, token, orgId, categoryId);
  await sellsIn(staff, otherToken, other.data!.id, categoryId);

  const settings = coreApi(staff);
  const set = await settings.POST('/admin/settings/{key}/values', {
    params: { path: { key: MIN_SELLERS } },
    body: { value: 1, note: 'E2E: one other seller is enough for this run' },
  });
  expect(set.data?.status, JSON.stringify(set.error)).toBe('active');
  try {
    await price(staff, other.data!.id, variantId, 1000);
    const offer = await price(staff, orgId, variantId, 3500);
    const flags = await coreApi(staff).GET('/admin/listings/flags', {
      params: { query: { subjectId: offer } },
    });
    expect(flags.data!.flags).toEqual([
      expect.objectContaining({
        check: 'price_far_above',
        sellerOrgId: orgId,
        status: 'open',
        detail: expect.objectContaining({
          pricePaise: '350000',
          medianPaise: '100000',
          sellers: 1,
        }),
      }),
    ]);
  } finally {
    const restored = await settings.POST('/admin/settings/{key}/values', {
      params: { path: { key: MIN_SELLERS } },
      body: { value: 3, note: 'E2E: back to the shipped minimum' },
    });
    expect(restored.data?.status, JSON.stringify(restored.error)).toBe('active');
  }
});
