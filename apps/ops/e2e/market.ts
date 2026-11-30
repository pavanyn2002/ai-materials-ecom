// Shared set-up for the Ops specs that work marketplace orders (marketplace.spec.ts and FS-01's
// order-operations, order-returns and shared-trips specs): sessions kept across runs, waiting for
// the stack, the mock carrier's signed webhook, a product of the run on sale at a smoke seller's
// location, and a customer's paid order. Everything through the APIs; the specs then work it in
// the UI.
//
// Needs the local stack after the smoke run: the smoke sellers (seller@example.com at SMK-BLR-1,
// seller2@example.com at SMK-BLR-2), the smoke category with its parcel size and commission; and
// `web` for the mock payment page.
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { coreApi, identityApi, userToken } from './support';

export const env = JSON.parse(
  readFileSync(new URL('../../../.local/env.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
export const WEB = env.web?.WEB_URL ?? 'http://localhost:3000';
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
export const CATEGORY = 'smoke-site-materials';

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A session kept across runs in the stack's `.local` folder, as the storefront's specs keep theirs
 * (codes are limited per contact), and reused while Identity still knows it.
 */
export async function cachedToken(email: string): Promise<string> {
  const cache = new URL(`../../../.local/e2e-sessions/${email}.txt`, import.meta.url);
  const saved = existsSync(cache) ? readFileSync(cache, 'utf8').trim() : '';
  if (saved && (await identityApi(saved).GET('/v1/me')).data) return saved;
  const token = await userToken(email);
  mkdirSync(new URL('../../../.local/e2e-sessions/', import.meta.url), { recursive: true });
  writeFileSync(cache, token);
  return token;
}

/** A value once the stack has it: read every second, at most `tries` times. */
export async function eventually<T>(
  what: string,
  read: () => Promise<T | undefined>,
  tries = 60,
): Promise<T> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const value = await read();
    if (value !== undefined) return value;
    await sleep(1_000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * The mock carrier's pickup code as its driver holds it (logistics mock.ts `mockPickupCode`): six
 * digits of an HMAC under the webhook secret over the booking and the code's issue (five codes a
 * shipment, pickup-otp.md P4).
 */
function mockDriverCode(secret: string, providerRef: string, issuesLeft: number): string {
  const issue = 5 - issuesLeft;
  const mac = createHmac('sha256', secret).update(`pickup:${providerRef}:${issue}`).digest('hex');
  return (BigInt(`0x${mac.slice(0, 15)}`) % 1_000_000n).toString().padStart(6, '0');
}

/** The mock carrier's signed webhook for a shipment (logistics mock.ts), as the spec's events. */
export async function carrier(staff: string, shipmentId: string, statuses: string[]) {
  const { data: shipment } = await coreApi(staff).GET('/admin/logistics/shipments/{id}', {
    params: { path: { id: shipmentId } },
  });
  if (!shipment) throw new Error(`shipment ${shipmentId} not found`);
  const providerRef = `mock_${shipment.id}_${shipment.pickupDate.replace(/-/g, '')}_${shipment.transitDays}`;
  // The driver's code at the seller's door first (pickup-otp.md P1): Ops enter it as a seller
  // reading it out, unless the seller already has.
  if (shipment.pickupCode.state === 'active') {
    const code = mockDriverCode(
      env['core-api']!.LOGISTICS_WEBHOOK_SECRET!,
      providerRef,
      shipment.pickupCode.issuesLeft,
    );
    const handed = await coreApi(staff).POST('/admin/logistics/shipments/{id}/pickup', {
      params: { path: { id: shipment.id } },
      body: { code },
    });
    if (!handed.data) throw new Error(`pickup code: ${JSON.stringify(handed.error)}`);
  }
  const now = Date.now();
  const body = JSON.stringify({
    events: statuses.map((status, i) => ({
      eventId: `${providerRef}:${status}:${randomUUID()}`,
      providerRef,
      status,
      at: new Date(now - (statuses.length - i) * 60_000).toISOString(),
      location: 'Bengaluru',
      note: status === 'failed' ? 'Site locked, nobody answered' : null,
    })),
  });
  const timestamp = String(now);
  const signature = createHmac('sha256', env['core-api']!.LOGISTICS_WEBHOOK_SECRET!)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const res = await fetch(`${CORE_API}/v1/webhooks/logistics/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': signature,
    },
    body,
  });
  if (!res.ok) throw new Error(`carrier webhook: HTTP ${res.status} ${await res.text()}`);
}

/** A smoke seller's session, organisation and located Bengaluru location. */
export async function smokeSeller(email: string, locationCode: string) {
  const token = await cachedToken(email);
  const orgId = (await identityApi(token).GET('/v1/me')).data?.activeOrgId;
  expect(orgId, `${email}’s organisation`).toBeTruthy();
  const api = coreApi(token);
  const location = (
    await api.GET('/v1/orgs/{orgId}/locations', { params: { path: { orgId: orgId! } } })
  ).data?.locations.find((l) => l.code === locationCode);
  expect(location, `${locationCode}, made by the smoke run`).toBeTruthy();
  return { token, orgId: orgId!, locationId: location!.id };
}

/** A product of this run in the smoke category, live; the sellers' offers of it are apart. */
export async function productOfRun(staff: string, p: { sku: string; slug: string; title: string }) {
  const ops = coreApi(staff);
  const now = new Date().toISOString();
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: now },
  });
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === CATEGORY)?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        {
          categoryId: categoryId!,
          slug: p.slug,
          title: p.title,
          brand: 'E2E',
          description: 'Made by an Ops spec.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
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
  return { productId, variantId: detail.product.variants[0]!.id };
}

/** A seller's offer of a variant at its location. */
export async function offerOf(
  seller: { token: string; orgId: string; locationId: string },
  variantId: string,
  pricePaise = '90000',
) {
  const saved = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId: seller.orgId } },
    body: { variantId, locationId: seller.locationId, pricePaise, unit: 'BOX', stock: 200 },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  return saved.data!.offer.id;
}

/** A product of the run with the smoke seller's located offer of it (SMK-BLR-1). */
export async function productOnSale(
  staff: string,
  p: { sku: string; slug: string; title: string },
) {
  const { productId, variantId } = await productOfRun(staff, p);
  const seller = await smokeSeller('seller@example.com', 'SMK-BLR-1');
  const offerId = await offerOf(seller, variantId);
  return { productId, variantId, offerId, seller };
}

/** A new customer of the run with a Bengaluru site address. */
export async function customerWithSite(email: string) {
  const token = await userToken(email);
  const address = await identityApi(token).POST('/v1/me/addresses', {
    body: {
      label: 'Site',
      line1: '9, 1st Main, Koramangala',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560034',
      contactName: 'Kiran',
      contactPhone: '9123456782',
    } as never,
  });
  expect(address.data, JSON.stringify(address.error)).toBeTruthy();
  return { token, addressId: (address.data as { id: string }).id };
}

/** Pays a checkout on the mock aggregator's page in a tab of its own. */
export async function payOnMockPage(page: Page, payment: Record<string, unknown>) {
  const pay = await page.context().newPage();
  const ref = encodeURIComponent(String(payment.orderRef));
  await pay.goto(`${WEB}/pay/mock/${ref}?amount=${String(payment.amountPaise)}&return=%2Fcart`);
  await pay.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  // The mock comes back to its own page with `error=1` when the capture fails.
  await pay.waitForURL((url) => !url.pathname.startsWith('/pay/mock'));
  await pay.close();
}

/**
 * A customer of the run buys `quantity` boxes of one offer and pays on the mock page; returns the
 * paid seller order with its checkout and the customer.
 */
export async function paidOrder(
  page: Page,
  staff: string,
  buy: { email: string; variantId: string; offerId: string; quantity: number },
) {
  const customer = await customerWithSite(buy.email);
  const api = coreApi(customer.token);
  const line = await api.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: buy.variantId } },
    body: { quantity: buy.quantity, offerId: buy.offerId },
  });
  expect(line.response.status, JSON.stringify(line.error)).toBe(200);
  const placed = await api.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: customer.addressId, contact: { name: 'Kiran', phone: '9123456782' } },
  });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const { checkout, payment } = placed.data!;
  await payOnMockPage(page, payment);
  const orderId = await eventually('the seller order paid', async () => {
    const { data } = await coreApi(staff).GET('/admin/seller-orders', {
      params: { query: { checkoutId: checkout.id } },
    });
    const order = data?.orders[0];
    return order?.status === 'paid' ? order.id : undefined;
  });
  return { orderId, checkoutId: checkout.id, customer };
}

/** Ops accept a paid order for its seller; the carrier's shipment is booked. */
export async function acceptForSeller(staff: string, orderId: string): Promise<string> {
  const accepted = await coreApi(staff).POST('/admin/seller-orders/{id}/accept', {
    params: { path: { id: orderId } },
    body: {} as never,
  });
  expect(accepted.data?.shipmentId, JSON.stringify(accepted.error)).toBeTruthy();
  return accepted.data!.shipmentId!;
}
