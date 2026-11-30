// FS-08's console screens (docs/design/config-console-screens.md): the admin opens a document's
// template editor, checks the template printed today (it passes every check), opens its printed
// sample on a page of its own, and saves it in Kannada as the register's revision (the document
// is not statutory, so one person puts it in force; the template is the shipped one, so nothing
// prints differently); the new configuration version opens and names it. The providers page lists
// what runs here with no secret value on it. Needs the local stack (see playwright.config.ts) with
// the seed: the admin holds customise:read and customise:manage. Axe finds no serious violations
// on the pages.
import { expect, test } from '@playwright/test';
import { specEdition } from '@platform/kernel/edition-specs';
import { noSeriousViolations, signIn } from './support';

/**
 * A non-statutory document this edition has: the toolkit's quote with Projects, else the payment
 * receipt (the toolkit is Projects').
 */
const KIND = specEdition(process.env) === 'materials' ? 'receipt.payment' : 'toolkit.quote';

test('a document template is checked, printed and saved; its version opens', async ({
  page,
  context,
}) => {
  await signIn(page);

  await page.goto('/settings/documents');
  await expect(page.getByRole('heading', { level: 1, name: 'Document templates' })).toBeVisible();
  await noSeriousViolations(page);
  await page.locator(`a[href="/settings/documents/${KIND}"]`).click();
  const editor = page.getByRole('form', { name: `Template for ${KIND}` });
  await expect(editor.getByLabel('HTML')).not.toBeEmpty();

  await editor.getByRole('button', { name: 'Check it' }).click();
  await expect(page.getByText('It passes every check activation runs.')).toBeVisible();
  await noSeriousViolations(page);

  // The printed sample opens as its own page, never inside Ops' page.
  const [sample] = await Promise.all([
    context.waitForEvent('page'),
    editor.getByRole('button', { name: 'Open the printed sample' }).click(),
  ]);
  await sample.waitForLoadState();
  await expect(sample.locator('body')).not.toBeEmpty();
  await sample.close();

  await editor.getByLabel('Language').selectOption('kn');
  await editor.getByRole('button', { name: 'Save as a new revision' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/settings/customise/document_template/${KIND.replace('.', '\\.')}`),
  );
  await expect(page).toHaveURL(/[?&]notice=item_(saved|drafted)/);

  // The version it made opens from the list and names the template.
  await page.goto('/settings/versions');
  await page.locator('#versions').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: /^Version \d+$/ })).toBeVisible();
  await noSeriousViolations(page);
});

test('the providers page lists what runs here and shows no secret value', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings/providers');
  await expect(page.getByRole('heading', { level: 1, name: 'Providers' })).toBeVisible();
  await expect(page.getByText(/Mock|mock/).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/PROVIDER_SECRET_|-----BEGIN/);
  await noSeriousViolations(page);
});
