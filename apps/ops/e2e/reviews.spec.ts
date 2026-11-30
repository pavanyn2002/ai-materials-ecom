// Ops' review moderation queue (reviews.md §4, R1-15). Needs the local stack (see
// playwright.config.ts) with the seed: the admin has reviews:moderate. Reviews come from the web
// suite's review run when present; this test reads only, it decides nothing.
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

test('the review queue shows its views, the policy and a pending review’s decisions', async ({
  page,
}) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Reviews' })
    .click();
  await expect(page.getByRole('heading', { name: 'Reviews', level: 1 })).toBeVisible();
  await expect(page.getByText('A low or negative rating is never a reason.')).toBeVisible();
  await expect(page.getByLabel('View', { exact: true }).locator('option')).toHaveText([
    'Pending',
    'Published',
    'Rejected',
  ]);
  await noSeriousViolations(page);

  if ((await page.getByRole('table').locator('tbody tr td').count()) < 2) {
    test.skip(true, 'No pending reviews on this stack yet.');
  }
  const preview = page.getByRole('complementary', { name: 'Selected item' });
  await expect(preview.getByRole('button', { name: 'Publish review' })).toBeVisible();
  await expect(preview.getByLabel('Reason')).toBeVisible();
  await expect(preview.getByLabel('Note to the customer (optional)')).toBeVisible();
  await noSeriousViolations(page);
});
