// The Support desk (support.md §4, R1-43). Needs the local stack (see playwright.config.ts) with the
// seed: the admin holds support:manage. Staff log a ticket from a call for the seed's customer, see
// it on the desk, reply, add an internal note (marked as such), and resolve it with a resolution.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

const seed = JSON.parse(
  readFileSync(new URL('../../../.local/seed.json', import.meta.url), 'utf8'),
) as { customerId: string };

test('the desk logs a ticket, replies, notes and resolves it', async ({ page }) => {
  // Log, reply, note, resolve and find it again: more than 30 s when the gate VM's cores are shared.
  test.setTimeout(90_000);
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Support desk' })
    .click();
  await expect(page.getByRole('heading', { name: 'Support desk', level: 1 })).toBeVisible();
  await expect(page.getByLabel('View', { exact: true }).locator('option')).toHaveText([
    'Due soon',
    'Breached',
    'Grievances',
    'Disputes',
    'Waiting on customer',
    'Resolved',
    'Mine',
  ]);
  await noSeriousViolations(page);

  // Log a call.
  await page.getByRole('link', { name: 'Log a ticket' }).click();
  const subject = `Crew arrived late (${Date.now()})`;
  await page.getByLabel('Kind').selectOption('complaint');
  await page.getByLabel('Channel').selectOption('phone');
  await page.getByLabel('Customer id (optional)').fill(seed.customerId);
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('What they said').fill('The crew came two hours after the slot.');
  await noSeriousViolations(page);
  await page.getByRole('button', { name: 'Log the ticket' }).click();
  await expect(page).toHaveURL(/\/support\/tkt_[0-9A-Z]{26}\?notice=ticket_logged/);
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();
  await expect(page.getByText(/Reply in \d+h/)).toBeVisible();
  await noSeriousViolations(page);

  // A reply, then an internal note, which is marked.
  await page.getByLabel('Message').fill('Sorry about the wait; we have spoken to the crew.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Reply sent to the customer.' }),
  ).toBeVisible();
  await page.getByLabel('Message').fill('Crew lead warned (E2E).');
  await page.getByRole('radio', { name: /Internal note/ }).check();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Internal note added.' })).toBeVisible();
  const note = page
    .locator('[data-slot="ticket-entries"] > li')
    .filter({ hasText: 'Crew lead warned (E2E).' });
  await expect(note.getByText('Internal', { exact: true })).toBeVisible();
  await expect(page.getByText(/Resolve in \d+d/)).toBeVisible();

  // Resolve without words is refused; with them, done.
  await page.getByLabel('Move to').selectOption('resolved');
  await page.getByRole('button', { name: 'Set status' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Say how it was resolved' }),
  ).toBeVisible();
  await page.getByLabel('Move to').selectOption('resolved');
  await page
    .getByLabel('Resolution, sent to the customer (to resolve)')
    .fill('We apologised and credited the visit.');
  await page.getByRole('button', { name: 'Set status' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Resolved.' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Resolution sent to the customer' }),
  ).toBeVisible();
  await noSeriousViolations(page);

  // On the desk under Resolved.
  await page.getByRole('link', { name: '← Support desk' }).click();
  await page.getByLabel('View', { exact: true }).selectOption('resolved');
  await expect(page.getByRole('link', { name: subject })).toBeVisible();
});
