// FS-01's shared trips (docs/design/shared-transport.md S3, S11 to S14, TD-24;
// ops-order-operations.md): Ops find a trip in the list, open it, and change its pickup order and
// windows in its dialog. Every page passes axe. Set up through the APIs (market.ts): shared
// transport turned on for the run, both smoke sellers opted in, each selling a product of the run
// at its Bengaluru location; a customer's cart with both is priced with the trip on offer and
// placed with it (the trip is frozen at placement; no payment is needed to see it).
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { customerWithSite, eventually, offerOf, productOfRun, smokeSeller } from './market';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

const run = Date.now();
const ENABLED = 'commerce.shared_transport.enabled';
const STOP_CHARGE = 'commerce.shared_transport.stop_charge_paise';
const MIN_SAVING = 'commerce.shared_transport.min_saving_bps';
/** The registry's defaults, put back after the run. */
const DEFAULT_STOP_CHARGE_PAISE = 15_000;
const DEFAULT_MIN_SAVING_BPS = 500;

async function setSetting(staff: string, key: string, value: unknown, note: string) {
  const set = await coreApi(staff).POST('/admin/settings/{key}/values', {
    params: { path: { key } },
    body: { value, note: `E2E: ${note}` },
  });
  expect(set.data?.status, JSON.stringify(set.error)).toBe('active');
}

/**
 * The mock carrier's base charge is all one shared trip saves, so (as core-api's
 * shared-transport.test.ts does) the run counts every saving: no stop charge, no minimum saving.
 * Off puts the defaults back.
 */
async function setShared(staff: string, value: boolean) {
  const why = `shared trips ${value ? 'on' : 'off'} for the run`;
  await setSetting(staff, ENABLED, value, why);
  await setSetting(staff, STOP_CHARGE, value ? 0 : DEFAULT_STOP_CHARGE_PAISE, why);
  await setSetting(staff, MIN_SAVING, value ? 0 : DEFAULT_MIN_SAVING_BPS, why);
}

/** S2: a smoke seller opted in to shared transport. */
async function optIn(seller: { token: string; orgId: string }) {
  const at = { params: { path: { orgId: seller.orgId } } };
  const now = await coreApi(seller.token).GET('/v1/orgs/{orgId}/shared-transport', at);
  if (now.data?.optedIn) return;
  const set = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/shared-transport', {
    ...at,
    body: { optedIn: true, version: now.data?.version ?? 0 },
  });
  expect(set.data?.optedIn, JSON.stringify(set.error)).toBe(true);
}

test('Ops change a shared trip’s pickup order and windows @materials', async ({ page }) => {
  test.setTimeout(300_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const staff = await staffSession(page);
  await setShared(staff, true);
  try {
    const one = await smokeSeller('seller@example.com', 'SMK-BLR-1');
    const two = await smokeSeller('seller2@example.com', 'SMK-BLR-2');
    await optIn(one);
    await optIn(two);
    const tiles = await productOfRun(staff, {
      sku: `E2E-TRP-A-${run}`,
      slug: `e2e-trp-a-${run}`,
      title: `Trip spec tile ${run}`,
    });
    const grout = await productOfRun(staff, {
      sku: `E2E-TRP-B-${run}`,
      slug: `e2e-trp-b-${run}`,
      title: `Trip spec grout ${run}`,
    });
    const lines = [
      { variantId: tiles.variantId, offerId: await offerOf(one, tiles.variantId) },
      { variantId: grout.variantId, offerId: await offerOf(two, grout.variantId) },
    ];

    // S3, S10: the buyer's cart offers the trip, and the checkout takes it as shown.
    const customer = await customerWithSite(`ops-trip-${run}@example.com`);
    const api = coreApi(customer.token);
    for (const line of lines) {
      const added = await api.PUT('/v1/cart/lines/{variantId}', {
        params: { path: { variantId: line.variantId } },
        body: { quantity: 4, offerId: line.offerId },
      });
      expect(added.response.status, JSON.stringify(added.error)).toBe(200);
    }
    let reasons: unknown = null;
    const tripFreightPaise = await eventually(
      'the shared trip on offer',
      async () => {
        const { data } = await api.GET('/v1/cart', {
          params: { query: { addressId: customer.addressId } },
        });
        reasons = data?.sharedTrip?.reasons ?? data?.sharedTrip ?? null;
        return data?.sharedTrip?.status === 'offered'
          ? (data.sharedTrip.tripFreightPaise ?? undefined)
          : undefined;
      },
      30,
    ).catch((error: Error) => {
      throw new Error(`${error.message}: ${JSON.stringify(reasons)}`);
    });
    const placed = await api.POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        addressId: customer.addressId,
        contact: { name: 'Kiran', phone: '9123456782' },
        sharedTrip: { tripFreightPaise },
      },
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const checkoutId = placed.data!.checkout.id;
    const trip = await eventually('the trip in Ops’ list', async () => {
      const { data } = await coreApi(staff).GET('/admin/shared-trips');
      return data?.trips.find((t) => t.checkoutId === checkoutId);
    });
    const [first, second] = [...trip.stops].sort((a, b) => a.seq - b.seq);
    const name = (s: typeof first) => s!.sellerName ?? s!.orderId;

    // The list, the trip and its stops.
    await page.goto('/marketplace/trips?status=planned');
    await expect(page.getByRole('heading', { level: 1, name: 'Shared trips' })).toBeVisible();
    await noSeriousViolations(page);
    await page.getByRole('link', { name: trip.id }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(trip.id);
    // The card is named exactly; its scrolling table inside is "Stops in pickup order: <n>".
    await expect(
      page.getByRole('region', { name: 'Stops in pickup order', exact: true }),
    ).toBeVisible();
    await noSeriousViolations(page);

    // S12: the second stop first, each window after the one before.
    await page.getByRole('link', { name: 'Change the order' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change the pickup order' });
    await expect(dialog).toBeVisible();
    await noSeriousViolations(page);
    await dialog.getByLabel(`Place of ${name(second)}`).selectOption('1');
    await dialog.getByLabel(`${name(second)}: window from`).fill('09:00');
    await dialog.getByLabel(`${name(second)}: window to`).fill('10:00');
    await dialog.getByLabel(`Place of ${name(first)}`).selectOption('2');
    await dialog.getByLabel(`${name(first)}: window from`).fill('10:30');
    await dialog.getByLabel(`${name(first)}: window to`).fill('11:30');
    await dialog.getByRole('button', { name: 'Save the order' }).click();
    await expect(page.getByText('The trip’s order and windows are saved.')).toBeVisible();
    const after = await coreApi(staff).GET('/admin/shared-trips/{id}', {
      params: { path: { id: trip.id } },
    });
    const now = [...after.data!.stops].sort((a, b) => a.seq - b.seq);
    expect(now.map((s) => s.orderId)).toEqual([second!.orderId, first!.orderId]);
    expect(now[1]).toMatchObject({ windowFrom: '10:30', windowTo: '11:30' });
    expect(after.data!.version).toBe(trip.version + 1);
  } finally {
    await setShared(staff, false);
  }
});
