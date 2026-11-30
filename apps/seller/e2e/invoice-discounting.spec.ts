// TX-05 (docs/design/lender-financing.md §3 to §6): the smoke seller's owner, switched on by Ops'
// API, has a delivered and invoiced order whose payment is held; in Seller Hub it finds the invoice
// eligible, reads what the lender is sent and ticks the consent, sees the mock lender's offer with
// its key fact statement and accepts it; the lender pays (its signed webhook), the page says so
// with the repayment day; the owner revokes the consent. The buyer orders and pays through the API,
// the seller accepts in Seller Hub and the mock carrier delivers, as seller.spec.ts. Needs the local
// stack after the smoke run, with the mock lender (`LENDING_PROVIDER=mock`, scripts/db-reset.ts).
// Axe finds no serious violations and the pages fit every width.
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  aggregator,
  carrierEvents,
  coreApi,
  customerToken,
  eventually,
  fitsEveryWidth,
  identityApi,
  noSeriousViolations,
  staffToken,
} from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const env = JSON.parse(
  readFileSync(new URL('../../../.local/env.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';

async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

async function checked(page: Page) {
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
}

/** Ops switch discounting on for this business, and let a small smoke invoice be offered. */
async function switchOn(staff: string, orgId: string) {
  const ops = coreApi(staff);
  for (const [key, value] of [
    ['financing.invoice_discounting.enabled', true],
    ['financing.invoice_discounting.min_invoice_paise', 100],
  ] as const) {
    const set = await ops.POST('/admin/settings/{key}/values', {
      params: { path: { key } },
      body: { value, scope: `party:${orgId}`, note: 'E2E: this supplier may discount invoices' },
    });
    expect(set.response.ok, JSON.stringify(set.error)).toBe(true);
  }
}

/** A buyer in Bengaluru orders one of the seller's offers and pays once on the mock aggregator. */
async function buyerOrders(sellerToken: string, orgId: string): Promise<string> {
  const offers = await coreApi(sellerToken).GET('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId }, query: {} },
  });
  // An offer at a pickup address, so the platform's carrier collects it (an offer with no
  // location is the seller's own delivery, checkout-rules.ts E4), asked for by its id.
  const offer = offers.data?.offers.find(
    (o) =>
      o.city === 'Bengaluru' &&
      o.status === 'active' &&
      o.locationId !== null &&
      (o.stock.available === null || o.stock.available >= 5),
  );
  expect(offer, JSON.stringify(offers.error)).toBeTruthy();
  const token = await customerToken(`discount-buyer-${RUN.toLowerCase()}@example.com`);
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
    params: { path: { variantId: offer!.variantId } },
    body: {
      quantity: Math.max(2, offer!.minQuantity),
      offerId: offer!.id,
      city: 'Bengaluru',
      pincode: '560038',
    },
  });
  expect(line.data, JSON.stringify(line.error)).toBeTruthy();
  const placed = await buyer.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      addressId: site.data!.id,
      contact: { name: 'E2E Buyer', phone: '9123456780' },
      floor: 'Ground floor',
    },
  });
  const order = placed.data?.checkout.orders.find((o) => o.seller.orgId === orgId);
  expect(order, JSON.stringify(placed.error ?? placed.data)).toBeTruthy();
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data!.payment['orderRef']),
    providerPaymentRef: `pay_e2e_discount_${RUN}`,
    amountPaise: placed.data!.checkout.totals.totalPaise,
    method: 'upi',
  });
  return order!.id;
}

/** The mock lender's signed webhook (lender-financing.md L7): it paid the advance. */
async function lenderPaid(requestId: string) {
  const body = JSON.stringify({
    items: [{ kind: 'disbursed', partnerRef: `inv_${requestId}`, disbursalRef: `UTR${RUN}` }],
  });
  const signature = createHmac('sha256', env['core-api']!.LENDING_WEBHOOK_SECRET!)
    .update(body)
    .digest('hex');
  const res = await fetch(`${CORE_API}/v1/webhooks/invoice-finance/mock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mock-signature': signature },
    body,
  });
  expect(res.ok, await res.text()).toBe(true);
}

test('an owner consents, takes the lender’s offer, sees it paid and revokes the consent @materials', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const seller = await customerToken('seller@example.com');
  await page
    .context()
    .addCookies([
      { name: 'seller_session', value: seller, url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
  const orgId = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const staff = await staffToken();
  await switchOn(staff, orgId);

  // An order delivered and invoiced, its payment held: the seller accepts it, the carrier delivers.
  const orderId = await buyerOrders(seller, orgId);
  await expect(async () => {
    await page.goto(`/seller-orders/${orderId}`);
    await expect(page.getByRole('button', { name: 'Accept the order' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await act(page, 'Accept the order', 'order_accepted');
  const { data: accepted } = await coreApi(staff).GET('/admin/seller-orders/{id}', {
    params: { path: { id: orderId } },
  });
  expect(accepted?.shipment?.id, JSON.stringify(accepted)).toBeTruthy();
  await carrierEvents(staff, accepted!.shipment!.id, [
    'picked_up',
    'in_transit',
    'out_for_delivery',
    'delivered',
  ]);
  const invoice = await eventually('the invoice eligible for discounting', async () => {
    const { data } = await coreApi(seller).GET('/v1/orgs/{orgId}/invoice-discounting', {
      params: { path: { orgId } },
    });
    return data?.invoices.find((i) => i.orderId === orderId && i.eligible);
  });

  // The invoice listed as eligible; the consent page says what goes to the lender.
  await page.goto('/invoice-discounting');
  await expect(page.getByRole('heading', { level: 1, name: 'Invoice discounting' })).toBeVisible();
  await checked(page);
  const row = page
    .locator('[data-slot="discount-invoice"]')
    .filter({ hasText: invoice.invoiceNumber! });
  await row.getByRole('link', { name: /^Ask / }).click();
  const consent = page.locator('[data-slot="discount-consent"]');
  await expect(consent).toContainText('Your verified mobile number');
  await expect(consent).toContainText('a regulated lender');
  await expect(consent).toContainText('revoke it at any time');
  await checked(page);
  // Nothing is sent without the box ticked by the owner.
  await page.getByRole('checkbox', { name: /I consent/ }).check();
  await act(page, /^Send to /, 'asked');

  // The mock lender offers at once: its KFS is shown, read and accepted by its version.
  const state = page.locator('[data-slot="discount-state"]');
  await expect(state).toHaveAttribute('data-status', 'approved');
  const kfs = page.locator('[data-slot="discount-kfs"]');
  await expect(kfs).toContainText('Advance the lender pays you');
  await expect(kfs).toContainText('Annual percentage rate (APR)');
  await expect(kfs).toContainText('Grievance officer');
  await checked(page);
  await page.getByRole('checkbox', { name: /I have read this key fact statement/ }).check();
  await act(page, 'Accept the offer', 'accepted');
  await expect(state).toHaveAttribute('data-status', 'accepted');
  const requestId = new URL(page.url()).pathname.split('/').pop()!;

  // The lender pays the supplier's own account; the page names the repayment day.
  await lenderPaid(requestId);
  await page.reload();
  await expect(state).toHaveAttribute('data-status', 'disbursed');
  await expect(state).toContainText(/Repay .+ by/);
  await expect(page.getByRole('button', { name: 'Withdraw the request' })).toHaveCount(0);
  await checked(page);

  // The owner revokes the consent: nothing more is sent about this invoice.
  await act(page, 'Revoke the consent', 'revoked');
  await expect(page.locator('[data-slot="discount-consent-state"]')).toContainText(
    'Consent revoked',
  );
  await page.goto('/invoice-discounting');
  await expect(page.locator('[data-slot="discount-requests"]')).toContainText(
    invoice.invoiceNumber!,
  );
});
