// A business's site details (docs/design/supplier-fulfilment.md F1, a business's site;
// ops-order-operations.md, FS-01): the owner of a trade business opens a site with one of the
// business's addresses, follows the site's "Site details" link from the BOQs page, fills in who
// unloads, the floor, the lift, the largest vehicle and the delivery hours, and saves them; core-api
// keeps them for the business's address. Axe finds no serious violation, and nothing is wider than
// the screen. The business, its address and its site are made through the APIs.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { coreApi, customerSession, identityApi } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const run = Date.now();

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

test('a business’s owner gives a site’s delivery details @materials', async ({ page, context }) => {
  test.setTimeout(180_000);
  const token = await customerSession(context, `site-facts-${run}@example.com`, WEB);
  const firm = `E2E Site Builders ${run}`;
  const people = identityApi(token);
  const created = await people.POST('/v1/orgs', {
    body: { kind: 'trade_buyer', displayName: firm, legalName: firm },
  });
  const orgId = created.data?.id;
  expect(orgId, JSON.stringify(created.error)).toBeTruthy();
  await people.POST('/v1/me/active-org', { body: { orgId: orgId! } });
  const at = { params: { path: { orgId: orgId! } } };
  const address = await people.POST('/v1/orgs/{orgId}/addresses', {
    ...at,
    body: {
      label: 'Whitefield tower',
      line1: 'Plot 14, ITPL Main Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560066',
    },
  });
  const addressId = address.data?.id;
  expect(addressId, JSON.stringify(address.error)).toBeTruthy();
  const api = coreApi(token);
  const site = await api.POST('/v1/orgs/{orgId}/procurement-contexts', {
    ...at,
    body: { name: 'Tower B' },
  });
  expect(site.data, JSON.stringify(site.error)).toBeTruthy();
  const placed = await api.PATCH('/v1/orgs/{orgId}/procurement-contexts/{contextId}', {
    params: { path: { orgId: orgId!, contextId: site.data!.id } },
    body: { siteAddressId: addressId! },
  });
  expect(placed.data, JSON.stringify(placed.error)).toBeTruthy();

  // From the business's sites to the site's details.
  await page.goto(`/account/boqs?for=${orgId}`);
  await page.getByRole('link', { name: 'Site details for Tower B' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Site details for Whitefield tower' }),
  ).toBeVisible();
  await accessible(page);

  await page.getByLabel('Who unloads the goods').selectOption('supplier');
  await page.getByLabel('Floor the goods go to').fill('4');
  await page.getByLabel('Lift').selectOption('goods');
  await page.getByLabel('Largest vehicle that reaches the site').selectOption('pickup_truck');
  await page.getByLabel('Deliveries taken from').fill('08:00');
  await page.getByLabel('Deliveries taken until').fill('18:00');
  await page
    .getByLabel('How to reach the site and where to unload')
    .fill('Gate 2 on the service road; unload beside the tower crane.');
  await page.getByRole('button', { name: 'Save the site details' }).click();
  await expect(page).toHaveURL(/notice=saved/);
  await expect(page.getByText('Site details saved.')).toBeVisible();
  await expect(page.getByLabel('Floor the goods go to')).toHaveValue('4');
  await accessible(page);

  const saved = await api.GET('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', {
    params: { path: { orgId: orgId!, addressId: addressId! } },
  });
  expect(saved.data?.facts).toMatchObject({
    unloadingBy: 'supplier',
    floor: 4,
    lift: 'goods',
    largestVehicle: 'pickup_truck',
    hoursFrom: '08:00',
    hoursTo: '18:00',
  });
});
