// Shared steps for the product guide's Ops captures (docs/guide): a step recorder for a flow, the
// second Ops member and staff roles for two-person changes, India-time form values, a site photo,
// a customer's tiling request, and a product of the run on sale. Each is copied from the Ops spec
// that proves it in the stack gate (named beside it); the flows then add the guide's captures.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { guidePhoto, guideProductPhoto, guideStep } from '@brand/site-ui/e2e';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { offerOf, smokeSeller } from '../market';
import { coreApi, identityApi, userToken } from '../support';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../../.local/${file}`, import.meta.url), 'utf8'));

export const env = local('env.json') as Record<string, Record<string, string>>;
export const seed = local('seed.json') as {
  vendorOrgId: string;
  customerId: string;
  secondStaff: { email: string; secret: string };
};
export const OPS = process.env.OPS_URL ?? 'http://localhost:3003';

interface Shot {
  fullPage?: boolean;
  target?: Locator;
  /**
   * Grow the viewport's height (never its width) for the capture so the whole target fits: a long
   * dialog scrolls inside itself, and an element capture shows only what is in view.
   */
  whole?: boolean;
}

/** A dialog may take 90% of the viewport's height (route-dialog.tsx's max-h-[90dvh]). */
const DIALOG_SHARE = 0.9;

/** The capture function of one flow: `shot(page, 1, 'Title', 'Caption')`. */
export function guide(flow: string) {
  return async (page: Page, step: number, title: string, caption: string, options: Shot = {}) => {
    const { whole, ...rest } = options;
    const size = page.viewportSize();
    const needed =
      whole && rest.target && size
        ? Math.ceil((await rest.target.evaluate((el) => el.scrollHeight)) / DIALOG_SHARE) + 48
        : 0;
    if (size && needed > size.height) await page.setViewportSize({ ...size, height: needed });
    try {
      return await guideStep(page, test.info(), {
        app: 'ops',
        flow,
        step,
        title,
        caption,
        ...rest,
      });
    } finally {
      if (size && needed > size.height) await page.setViewportSize(size);
    }
  };
}

/**
 * A three-digit number of this attempt, for what the platform needs new on every attempt (a SKU, a
 * coupon code, a rule's key) without a run code in the words staff read: each gate run has a fresh
 * database, but a retry runs the test again on the same one.
 */
export const unitOfRun = () => 100 + (Math.floor(Date.now() / 1000) % 900);

/** Place words, one per attempt of a test; none on the first. */
const ATTEMPT_PLACES = ['', 'bengaluru', 'mysuru', 'mangaluru'];

/**
 * A word for codes the API keeps unique and the guide shows (a trade's code, a page's address):
 * each gate run starts on a fresh database, but a Playwright retry runs the test again on the same
 * one, so each retry takes the next place, and the first attempt none ("rooftop_solar").
 */
export const attemptPlace = () => ATTEMPT_PLACES[test.info().retry % ATTEMPT_PLACES.length]!;

/** The confirmation a page shows after an action (the specs' `notice`). */
export const notice = (page: Page, text: string) =>
  page.getByRole('status').filter({ hasText: text });

/** The second Ops member's session and roles, through Identity's staff test hook (rule-packs). */
export async function secondStaff(): Promise<{ token: string; userId: string; roles: string[] }> {
  const res = await fetch(`${env.ops!.IDENTITY_URL}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  expect(res.ok).toBe(true);
  const body = (await res.json()) as {
    sessionToken: string;
    staff: { userId: string; roles: string[] };
  };
  return { token: body.sessionToken, userId: body.staff.userId, roles: body.staff.roles };
}

/** Sets a staff member's roles as the admin (rule-packs, languages, automations). */
export const setRoles = (adminToken: string, userId: string, roles: readonly string[]) =>
  identityApi(adminToken).PUT('/admin/staff/{userId}/roles', {
    params: { path: { userId } },
    body: { roles: [...roles] as never },
  });

/** The seeded admin's staff record (rule-packs, automations). */
export async function seededAdmin(adminToken: string) {
  const staff = await identityApi(adminToken).GET('/admin/staff');
  const admin = staff.data!.staff.find((s) => s.displayName === 'Asha Admin');
  expect(admin).toBeDefined();
  return admin!;
}

/** A time in India, as a `datetime-local` field takes it, `minutes` before now (breaches). */
export const istAgo = (minutes: number) =>
  new Date(Date.now() + 330 * 60_000 - minutes * 60_000).toISOString().slice(0, 16);

/** A `datetime-local` value in India time, `days` from today at `time` (promotions). */
export function istDay(days: number, time: string): string {
  const day = new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  return `${day}T${time}`;
}

/** A photo of the room (qc, field): a PNG drawn for the guide, not a 1×1 dot. */
export const PNG = guidePhoto();

/** One `site_photo` uploaded through Media (qc). */
export async function sitePhoto(token: string): Promise<string> {
  const api = coreApi(token);
  const upload = await api.POST('/v1/media/uploads', {
    body: { purpose: 'site_photo', contentType: 'image/png', sizeBytes: PNG.byteLength },
  });
  expect(upload.data, JSON.stringify(upload.error)).toBeTruthy();
  await fetch(upload.data!.upload.url, {
    method: 'PUT',
    headers: upload.data!.upload.headers as Record<string, string>,
    body: PNG,
  });
  await api.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: upload.data!.id } },
  });
  return upload.data!.id;
}

/** Retries `read` until it gives a value: other services' steps land meanwhile (qc). */
export async function eventually<T>(read: () => Promise<T | undefined>): Promise<T> {
  let found: T | undefined;
  await expect(async () => {
    found = await read();
    expect(found).toBeDefined();
  }).toPass({ timeout: 90_000, intervals: [2_000] });
  return found!;
}

/** A customer with a site in Indiranagar asks for tiling: a project waiting for inspection (qc). */
export async function tilingRequest(email: string): Promise<{ id: string; customer: string }> {
  const customer = await userToken(email);
  const site = await identityApi(customer).POST('/v1/me/addresses', {
    body: {
      label: 'Home',
      line1: '7, 2nd Main, Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Asha Rao',
    },
  });
  expect(site.data?.id, JSON.stringify(site.error)).toBeTruthy();
  const created = await coreApi(customer).POST('/v1/projects', {
    headers: { 'idempotency-key': randomUUID() },
    body: {
      serviceCode: 'tiling',
      addressId: site.data!.id,
      request: {
        scope: 'Retile the kitchen floor, about 80 sq ft.',
        budgetBand: 'under_1l',
        timeline: 'within_1m',
        propertyType: 'apartment',
      },
    },
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  return { id: created.data!.id, customer };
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

/**
 * A product of the run in the smoke category under `brand`, live, with the smoke seller's offer of
 * it at SMK-BLR-1 (smart-collections' productInStock, market.ts's productOnSale).
 */
export async function productOnSale(
  staff: string,
  p: { sku: string; slug: string; title: string; brand: string; description: string },
) {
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
          slug: p.slug,
          title: p.title,
          brand: p.brand,
          description: p.description,
          hsn: '69072100',
          attributes: {},
          imageIds: [await catalogueImage(ops, p.title)],
          variants: [{ sku: p.sku, attributes: {} }],
        },
      ] as never,
    },
  });
  const [result] = imported.data?.results ?? [];
  expect(result?.productId, JSON.stringify(imported.error ?? result)).toBeTruthy();
  const productId = result!.productId!;
  const detail = (
    await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId } } })
  ).data!;
  if (detail.product.status !== 'active') {
    await ops.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: productId } },
      body: { status: 'active' },
    });
  }
  const variantId = detail.product.variants[0]!.id;
  const seller = await smokeSeller('seller@example.com', 'SMK-BLR-1');
  const offerId = await offerOf(seller, variantId);
  return { productId, variantId, offerId, seller };
}
