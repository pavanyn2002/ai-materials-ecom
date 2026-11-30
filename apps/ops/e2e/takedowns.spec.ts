// Takedown orders (docs/design/intermediary-takedowns.md §8, FG-02). Needs the local stack (see
// playwright.config.ts) with the seed: the admin holds Support's takedowns:manage. Records a court
// order naming a review that is not there (so nothing real is removed), acts on it, replies and
// finds it closed; axe finds no serious violations on the queue, the form or the order.
import { expect, test } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

/** A review id nobody has: removing it records "Not there". */
const missingReview = () => {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const tail = Array.from({ length: 10 }, () => alphabet[Math.floor(Math.random() * 32)]).join('');
  return `rev_01M4T${'0'.repeat(11)}${tail}`;
};

/** Now in India time, as a `datetime-local` field takes it. */
const istNow = () => new Date(Date.now() + 330 * 60_000 - 5 * 60_000).toISOString().slice(0, 16);

test('a court order is recorded, its content acted on, replied to and closed', async ({ page }) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Takedown orders' })
    .click();
  await expect(page.getByRole('heading', { name: 'Takedown orders', level: 1 })).toBeVisible();
  await noSeriousViolations(page);

  await page.getByRole('link', { name: 'Record an order' }).click();
  await expect(page.getByRole('heading', { name: 'Record a takedown order' })).toBeVisible();
  await noSeriousViolations(page);
  const reference = `WP ${Date.now()}/2026`;
  const ref = missingReview();
  await page.getByLabel('Kind').selectOption('court_order');
  await page.getByLabel('From', { exact: true }).fill('High Court of Karnataka');
  await page.getByLabel('Reference').fill(reference);
  await page.getByLabel('Received at (IST)').fill(istNow());
  await page.getByLabel('Name', { exact: true }).fill('Registrar (Judicial)');
  await page.getByLabel('Email or postal address').fill('registrar@court.example');
  await page.getByLabel('Content to remove').fill(`${ref} https://example.test/pros/x#reviews`);
  await page.getByRole('button', { name: 'Record the order' }).click();

  await expect(page).toHaveURL(/\/takedowns\/tdo_[0-9A-Z]{26}\?notice=takedown_recorded/);
  await expect(page.getByText('Order recorded. Its deadline runs')).toBeVisible();
  await expect(page.getByText('Content waiting')).toBeVisible();
  await noSeriousViolations(page);

  await page.getByRole('button', { name: `Remove ${ref}` }).click();
  await expect(page.getByText('Not there', { exact: true })).toBeVisible();
  await expect(page.getByText('Removed, reply to send', { exact: true })).toBeVisible();

  await page.getByLabel('Outcome').selectOption('complied');
  await page
    .getByLabel('The reply as sent')
    .fill(`Nothing named in ${reference} is on the platform any longer.`);
  await page.getByRole('button', { name: 'Record the reply and close' }).click();
  await expect(page.getByText('Reply recorded. The order is closed.')).toBeVisible();
  const trail = page.getByRole('table', { name: 'Audit trail' });
  await expect(trail.getByText('Order recorded')).toBeVisible();
  await expect(trail.getByText('Content not there')).toBeVisible();
  await expect(trail.getByText('Reply recorded')).toBeVisible();
  await noSeriousViolations(page);

  await page.goto('/takedowns?view=closed');
  await expect(page.getByText(reference)).toBeVisible();
});
