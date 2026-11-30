// FG-23's verify (docs/design/off-platform-purchases.md §8): the owner of a trade business, on the
// screens, adds an outside supplier, drafts an order to it for a site, asks for approval under the
// business's policy, approves it, issues it, records the goods that arrived, records and confirms
// the supplier's invoice from an uploaded PDF, sees the match, and records the payment with its
// UTR. Axe finds no serious violation on each page, and nothing is wider than the screen. The
// business, its site and its approval policy (owners approve, self-approval allowed: the owner is
// the business's only member here) are made through the APIs.
//
// Needs the local stack after the smoke run (global setup).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { coreApi, customerSession, identityApi } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const run = Date.now();
/** A small PDF Media takes by its first bytes. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
/** A GSTIN of Karnataka with its check character. */
const GSTIN = '29AAPFU0939F1ZR';

async function accessible(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `page wider than the screen by ${overflow}px`).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/** A day in India's calendar, today. */
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
/** Now in India's clock, as a datetime-local field takes it. */
const nowLocal = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);

/** A trade business its signed-in owner runs, made the session's, with one open site. */
async function business(context: BrowserContext) {
  const token = await customerSession(context, `outside-${run}@example.com`, WEB);
  const firm = `E2E outside ${run}`;
  const people = identityApi(token);
  const created = await people.POST('/v1/orgs', {
    body: { kind: 'trade_buyer', displayName: firm, legalName: firm },
  });
  const orgId = created.data?.id;
  expect(orgId, JSON.stringify(created.error)).toBeTruthy();
  await people.POST('/v1/me/active-org', { body: { orgId: orgId! } });
  const api = coreApi(token);
  const site = await api.POST('/v1/orgs/{orgId}/procurement-contexts', {
    params: { path: { orgId: orgId! } },
    body: { name: 'Villa E' } as never,
  });
  expect(site.response.status, JSON.stringify(site.error)).toBe(201);
  // TD-05: every purchase asks for approval; the owner may approve their own (only member).
  const policy = await api.GET('/v1/orgs/{orgId}/purchase-policy', {
    params: { path: { orgId: orgId! } },
  });
  const saved = await api.PUT('/v1/orgs/{orgId}/purchase-policy', {
    params: { path: { orgId: orgId! } },
    body: {
      enabled: true,
      approvalFromPaise: '0',
      selfApproval: true,
      priceToleranceBps: 0,
      approvers: [],
      version: policy.data!.version,
    } as never,
  });
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  return { token, orgId: orgId! };
}

test('supplier, order, approval, receipt, invoice, match and payment @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const { orgId } = await business(context);

  // The supplier.
  await page.goto(`/account/purchases?for=${orgId}`);
  await page.getByRole('link', { name: 'Outside purchases', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Outside purchases' })).toBeVisible();
  await expect(page.getByText('No outside order yet.')).toBeVisible();
  await accessible(page);
  const add = page.getByRole('form', { name: 'Add a supplier' });
  await add.getByLabel('Name').fill('Sri Ganesh Cement Agencies');
  await add.getByLabel('GSTIN (optional)').fill(GSTIN);
  await add.getByLabel('City').fill('Bengaluru');
  await add.getByRole('combobox', { name: /^State/ }).selectOption('29');
  await add.getByRole('button', { name: 'Add the supplier' }).click();
  await expect(page).toHaveURL(/notice=supplier_added/);
  await expect(page.getByText(`GSTIN ${GSTIN}`)).toBeVisible();

  // The order, as a draft.
  const draft = page.getByRole('region', { name: 'A new outside order' });
  const line = draft.getByRole('group', { name: 'Line 1', exact: true });
  await line.getByLabel('Item').fill('OPC 53 cement');
  await line.getByRole('combobox', { name: /^Unit/ }).selectOption('BAG');
  await line.getByLabel('Quantity').fill('100');
  await line.getByLabel('Rate (₹ a unit)').fill('380');
  await line.getByLabel('GST %').fill('28');
  await draft.getByRole('button', { name: 'Save the draft' }).click();
  await expect(page).toHaveURL(/notice=drafted/);
  await expect(page.getByRole('heading', { level: 1, name: 'Draft outside order' })).toBeVisible();
  // The total shows in the lines table and the summary beside it.
  await expect(page.getByRole('definition').filter({ hasText: '₹48,640' })).toBeVisible();
  await accessible(page);

  // Approval under the policy, then the issue.
  await page.getByRole('button', { name: 'Issue the order' }).click();
  await expect(page).toHaveURL(/error=PURCHASE_APPROVAL_REQUIRED/);
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page).toHaveURL(/notice=asked/);
  const orderUrl = page.url().replace(/[?&]notice=asked/, '');
  await page.goto(`/account/purchases/approvals?for=${orgId}`);
  await page
    .getByRole('link')
    .filter({ hasText: /Open|View/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Approve this purchase' }).click();
  // Straight back to the order: going back twice and reloading raced the history.
  await expect(page).toHaveURL(/notice=approval_approved/);
  await page.goto(orderUrl);
  await page.getByRole('button', { name: 'Issue the order' }).click();
  await expect(page).toHaveURL(/notice=issued/);
  await expect(page.getByRole('heading', { level: 1, name: /^OPO\/\d{4}\/00001$/ })).toBeVisible();

  // What arrived.
  const receive = page.getByRole('region', { name: 'Record what arrived' });
  await receive.getByLabel('Arrived at').fill(nowLocal());
  await receive.getByLabel('On the note').fill('100');
  await receive.getByLabel('Counted').fill('100');
  await receive.getByLabel('Damaged').fill('2');
  await receive.getByRole('button', { name: 'Record the receipt' }).click();
  await expect(page).toHaveURL(/notice=received/);
  await expect(page.getByRole('row', { name: /OPC 53 cement/ })).toContainText('98');
  await accessible(page);

  // The supplier's invoice, recorded from its PDF and confirmed.
  const invoices = page.getByRole('region', { name: 'The supplier’s invoices' });
  await invoices
    .getByLabel('The document (PDF or photo, up to 10 MB)')
    .setInputFiles({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer: PDF });
  await invoices.getByLabel('Number', { exact: true }).fill('GCA/1123');
  await invoices.getByLabel('Date', { exact: true }).fill(today());
  await invoices.getByLabel('Supplier’s GSTIN').fill(GSTIN);
  const billed = invoices.getByRole('group').filter({ hasText: 'OPC 53 cement' }).first();
  await billed.getByLabel('Quantity').fill('98');
  await billed.getByLabel('Value before GST (₹)').fill('37240');
  await billed.getByLabel('GST rate (%)').fill('28');
  await billed.getByLabel('GST (₹)', { exact: true }).fill('10427.20');
  await invoices.getByLabel('Total (₹)').fill('47667.20');
  await invoices
    .getByLabel('I checked every figure against the document', { exact: false })
    .check();
  await invoices.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/documents=confirmed/);

  // The match: ordered, received and invoiced agree.
  const match = page.getByRole('region', { name: 'Order, receipt and invoice' });
  await expect(match).toContainText('Matched');

  // The payment, recorded with its UTR.
  const payments = page.getByRole('region', { name: 'Payments' });
  await payments.getByLabel('Amount paid (₹)').fill('47667.20');
  await payments.getByLabel('How it was paid').selectOption('neft');
  await payments.getByLabel('UTR or cheque number').fill('HDFCN52026112700001');
  await payments.getByRole('button', { name: 'Record the payment' }).click();
  await expect(page).toHaveURL(/notice=paid/);
  await expect(payments).toContainText('still owed ₹0');
  await accessible(page);

  // The site's stock holds what was accepted.
  await page.goto(`/account/purchases/stock?for=${orgId}`);
  await expect(page.getByText('98 in store', { exact: false })).toBeVisible();
});
