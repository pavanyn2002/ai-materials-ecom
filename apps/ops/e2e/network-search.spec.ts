// R1-41 Ops operations: the vendors and sellers queue, search and the audit source switch. Needs
// the local stack (see playwright.config.ts) with the seed: the admin holds every permission. These
// tests read only; they decide nothing.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './support';

async function noSeriousViolations(page: Page) {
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

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('the vendors and sellers queue shows its views, filters and a party', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Vendors & sellers' })
    .click();
  await expect(page.getByRole('heading', { name: 'Vendors & sellers', level: 1 })).toBeVisible();
  await expect(page.getByLabel('View', { exact: true }).locator('option')).toHaveText([
    'In review',
    'Verified',
    'Suspended',
    'Rejected',
    'Drafts',
  ]);
  await expect(page.getByLabel('Name, GSTIN or PAN')).toBeVisible();
  await noSeriousViolations(page);

  await page.getByLabel('View', { exact: true }).selectOption({ label: 'Verified' });
  const open = page.getByRole('link', { name: 'Open party' });
  if ((await open.count()) === 0) test.skip(true, 'No verified party on this stack yet.');
  await open.click();
  await expect(page.getByRole('heading', { name: 'Application' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Eligibility' })).toBeVisible();
  await expect(page.getByText(/^••••••/).first()).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Suspend/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Approve/ })).toHaveCount(0);
  await expect(page.getByLabel('Reason')).toBeVisible();
  await noSeriousViolations(page);
});

test('search says how it searches and shows its sections', async ({ page }) => {
  await page.goto('/search?q=zz-no-such-org');
  await expect(page.getByRole('heading', { name: /Results for/, level: 1 })).toBeVisible();
  await expect(page.getByText('People cannot be searched by name yet.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Organisations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vendors and sellers' })).toBeVisible();
  await expect(page.getByText('None found.').first()).toBeVisible();
  await noSeriousViolations(page);

  await page.goto('/search?q=%2B91%2099000%2000001');
  await expect(page.getByText('Looked up as a phone number.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
  await noSeriousViolations(page);
});

test('the audit log reads core-api as well as Identity', async ({ page }) => {
  await page.goto('/audit');
  await expect(page.getByText(/Identity service\./)).toBeVisible();
  await page.getByLabel('Source').selectOption({ label: 'core-api' });
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/source=core/);
  await expect(page.getByText(/core-api\.$/)).toBeVisible();
  await noSeriousViolations(page);
});
