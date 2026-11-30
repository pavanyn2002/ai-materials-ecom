// The guide's money flow in Seller Hub, as the smoke run's seller: it offers credit to business
// buyers, opens an account for a verified firm, records a payment and approves an order above the
// limit; then discounts a delivered order's invoice with the lender, consenting first, and sees the
// advance paid. From supplier-credit.spec.ts and invoice-discounting.spec.ts, with one sign-in
// for the seller (Identity allows one code per contact each 30 s).
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  aggregator,
  carrierEvents,
  coreApi,
  customerToken,
  eventually,
  identityApi,
  staffToken,
} from '../stack';
import { act, BATCH, guide } from './guide-kit';

const RUN = Date.now().toString(36).toUpperCase();
const env = JSON.parse(
  readFileSync(new URL('../../../../.local/env.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run. */
function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** A trade firm verified by Ops, its owner's session made the firm's. */
async function verifiedFirm(token: string, staff: string) {
  const { pan, gstin } = firmIds();
  const legalName = 'Hegde Builders Private Limited';
  const created = await identityApi(token).POST('/v1/orgs', {
    body: { kind: 'trade_buyer', displayName: legalName, legalName },
  });
  const orgId = created.data!.id;
  await identityApi(token).POST('/v1/me/active-org', { body: { orgId } });
  const api = coreApi(token);
  const at = { params: { path: { orgId } } };
  const saved = await api.PUT('/v1/orgs/{orgId}/network', {
    ...at,
    body: {
      legalName,
      businessType: 'private_limited',
      pan,
      gstClassification: 'registered',
      gstin,
      suppliesMaterials: false,
      profession: 'contractor',
      registeredAddress: {
        line1: '12 Residency Road',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560025',
      },
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  await api.POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await coreApi(staff).POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'PAN and GSTIN checked.' },
  });
  expect(approved.data?.party.status, JSON.stringify(approved.error)).toBe('verified');
  return { orgId, legalName };
}

/** A buyer in Bengaluru orders one of the seller's offers and pays once on the mock aggregator. */
async function buyerOrders(sellerToken: string, orgId: string): Promise<string> {
  const offers = await coreApi(sellerToken).GET('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId }, query: {} },
  });
  const offer = offers.data?.offers.find(
    (o) =>
      o.city === 'Bengaluru' &&
      o.status === 'active' &&
      o.locationId !== null &&
      (o.stock.available === null || o.stock.available >= 5),
  );
  expect(offer, JSON.stringify(offers.error)).toBeTruthy();
  const token = await customerToken(`guide-discount-buyer-${RUN.toLowerCase()}@example.com`);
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
      contact: { name: 'Kiran Reddy', phone: '9123456780' },
      floor: 'Ground floor',
    },
  });
  const order = placed.data?.checkout.orders.find((o) => o.seller.orgId === orgId);
  expect(order, JSON.stringify(placed.error ?? placed.data)).toBeTruthy();
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data!.payment['orderRef']),
    providerPaymentRef: `pay_guide_discount_${RUN}`,
    amountPaise: placed.data!.checkout.totals.totalPaise,
    method: 'upi',
  });
  return order!.id;
}

/** The mock lender's signed webhook: it paid the advance. */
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

test('a supplier gives a business credit and discounts a delivered invoice @materials', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(600_000);
  const staff = await staffToken();
  const step = guide(page, 'seller-credit-and-finance');
  const ops = coreApi(staff);
  const credit = await ops.POST('/admin/settings/{key}/values', {
    params: { path: { key: 'commerce.supplier_credit.enabled' } },
    body: { value: true },
  });
  expect(credit.response.ok, JSON.stringify(credit.error)).toBe(true);
  const seller = await customerToken('seller@example.com');
  await page
    .context()
    .addCookies([
      { name: 'seller_session', value: seller, url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
  const orgId = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const buyerToken = await customerToken(`guide-credit-buyer-${RUN.toLowerCase()}@example.com`);
  const firm = await verifiedFirm(buyerToken, staff);

  // Credit for business buyers: offered, then an account for the verified firm.
  await page.goto('/credit-accounts');
  await expect(page.getByRole('heading', { level: 1, name: 'Credit accounts' })).toBeVisible();
  const offer = page.locator('[data-slot="credit-offer"]');
  if ((await offer.getAttribute('data-offered')) !== 'true') {
    await act(page, 'Offer credit to my business buyers', 'offered');
  }
  await expect(offer).toHaveAttribute('data-offered', 'true');
  await page.getByLabel(/business ID/).fill(firm.orgId);
  await page.getByLabel('Limit (₹)').fill('50,000');
  await page.getByLabel('Days to pay').fill('30');
  await step(
    'Offer credit to a business buyer',
    'Offer credit to your verified business buyers, then open an account for one with a limit and the days they have to pay.',
  );
  await act(page, 'Open the account', 'opened');
  await expect(page.getByRole('heading', { level: 1, name: firm.legalName })).toBeVisible();
  const accountId = new URL(page.url()).pathname.split('/').pop()!;
  await page.getByLabel('Amount received (₹)').fill('1,000');
  await page.getByLabel('Your reference (optional)').fill(`HDFCN5202611${BATCH}0042`);
  await act(page, 'Record the payment', 'recorded');
  await expect(page.locator('[data-slot="credit-payments"]')).toContainText('₹1,000 received');
  await step(
    'Record payments you receive',
    'The account shows the limit, what is owed and the terms. Record each payment the buyer makes; a wrong entry can be reversed with a reason.',
    { fullPage: true },
  );

  // The firm asks to order above its limit; the supplier approves.
  const buyer = coreApi(buyerToken);
  const path = { orgId: firm.orgId, accountId };
  const accepted = await buyer.POST('/v1/orgs/{orgId}/supplier-credit/{accountId}/accept', {
    params: { path },
  });
  expect(accepted.data?.accepted, JSON.stringify(accepted.error)).toBe(true);
  const asked = await buyer.POST('/v1/orgs/{orgId}/supplier-credit/{accountId}/over-limit', {
    params: { path },
    body: { amountPaise: '6000000', note: 'Tiles for the second floor.' },
  });
  expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
  await page.reload();
  const requests = page.locator('[data-slot="credit-over-limits"]');
  await expect(requests).toContainText('Waiting for your decision');
  await expect(requests).toContainText('Tiles for the second floor.');
  await step(
    'Decide on an order above the limit',
    'When a buyer asks to order more than their limit, the request waits here with their note. Approve it from here.',
    { target: requests },
  );
  await act(page, 'Approve ₹60,000', 'approved');
  await expect(requests).toContainText('Approved');

  // Invoice discounting: switched on by Ops; a delivered, invoiced order.
  for (const [settingKey, value] of [
    ['financing.invoice_discounting.enabled', true],
    ['financing.invoice_discounting.min_invoice_paise', 100],
  ] as const) {
    const set = await ops.POST('/admin/settings/{key}/values', {
      params: { path: { key: settingKey } },
      body: { value, scope: `party:${orgId}`, note: 'Guide: this supplier may discount invoices' },
    });
    expect(set.response.ok, JSON.stringify(set.error)).toBe(true);
  }
  const orderId = await buyerOrders(seller, orgId);
  await expect(async () => {
    await page.goto(`/seller-orders/${orderId}`);
    await expect(page.getByRole('button', { name: 'Accept the order' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await act(page, 'Accept the order', 'order_accepted');
  const { data: shipped } = await ops.GET('/admin/seller-orders/{id}', {
    params: { path: { id: orderId } },
  });
  expect(shipped?.shipment?.id, JSON.stringify(shipped)).toBeTruthy();
  await carrierEvents(staff, shipped!.shipment!.id, [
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

  await page.goto('/invoice-discounting');
  await expect(page.getByRole('heading', { level: 1, name: 'Invoice discounting' })).toBeVisible();
  const row = page
    .locator('[data-slot="discount-invoice"]')
    .filter({ hasText: invoice.invoiceNumber! });
  await expect(row).toBeVisible();
  await step(
    'Find invoices you can discount',
    'Invoice discounting lists your delivered invoices that a lender can pay you early, while the buyer’s payment is still held.',
  );
  await row.getByRole('link', { name: /^Ask / }).click();
  const consent = page.locator('[data-slot="discount-consent"]');
  await expect(consent).toContainText('a regulated lender');
  await expect(consent).toContainText('revoke it at any time');
  await page.getByRole('checkbox', { name: /I consent/ }).check();
  await step(
    'Read what the lender is sent, and consent',
    'Before anything is sent, the page lists exactly what the lender receives. Nothing goes until you tick the consent, and you can revoke it at any time.',
    { target: consent },
  );
  await act(page, /^Send to /, 'asked');
  const state = page.locator('[data-slot="discount-state"]');
  await expect(state).toHaveAttribute('data-status', 'approved');
  const kfs = page.locator('[data-slot="discount-kfs"]');
  await expect(kfs).toContainText('Advance the lender pays you');
  await expect(kfs).toContainText('Annual percentage rate (APR)');
  await step(
    'Read the lender’s offer',
    'The offer comes with its key fact statement: the advance, the charges, the annual rate and who to contact with a complaint. Read it before accepting.',
    { fullPage: true },
  );
  await page.getByRole('checkbox', { name: /I have read this key fact statement/ }).check();
  await act(page, 'Accept the offer', 'accepted');
  await expect(state).toHaveAttribute('data-status', 'accepted');
  const requestId = new URL(page.url()).pathname.split('/').pop()!;
  await lenderPaid(requestId);
  await page.reload();
  await expect(state).toHaveAttribute('data-status', 'disbursed');
  await expect(state).toContainText(/Repay .+ by/);
  await step(
    'See the advance paid',
    'The lender pays the advance into your own account, and the page shows what to repay and by when.',
  );
});
