// What the customer site's guide flows share (docs/guide): the step numbering, and the set-up and
// other actors' moves each flow copies from the suite's own specs (project-home.spec.ts,
// snags.spec.ts, checkout.spec.ts, rfqs.spec.ts, trade.spec.ts). Ops, vendors and sellers act
// through the APIs, as in those specs; the customer acts on the site.
import { guidePhoto, guideProductPhoto, guideStep } from '@brand/site-ui/e2e';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { act } from '../journey';
import { carrierEvents, coreApi, identityApi, photo, seed } from '../stack';

export const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
export const ORG = seed.vendorOrgId;
/** A phone's photo of the room (a PNG drawn for the guide, not a 1×1 dot). */
export const PNG = guidePhoto();

type Api = ReturnType<typeof coreApi>;

/** Options for one capture: the whole page, one part of it, or another page (a second person). */
interface ShotOptions {
  fullPage?: boolean;
  target?: Locator;
  page?: Page;
}

/**
 * A flow's camera: each call captures the next step, numbered in the order the test takes them.
 * The words are the guide's, for a reader who has never seen the platform.
 */
export function guide(page: Page, flow: string) {
  let step = 0;
  return async (title: string, caption: string, options: ShotOptions = {}) => {
    step += 1;
    await guideStep(options.page ?? page, test.info(), {
      app: 'web',
      flow,
      step,
      title,
      caption,
      ...(options.fullPage ? { fullPage: true } : {}),
      ...(options.target ? { target: options.target } : {}),
    });
  };
}

/** The project home's next-action card heading. */
export const nextAction = (page: Page) => page.locator('[data-slot="next-action"] h2');

/** Waits for the project home to show `text` as its next action, reloading as events land. */
export async function expectNext(page: Page, text: string | RegExp) {
  await expect(async () => {
    await page.reload();
    await expect(nextAction(page)).toContainText(text, { timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
}

/**
 * Ops inspect the site and invite the demo vendor; the vendor quotes on the platform's floor
 * template; Ops release the quote to the customer (project-home.spec.ts). Returns the quote.
 */
export async function quoteFor(
  staff: string,
  vendor: string,
  projectId: string,
  area: number,
  note: string,
) {
  const ops = coreApi(staff);
  const sitePhotos = await Promise.all(
    [1, 2, 3].map(() => photo(staff, 'site_photo', undefined, PNG)),
  );
  const report = await ops.POST('/admin/projects/{id}/inspection', {
    params: { path: { id: projectId } },
    body: {
      answers: {
        site_photos: sitePhotos,
        power_water: true,
        floor_area: area,
        old_tiles: 'Remove',
        level_ok: true,
      },
    },
  });
  expect(report.data?.inspection.complete, JSON.stringify(report.error)).toBe(true);
  await ops.POST('/admin/projects/{id}/match', { params: { path: { id: projectId } } });
  const shortlist = await ops.POST('/admin/projects/{id}/shortlist', {
    params: { path: { id: projectId } },
    body: { vendorOrgIds: [ORG], note },
  });
  expect(shortlist.data?.status, JSON.stringify(shortlist.error)).toBe('shortlisted');
  const templates = await ops.GET('/v1/platform/templates', { params: { query: {} } });
  const templateId = templates.data!.templates.find((t) => t.key === 'quote.smoke.floor')!.id;
  const quote = await coreApi(vendor).POST('/v1/orgs/{orgId}/projects/{id}/quotes', {
    params: { path: { orgId: ORG, id: projectId } },
    body: {
      templateId,
      variables: { city: 'Bengaluru', quantities: { floor_area: String(area) } },
    },
  });
  expect(quote.response.status, JSON.stringify(quote.error)).toBe(201);
  const approved = await ops.POST('/admin/projects/{id}/quotes/{quoteId}/approve', {
    params: { path: { id: projectId, quoteId: quote.data!.id } },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  return quote.data!;
}

/** The vendor signs on its own link, after the customer has (project-home.spec.ts). */
export async function vendorSigns(page: Page, projectId: string, vendor: string) {
  const link = await coreApi(vendor).POST('/v1/orgs/{orgId}/projects/{id}/contract/sign', {
    params: { path: { orgId: ORG, id: projectId } },
  });
  await page.goto(new URL(link.data!.url!).pathname);
  await act(page, 'Sign as the vendor');
}

/** The customer pays the next milestone on the aggregator's (mock) page (project-home.spec.ts). */
export async function fund(page: Page, projectId: string) {
  await expectNext(page, /^Pay /);
  await page.getByRole('button', { name: /into the held account/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await act(page, 'Pay by UPI (test)');
  await expect(page).toHaveURL(new RegExp(`/account/projects/${projectId}`));
  await expectNext(page, 'Work under way');
}

/** The vendor completes the funded milestone with a proof photo; returns it. */
export async function complete(vendor: string, projectId: string) {
  const { data } = await coreApi(vendor).GET('/v1/orgs/{orgId}/projects/{id}/milestones', {
    params: { path: { orgId: ORG, id: projectId } },
  });
  const funded = data!.milestones.find((m) => m.status === 'funded')!;
  const done = await coreApi(vendor).POST(
    '/v1/orgs/{orgId}/projects/{id}/milestones/{milestoneId}/complete',
    {
      params: { path: { orgId: ORG, id: projectId, milestoneId: funded.id } },
      body: { proofPhotoIds: [await photo(vendor, 'proof_photo', ORG, PNG)] },
    },
  );
  expect(done.data?.status, JSON.stringify(done.error)).toBe('completed');
  return funded;
}

/** Bengaluru areas, one for each attempt of a test. */
const AREAS = ['Indiranagar', 'Jayanagar', 'Malleshwaram', 'Koramangala'];

/**
 * A natural word for a name found by its text (a firm Ops look up, an architect in the directory),
 * kept apart per attempt instead of a run code: each gate run starts on a fresh database, but a
 * Playwright retry runs the test again on the same one, so each retry takes the next area.
 */
export const attemptArea = () => AREAS[test.info().retry % AREAS.length]!;

/**
 * An email address the guide shows (typed on a screen), its own on each attempt in the same way:
 * `meera.iyer@example.com`, then `meera.iyer2@example.com` on the first retry.
 */
export const attemptEmail = (name: string) => {
  const retry = test.info().retry;
  return `${name}${retry > 0 ? retry + 1 : ''}@example.com`;
};

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run (trade.spec.ts). */
export function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** A product of one variant in the smoke run's category, as the specs' set-ups import them. */
export interface SimpleProduct {
  slug: string;
  title: string;
  sku: string;
  description: string;
  brand?: string;
  hsn?: string;
}

/** A live product's id and its one variant's id. */
export interface LiveProduct {
  productId: string;
  variantId: string;
}

/**
 * A catalogue photo of the product, uploaded by staff and resized by the workers before the
 * product goes live, so its card and page show it (the media steps of `photo()`).
 */
export async function catalogueImage(ops: Api, title: string): Promise<string> {
  const png = guideProductPhoto(title);
  const upload = await ops.POST('/v1/media/uploads', {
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
  await ops.POST('/v1/media/{mediaId}/complete', { params: { path: { mediaId } } });
  await expect
    .poll(
      async () =>
        (await ops.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } })).data?.status,
      { timeout: 60_000, intervals: [500, 1_000, 2_000] },
    )
    .toBe('ready');
  return mediaId;
}

/** Imports these products into the smoke run's category and makes them live, in order. */
export async function liveProducts(ops: Api, products: SimpleProduct[]): Promise<LiveProduct[]> {
  const now = new Date().toISOString();
  // The goods' HSN codes and the freight's SAC (996812), as checkout.spec.ts sets them.
  const codes = new Set(['69072100', '996812', ...products.map((p) => p.hsn ?? '69072100')]);
  for (const code of codes) {
    await ops.POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const images = await Promise.all(products.map((p) => catalogueImage(ops, p.title)));
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: products.map((p, i) => ({
        categoryId: categoryId!,
        slug: p.slug,
        title: p.title,
        brand: p.brand ?? 'Kaveri Ceramics',
        description: p.description,
        hsn: p.hsn ?? '69072100',
        attributes: {},
        imageIds: [images[i]!],
        variants: [{ sku: p.sku, attributes: {} }],
      })) as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.length === products.length && results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);
  const live: LiveProduct[] = [];
  for (const { productId } of results) {
    const detail = (
      await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId! } } })
    ).data!;
    if (detail.product.status !== 'active') {
      await ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: productId! } },
        body: { status: 'active' },
      });
    }
    live.push({ productId: productId!, variantId: detail.product.variants[0]!.id });
  }
  return live;
}

/**
 * A smoke seller's located offer of a variant at one of its Bengaluru locations (SMK-BLR-1 for
 * the first seller, SMK-BLR-2 for the second), with stock. Returns the seller's organisation and
 * the offer's id.
 */
export async function offerAt(
  sellerToken: string,
  code: 'SMK-BLR-1' | 'SMK-BLR-2',
  variantId: string,
  pricePaise: string,
  unit: 'BOX' | 'BAG' = 'BOX',
) {
  const orgId = (await identityApi(sellerToken).GET('/v1/me')).data?.activeOrgId;
  expect(orgId, `${code}’s organisation`).toBeTruthy();
  const api = coreApi(sellerToken);
  const path = { params: { path: { orgId: orgId! } } };
  const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === code,
  );
  expect(location, `${code}, made by the smoke run`).toBeTruthy();
  const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
    ...path,
    body: { variantId, locationId: location!.id, pricePaise, unit, stock: 500 },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  return { orgId: orgId!, offerId: saved.data!.offer.id };
}

/** Ops accept each paid order of the checkout; the platform's carrier picks up and delivers. */
export async function acceptAndDeliver(staff: string, checkoutId: string) {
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

/** A firm as the trade account form takes it. */
export interface Firm {
  name: string;
  pan: string;
  gstin: string;
  address: string;
}

/** Fills the trade account form for the firm (trade.spec.ts), without sending it. */
export async function fillTradeForm(page: Page, firm: Firm) {
  await page.getByLabel('Legal name of the business').fill(firm.name);
  await page.getByLabel('What it is').selectOption('private_limited');
  await page.getByLabel('What it does').selectOption('interior_designer');
  await page.getByLabel('The business’s PAN').fill(firm.pan);
  await page.getByRole('textbox', { name: 'GSTIN' }).fill(firm.gstin);
  await page.getByLabel('Address', { exact: true }).fill(firm.address);
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560001');
}

/** Ops verify the firm's trade account, on a tier when given (trade.spec.ts); its organisation. */
export async function verifyFirm(staff: string, firm: string, tradeTier?: string) {
  const ops = coreApi(staff);
  const listed = await ops.GET('/admin/network/parties', {
    params: { query: { kind: 'trade_buyer', status: 'in_review', q: firm } },
  });
  const orgId = listed.data?.parties[0]?.orgId;
  expect(orgId, JSON.stringify(listed.error ?? listed.data)).toBeTruthy();
  const approved = await ops.POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId: orgId! } },
    body: {
      decision: 'approve',
      note: 'PAN and GSTIN checked.',
      ...(tradeTier ? { tradeTier } : {}),
    },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  return orgId!;
}

/** The new delivery address at checkout, with who takes the goods (checkout.spec.ts). */
export async function deliverTo(
  page: Page,
  site: { address: string; pincode: string; name: string; phone: string },
) {
  await page.getByLabel('Address', { exact: true }).fill(site.address);
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill(site.pincode);
  await page.getByLabel('Who takes the goods').fill(site.name);
  await page.getByLabel('Their mobile number').fill(site.phone);
}

/** Pays on the mock aggregator's page; returns the order's (checkout's) id. */
export async function payOnTestPage(page: Page) {
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=paid/);
  return page.url().split('/account/orders/')[1]!.split('?')[0]!;
}
