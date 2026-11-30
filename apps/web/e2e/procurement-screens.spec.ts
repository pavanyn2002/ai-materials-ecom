// FS-02's verify (docs/design/procurement-screens.md): the owner of a trade business, on the
// screens alone, adds, edits and archives one of the business's addresses (TD-01/TD-04); records a
// dealer's quotation from an uploaded PDF, confirms it and withdraws it (TD-15); withdraws a
// specification request (TD-10); and proposes an agreement's next version from the latest one's
// terms (TD-27). Axe finds no serious violation on each page, and nothing is wider than the screen.
// The business, the specification request, the supplier's link and the first agreement are made
// through the APIs.
//
// Not driven here: an invoice against a purchase order and a receipt's correction need a business
// order delivered to its site, and an RFQ's approval needs a business RFQ with bids and an approval
// policy; their actions and screens are covered by the app tests (procurement-actions.test.ts,
// procurement-screens.test.tsx, rfqs.test.tsx) and core-api's route tests.
//
// Needs the local stack after the smoke run (global setup): the first smoke seller and its offers,
// and an active product in the catalogue.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { cachedSellerToken, coreApi, customerSession, identityApi, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const run = Date.now();
/** A small PDF Media takes by its first bytes. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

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

/** A day in India's calendar, `days` from today. */
const dayFromToday = (days: number) =>
  new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

/** A trade business its signed-in owner runs, made the session's. */
async function business(context: BrowserContext, who: string) {
  const token = await customerSession(context, `${who}-${run}@example.com`, WEB);
  const firm = `E2E ${who} ${run}`;
  const people = identityApi(token);
  const created = await people.POST('/v1/orgs', {
    body: { kind: 'trade_buyer', displayName: firm, legalName: firm },
  });
  const orgId = created.data?.id;
  expect(orgId, JSON.stringify(created.error)).toBeTruthy();
  await people.POST('/v1/me/active-org', { body: { orgId: orgId! } });
  return { token, orgId: orgId! };
}

test('a business’s owner adds, edits and archives an address @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const { orgId } = await business(context, 'addresses');

  await page.goto(`/account/purchases?for=${orgId}`);
  await page.getByRole('link', { name: 'Addresses', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Addresses' })).toBeVisible();
  await expect(page.getByText('No addresses yet.')).toBeVisible();
  await accessible(page);

  const add = page.getByRole('region', { name: 'Add an address' });
  await add.getByLabel('Name for this address').fill('Whitefield tower');
  await add.getByLabel('Address', { exact: true }).fill('Plot 14, ITPL Main Road');
  await add.getByLabel('City').fill('Bengaluru');
  await add.getByLabel('PIN code').fill('560066');
  await add.getByLabel('Who takes the goods').fill('Ravi Kumar');
  await add.getByLabel('Their mobile number').fill('9845012345');
  await add.getByRole('button', { name: 'Add the address' }).click();
  await expect(page).toHaveURL(/notice=added/);
  await expect(page.getByText('Address added.')).toBeVisible();

  const item = page.getByRole('listitem').filter({ hasText: 'Plot 14, ITPL Main Road' });
  await item.locator('summary').click();
  await item.getByLabel('Name for this address').fill('Tower B site');
  await item.getByRole('button', { name: 'Save the address' }).click();
  await expect(page).toHaveURL(/notice=saved/);
  await expect(page.getByText('Address saved.')).toBeVisible();
  // The name also sits, screen-reader only, in its row's button names: take the visible heading.
  await expect(page.getByRole('paragraph').filter({ hasText: /^Tower B site$/ })).toBeVisible();
  await accessible(page);

  await page.getByRole('button', { name: 'Archive Tower B site' }).click();
  await expect(page).toHaveURL(/notice=archived/);
  await expect(page.getByText('No addresses yet.')).toBeVisible();
});

test('a business records a dealer’s quotation, confirms it and withdraws it @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const { token, orgId } = await business(context, 'quotations');

  await page.goto(`/account/purchases?for=${orgId}`);
  await page.getByRole('link', { name: 'Quotations', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Quotations' })).toBeVisible();
  await expect(page.getByText('No quotations recorded yet.')).toBeVisible();

  await page
    .getByLabel('The document (PDF or photo, up to 10 MB)')
    .setInputFiles({ name: 'quotation.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByRole('button', { name: 'Read it for me' })).toBeVisible();
  await page.getByLabel('Number', { exact: true }).fill('Q-118');
  await page.getByLabel('Date', { exact: true }).fill(dayFromToday(-2));
  await page.getByLabel('Valid until (if it says)').fill(dayFromToday(28));
  await page.getByLabel('Supplier’s name').fill('Sri Ganesh Tiles');
  const line = page.getByRole('group', { name: 'Line 1', exact: true });
  await line.getByLabel('What it is').fill('Vitrified tile 600x600');
  await line.getByLabel('Quantity').fill('120');
  await line.getByLabel('Unit').fill('boxes');
  await line.getByLabel('Value before GST (₹)').fill('60000');
  await line.getByLabel('GST rate (%)').fill('18');
  await line.getByLabel('GST (₹)', { exact: true }).fill('10800');
  await page.getByLabel('Total (₹)').fill('70800');
  await accessible(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/documents=recorded/);
  await expect(page.getByText('Saved as a draft.', { exact: false })).toBeVisible();
  const quote = page.getByRole('listitem').filter({ hasText: 'Q-118' });
  await expect(quote).toContainText('Sri Ganesh Tiles');
  await expect(quote).toContainText('₹70,800');
  await expect(quote).toContainText('Draft, not counted yet');

  await quote.getByLabel('I checked every figure against the document').check();
  await quote.getByRole('button', { name: 'Confirm Q-118' }).click();
  await expect(page).toHaveURL(/documents=confirmed/);
  await expect(quote).toContainText('Confirmed');
  await accessible(page);

  await quote.getByText('Withdraw Q-118').click();
  await quote.getByLabel('Why it is withdrawn').fill('The dealer sent a revised quotation');
  await quote.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page).toHaveURL(/documents=withdrawn/);
  await expect(quote).toContainText('Withdrawn: The dealer sent a revised quotation');

  const kept = await coreApi(token).GET('/v1/orgs/{orgId}/quotations', {
    params: { path: { orgId } },
  });
  expect(kept.data?.quotations[0]).toMatchObject({
    kind: 'quotation',
    number: 'Q-118',
    status: 'withdrawn',
    totalPaise: '7080000',
  });
});

test('a purchaser withdraws a specification request @materials', async ({ page, context }) => {
  test.setTimeout(180_000);
  const { token, orgId } = await business(context, 'specs');
  const ops = coreApi(await staffToken());
  const listed = await ops.GET('/admin/catalogue/products', {
    params: { query: { status: 'active' } },
  });
  const productId = listed.data?.products.find((p) => p.variantCount > 0)?.id;
  expect(productId, 'an active product from the smoke run').toBeTruthy();
  const product = await ops.GET('/admin/catalogue/products/{id}', {
    params: { path: { id: productId! } },
  });
  const variantId = product.data?.product.variants[0]?.id;
  expect(variantId).toBeTruthy();
  const asked = await coreApi(token).POST('/v1/orgs/{orgId}/spec-approvals', {
    params: { path: { orgId } },
    body: {
      variantId: variantId!,
      specRevision: 'R2',
      specification: 'Glossy finish, shade 21, from one batch',
    },
  });
  expect(asked.data, JSON.stringify(asked.error)).toBeTruthy();

  await page.goto(`/account/purchases/specs?for=${orgId}`);
  const request = page.getByRole('region', { name: /^Revision R2/ });
  await expect(request).toContainText('Waiting for a decision');
  await accessible(page);
  await request.getByRole('button', { name: 'Withdraw the request' }).click();
  await expect(page).toHaveURL(/spec=withdrawn/);
  await expect(page.getByText('The request was withdrawn.')).toBeVisible();
  await expect(page.getByRole('region', { name: /^Revision R2/ })).toContainText('Withdrawn');
});

test('a business proposes an agreement’s next version from the latest one @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const { token, orgId } = await business(context, 'agreements');
  const api = coreApi(token);
  const at = { params: { path: { orgId } } };
  const invited = await api.POST('/v1/orgs/{orgId}/suppliers', {
    ...at,
    body: { label: 'Smoke seller' },
  });
  expect(invited.data?.code, JSON.stringify(invited.error)).toBeTruthy();
  const seller = await cachedSellerToken();
  const sellerOrgId = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const joined = await coreApi(seller).POST('/v1/orgs/{orgId}/buyer-links/accept', {
    params: { path: { orgId: sellerOrgId } },
    body: { code: invited.data!.code! },
  });
  expect(joined.data, JSON.stringify(joined.error)).toBeTruthy();
  const offers = await coreApi(seller).GET('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId: sellerOrgId } },
  });
  const offerId = offers.data?.offers[0]?.id;
  expect(offerId, 'an offer of the smoke seller').toBeTruthy();
  const proposed = await api.POST('/v1/orgs/{orgId}/rate-agreements', {
    ...at,
    body: {
      supplierLinkId: invited.data!.id,
      name: `Tiles ${run}`,
      terms: {
        validFrom: dayFromToday(0),
        validUntil: dayFromToday(60),
        contextIds: null,
        lines: [
          {
            lineNo: 1,
            kind: 'offer',
            offerId: offerId!,
            unitPricePaise: '90000',
            minQuantity: 10,
            maxQuantity: null,
          },
        ],
        valueCeilingPaise: null,
        minOrderPaise: null,
        paymentTerms: '30 days',
        note: null,
      },
    },
  });
  const agreementId = proposed.data?.id;
  expect(agreementId, JSON.stringify(proposed.error)).toBeTruthy();

  await page.goto(`/account/purchases/agreements/${agreementId}?for=${orgId}`);
  const next = page.getByRole('region', { name: 'Propose a new version' });
  const first = next.getByRole('group', { name: 'Line 1', exact: true });
  await expect(first.getByLabel('Offer code')).toHaveValue(offerId!);
  await expect(first.getByLabel('Price per unit, rupees')).toHaveValue('900');
  await expect(next.getByLabel('Payment terms')).toHaveValue('30 days');
  await accessible(page);
  await first.getByLabel('Price per unit, rupees').fill('875');
  await next.getByRole('button', { name: 'Propose this version' }).click();
  await expect(page).toHaveURL(/notice=versioned/);
  await expect(page.getByText('New version proposed. The supplier confirms it.')).toBeVisible();

  const read = await api.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}', {
    params: { path: { orgId, agreementId: agreementId! } },
  });
  expect(read.data?.latestVersion).toBe(2);
  const latest = read.data?.versions.find((v) => v.version === 2);
  expect(latest?.terms.lines[0]).toMatchObject({ offerId, unitPricePaise: '87500' });
  expect(latest?.terms.paymentTerms).toBe('30 days');
});
