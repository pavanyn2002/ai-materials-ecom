// R1-42 Verify (ops-finance.md §8): Finance clears a reconciliation break from the screen and the
// clearing is audited in Payments (F2); a manual entry's lines must balance, and the person who
// proposed it sees it waiting for someone else, with no way to approve it (F1); every Finance
// screen has zero serious axe violations.
import { expect, test } from '@playwright/test';
import { noSeriousViolations, openAmountMismatch, signIn } from './support';

const itemsIn = async (caption: string | null) => Number(/(\d+) items/.exec(caption ?? '')?.[1]);

test('Finance explains a reconciliation break from the screen, and it is audited', async ({
  page,
}) => {
  // Several screens and axe runs: past the 30 s default on a gate VM shared by four gates.
  test.setTimeout(90_000);
  await openAmountMismatch();
  await signIn(page);
  await page.goto('/queues/reconciliation');
  await expect(page.getByRole('heading', { name: 'Latest runs' })).toBeVisible();
  await noSeriousViolations(page);
  const caption = page.locator('caption').filter({ hasText: 'Reconciliation breaks:' });
  const before = await itemsIn(await caption.textContent());
  expect(before).toBeGreaterThan(0);

  // The oldest open break is selected first.
  const preview = page.getByLabel('Selected item');
  await preview.getByLabel('Explanation').fill('Customer paid short; Support agreed the balance.');
  await preview.getByRole('button', { name: 'Clear break' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Break cleared' })).toBeVisible();
  await expect(caption).toContainText(`${before - 1} items`);

  await page.goto('/audit?source=payments&action=reconciliation_break.explain');
  await expect(page.getByRole('table', { name: 'Audit entries' })).toContainText(
    'reconciliation_break.explain',
  );
  await noSeriousViolations(page);
});

test('a manual entry must balance, and its proposer cannot approve it', async ({ page }) => {
  const description = `E2E adjustment ${Date.now()}`;
  await signIn(page);
  await page.goto('/finance/entries');
  await expect(page.getByRole('heading', { name: 'Propose an entry' })).toBeVisible();
  await noSeriousViolations(page);

  const form = page.locator('#propose');
  await form.getByLabel('Kind').selectOption('adjustment');
  await form.getByLabel('Description').fill(description);
  await form.getByLabel('Line 1 account').selectOption('pa_fees_expense');
  await form.getByLabel('Line 1 debit').fill('10');
  await form.getByLabel('Line 2 account').selectOption('platform_bank');
  await form.getByLabel('Line 2 credit').fill('9.99');
  await form.getByRole('button', { name: 'Propose entry' }).click();
  await expect(form.getByRole('alert')).toContainText('add up to the same amount');

  await form.getByLabel('Line 2 credit').fill('10');
  await form.getByRole('button', { name: 'Propose entry' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Entry proposed' })).toBeVisible();

  await page.getByRole('link', { name: 'Approvals', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await noSeriousViolations(page);
  await page.getByRole('row').filter({ hasText: description }).click();
  const preview = page.getByLabel('Selected item');
  await expect(preview).toContainText(description);
  await expect(preview).toContainText('Waiting for another person');
  await expect(preview.getByRole('button', { name: 'Approve' })).toHaveCount(0);
});

test('the Finance screens are accessible', async ({ page }) => {
  // Several screens and axe runs: past the 30 s default on a gate VM shared by four gates.
  test.setTimeout(90_000);
  await signIn(page);
  for (const [path, heading] of [
    ['/finance/holds', 'Holds'],
    ['/finance/payouts', 'Payouts'],
    ['/finance/tax', 'Tax returns'],
    ['/finance/export', 'Ledger export'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await noSeriousViolations(page);
  }
});

test('the ledger export refuses a period longer than a year', async ({ page }) => {
  await signIn(page);
  await page.goto('/finance/export');
  await page.getByLabel('From', { exact: true }).fill('2025-01-01');
  await page.getByLabel('To', { exact: true }).fill('2026-06-30');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'no more than a year' })).toBeVisible();
});
