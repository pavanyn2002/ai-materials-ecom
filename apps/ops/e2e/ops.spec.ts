// R0-09 Verify: sign in as admin → assign a role → the audit row appears; zero serious axe
// violations on every page; the work queue answers to the keyboard.
import { expect, test } from '@playwright/test';
import { specEdition } from '@platform/kernel/edition-specs';
import { noSeriousViolations, openAmountMismatch, signIn } from './support';

/**
 * A demo business this edition seeds (identity's demo-orgs.ts): the vendor with Projects, else
 * the anchor seller.
 */
const DEMO_BUSINESS =
  specEdition(process.env) === 'materials'
    ? { query: 'Kaveri', name: 'Kaveri Building Supplies' }
    : { query: 'Sharma', name: 'Sharma Interiors' };

test('sign-in page is accessible and explains failures', async ({ page }) => {
  await page.goto('/login?error=not_provisioned');
  // Next.js adds its own role=alert route announcer, so match the message itself.
  await expect(page.getByRole('alert').filter({ hasText: 'not set up for Ops' })).toBeVisible();
  await noSeriousViolations(page);
});

test('an unauthenticated visit goes to sign-in', async ({ page }) => {
  await page.goto('/admin/staff');
  await expect(page).toHaveURL(/\/login$/);
});

test('admin assigns a role and the change shows in the audit log', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Staff and roles' }).click();
  await expect(page.getByRole('heading', { name: 'Staff and roles' })).toBeVisible();
  await noSeriousViolations(page);

  const row = page.getByRole('row').filter({ hasText: 'Sana Support' });
  const finance = row.getByRole('checkbox', { name: 'finance' });
  await finance.setChecked(!(await finance.isChecked()));
  await row.getByRole('button', { name: 'Save roles for Sana Support' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Roles saved' })).toBeVisible();

  await page.getByRole('link', { name: 'Audit log' }).click();
  await page.getByLabel('Action starts with').fill('staff.roles');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page.getByRole('table', { name: 'Audit entries' })).toContainText('staff.roles');
  await noSeriousViolations(page);
});

test('the Finance queue moves with j/k and opens with Enter', async ({ page }) => {
  await openAmountMismatch();
  await openAmountMismatch();
  await signIn(page);
  await page.goto('/queues/reconciliation');
  const rows = page.getByRole('table').getByRole('row');
  await expect(rows.nth(2)).toBeVisible();
  await noSeriousViolations(page);
  await page.keyboard.press('j');
  await expect(rows.nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('k');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Details' })).toBeFocused();
  await expect(page.getByLabel('Selected item')).toContainText('Amount mismatch');
});

test('global search finds a demo business, and configuration is readable', async ({ page }) => {
  await signIn(page);
  // Home redirects to the first module; retry until that page has hydrated.
  await expect(async () => {
    await page.keyboard.press('/');
    await expect(page.getByLabel('Search users and organisations')).toBeFocused({ timeout: 500 });
  }).toPass();
  await page.keyboard.type(DEMO_BUSINESS.query);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('table', { name: 'Matching organisations' })).toContainText(
    DEMO_BUSINESS.name,
  );
  await noSeriousViolations(page);

  await page.getByRole('link', { name: 'Configuration' }).click();
  await expect(page.getByRole('heading', { name: 'Brand' })).toBeVisible();
  await noSeriousViolations(page);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'signed out' })).toBeVisible();
});

test('pages carry a nonce-based CSP and the security headers', async ({ page }) => {
  const response = await page.goto('/login');
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toMatch(
    /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
  );
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['strict-transport-security']).toContain('max-age=31536000');
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/.test(message.text())) violations.push(message.text());
  });
  await signIn(page);
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  expect(violations).toEqual([]);
});
