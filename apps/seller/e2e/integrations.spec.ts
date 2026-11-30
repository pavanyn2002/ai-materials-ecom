// R2-51 (docs/design/seller-api.md §8): an owner makes an API key in Seller Hub, calls the seller
// API with it, adds a webhook endpoint pointing at a receiver this test runs, sends a test, sees
// the signed request arrive and the delivery logged as delivered. Needs the local stack, as
// seller.spec.ts; core-api must allow the receiver as a development host (WEBHOOK_INSECURE_HOSTS
// 127.0.0.1:4799, set by `pnpm db:reset`).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import {
  aggregator,
  coreApi,
  eventually,
  fitsEveryWidth,
  identityApi,
  noSeriousViolations,
  paymentsService,
  sessionOf,
  signUp,
  staffToken,
} from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const CATEGORY = `E2E Integrations ${RUN}`;
const SKU = `E2EI${RUN}-1`;
const RECEIVER_PORT = 4799;

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

let receiver: Server;
const received: Received[] = [];

test.beforeAll(async () => {
  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => {
      received.push({ path: req.url ?? '', headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    });
  });
  await new Promise<void>((resolve) => receiver.listen(RECEIVER_PORT, '127.0.0.1', resolve));
});
test.afterAll(async () => {
  receiver.closeAllConnections();
  await new Promise((resolve) => receiver.close(resolve));
});

async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** Ops' catalogue: a category and one published tile at 18% GST. */
async function catalogue(staff: string) {
  const api = coreApi(staff);
  const category = await api.POST('/admin/catalogue/categories', {
    body: { slug: `e2e-integrations-${RUN.toLowerCase()}`, name: CATEGORY } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const made = await api.POST('/admin/catalogue/products', {
    body: {
      categoryId,
      slug: `e2e-integrations-${RUN.toLowerCase()}-1`,
      title: `E2E Integrations Tile ${RUN}`,
      brand: 'E2E Ceramics',
      description: 'A tile for the API test.',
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

/** A verified seller with a shop in Bengaluru and the category approved. */
async function seller(page: Page, staff: string, categoryId: string) {
  await signUp(page, `api-e2e-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Integrations ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  await page
    .getByLabel('Legal name (as on your PAN)')
    .fill(`E2E Integrations ${RUN} Private Limited`);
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
  // A payout account, as every seller has before it sells (offers.md O4).
  await page.goto('/onboarding');
  await page
    .getByLabel('Email for payout notices')
    .fill(`api-payouts-${RUN.toLowerCase()}@example.com`);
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
  return { token, orgId, locationId: location.data!.id };
}

/** What a receiver does (docs/design/seller-api.md §5.2): the timestamp fresh, a v1 that matches. */
function signedBy(secret: string, received: Received): boolean {
  const header = String(received.headers['webhook-signature'] ?? '');
  const parts = header.split(',');
  const timestamp = Number(parts.find((p) => p.startsWith('t='))?.slice(2));
  if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${received.body}`).digest();
  return parts
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

test('an API key reads the seller’s offers, and a test webhook arrives signed and is logged @materials', async ({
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

  // A key, shown once.
  await page.goto('/integrations/api-keys');
  await expect(page.getByRole('heading', { name: 'API keys', level: 1 })).toBeVisible();
  await page.getByLabel('Key name').fill('E2E ERP');
  await page.getByLabel('Set stock on hand').check();
  await page.getByRole('button', { name: 'Make an API key' }).click();
  const shown = page.getByLabel('Your new API key');
  await expect(shown).toHaveValue(/^sak_[0-9A-Z]{26}\.[A-Za-z0-9_-]{43}$/);
  const key = await shown.inputValue();
  await noSeriousViolations(page);
  await fitsEveryWidth(page);

  // The API with it: this seller's offer, and a stock change through Commerce.
  const api = coreApi(key);
  const me = await api.GET('/seller-api/v1/me');
  expect(me.data?.orgId).toBe(orgId);
  const offers = await api.GET('/seller-api/v1/offers', { params: { query: {} } });
  expect(offers.response.status, JSON.stringify(offers.error)).toBe(200);
  expect(offers.data!.offers).toEqual([
    expect.objectContaining({
      sku: SKU,
      locationCode: 'SHOP-1',
      stock: expect.objectContaining({ onHand: 25 }),
    }),
  ]);
  const stock = await api.POST('/seller-api/v1/stock', {
    body: { items: [{ sku: SKU, locationCode: 'SHOP-1', onHand: 30 }] },
  });
  expect(stock.data?.results[0]?.outcome).toBe('updated');
  // The key is nobody on Seller Hub's own routes.
  expect(
    (await api.GET('/v1/orgs/{orgId}/offers', { params: { path: { orgId }, query: {} } })).response
      .status,
  ).toBe(401);
  await page.reload();
  await expect(page.getByRole('row', { name: /E2E ERP/ })).toContainText('Working');
  // The stock it sent is the API connector's clean run (offers.md §3.1, TD-08b).
  await expect(page.getByRole('row', { name: /Seller API/ })).toContainText('Working');
  const tally = page.getByRole('row', { name: /Tally stock summary/ });
  await expect(tally).toContainText('Not used yet');

  // A webhook endpoint at the receiver, its secret shown once, and a test send.
  await page.goto('/integrations/webhooks');
  await page.getByLabel('Endpoint URL').fill(`http://127.0.0.1:${RECEIVER_PORT}/hooks`);
  await page.getByRole('button', { name: 'Add the endpoint' }).click();
  const secretField = page.getByLabel('Signing secret');
  await expect(secretField).toHaveValue(/^whsec_/);
  const secret = await secretField.inputValue();
  await page.reload();
  await act(page, 'Send a test', 'webhook_tested');
  const arrived = await eventually('the test webhook', async () =>
    received.find((r) => r.path === '/hooks' && r.headers['webhook-event'] === 'ping'),
  );
  expect(signedBy(secret, arrived)).toBe(true);
  expect(JSON.parse(arrived.body)).toMatchObject({
    type: 'ping',
    id: arrived.headers['webhook-id'],
  });

  // The delivery log shows it delivered.
  await eventually('the delivery logged', async () => {
    await page.goto('/integrations/webhooks');
    const row = page.getByRole('row', { name: /Test/ });
    return (await row.count()) > 0 && (await row.first().textContent())?.includes('Delivered')
      ? true
      : undefined;
  });
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
});
