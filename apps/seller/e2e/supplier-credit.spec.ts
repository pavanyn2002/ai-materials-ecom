// TD-17 (docs/design/supplier-credit.md §6): the smoke seller's owner offers credit to its business
// buyers in Seller Hub, opens an account for a business verified by Ops with a limit and days,
// records a payment it received and reverses it with a reason, changes the days, and approves the
// business's request to order above the limit. The business acts through the API. Needs the local
// stack after the smoke run, as seller.spec.ts; the feature's switch is turned on through Ops' API.
// Axe finds no serious violations and the pages fit every width.
import { expect, test, type Page } from '@playwright/test';
import {
  coreApi,
  customerToken,
  fitsEveryWidth,
  identityApi,
  noSeriousViolations,
  staffToken,
} from './stack';

const RUN = Date.now().toString(36).toUpperCase();
const SWITCH = 'commerce.supplier_credit.enabled';

async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run. */
function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** A trade firm verified by Ops, its owner's session made the firm's. */
async function verifiedFirm(token: string) {
  const { pan, gstin } = firmIds();
  const legalName = `E2E Credit Builders ${RUN} Private Limited`;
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
  const approved = await coreApi(await staffToken()).POST(
    '/admin/network/parties/{orgId}/decision',
    { ...at, body: { decision: 'approve', note: 'PAN and GSTIN checked.' } },
  );
  expect(approved.data?.party.status, JSON.stringify(approved.error)).toBe('verified');
  return { orgId, legalName };
}

test.beforeAll(async () => {
  const ops = coreApi(await staffToken());
  const set = await ops.POST('/admin/settings/{key}/values', {
    params: { path: { key: SWITCH } },
    body: { value: true },
  });
  expect(set.response.ok, JSON.stringify(set.error)).toBe(true);
});

test('a supplier offers credit, opens an account, records and reverses a payment and approves an order above the limit @materials', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const seller = await customerToken('seller@example.com');
  await page
    .context()
    .addCookies([
      { name: 'seller_session', value: seller, url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
  const buyerToken = await customerToken(`credit-buyer-${RUN.toLowerCase()}@example.com`);
  const firm = await verifiedFirm(buyerToken);

  // The offer: switched on if it is off (an earlier run may have left it on).
  await page.goto('/credit-accounts');
  await expect(page.getByRole('heading', { level: 1, name: 'Credit accounts' })).toBeVisible();
  await noSeriousViolations(page);
  const offer = page.locator('[data-slot="credit-offer"]');
  if ((await offer.getAttribute('data-offered')) !== 'true') {
    await act(page, 'Offer credit to my business buyers', 'offered');
  }
  await expect(offer).toHaveAttribute('data-offered', 'true');

  // An account for the verified firm: ₹50,000 within 30 days of delivery.
  await page.getByLabel(/business ID/).fill(firm.orgId);
  await page.getByLabel('Limit (₹)').fill('50,000');
  await page.getByLabel('Days to pay').fill('30');
  await act(page, 'Open the account', 'opened');
  await expect(page.getByRole('heading', { level: 1, name: firm.legalName })).toBeVisible();
  await expect(page.getByText('terms not yet accepted')).toBeVisible();
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
  const accountId = new URL(page.url()).pathname.split('/').pop()!;

  // A payment received, kept for the next order, then reversed with a reason.
  await page.getByLabel('Amount received (₹)').fill('1,000');
  await page.getByLabel('Your reference (optional)').fill(`UTR${RUN}`);
  await act(page, 'Record the payment', 'recorded');
  const payments = page.locator('[data-slot="credit-payments"]');
  await expect(payments).toContainText(`₹1,000 received`);
  await expect(payments).toContainText(`UTR${RUN}`);
  await payments.getByLabel('Why it was wrong').fill('Entered against the wrong business.');
  await act(page, /^Reverse/, 'reversed');
  await expect(payments).toContainText('Reversed: Entered against the wrong business.');

  // New days: the business accepts again.
  await page.getByLabel('Days to pay').fill('45');
  await act(page, 'Save', 'changed');
  await expect(page.getByText(/45 days after delivery/)).toBeVisible();

  // The business accepts the terms and asks for ₹60,000 above the limit; the owner approves it.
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
  await noSeriousViolations(page);
  await act(page, 'Approve ₹60,000', 'approved');
  await expect(requests).toContainText('Approved');

  // The list shows the account with its limit and the business.
  await page.goto('/credit-accounts');
  await expect(page.locator('[data-slot="credit-accounts"]')).toContainText(firm.legalName);
  await fitsEveryWidth(page);
});
