// The personal-data breach register (docs/design/dpdp-loose-ends.md §9, FG-07). Needs the local
// stack (see playwright.config.ts) with the seed: the admin holds Ops' privacy:breaches:manage.
// Records a breach, a step, its containment and the three notices (nothing is sent anywhere), then
// closes it and finds it among the closed; axe finds no serious violations on each screen.
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

/** A time in India, as a `datetime-local` field takes it, `minutesAgo` before now. */
const ist = (minutesAgo: number) =>
  new Date(Date.now() + 330 * 60_000 - minutesAgo * 60_000).toISOString().slice(0, 16);

async function recordNotice(
  page: Page,
  notice: string,
  outcome: 'sent' | 'not_owed',
  body: string,
) {
  await page.getByLabel('Notice', { exact: true }).selectOption({ label: notice });
  await page.getByLabel('Outcome').selectOption(outcome);
  await page.getByLabel('Sent or decided at (IST)').fill(ist(5));
  if (outcome === 'sent')
    await page.getByLabel('How it was sent').fill('Email, as counsel advised');
  await page.getByLabel('The text as sent, or the reason').fill(body);
  await page.getByRole('button', { name: 'Record the notice' }).click();
  await expect(page.getByText('Notice recorded with its text.')).toBeVisible();
  // The confirmation stays from the notice before, so wait for this notice's own row: the next
  // form filled before the page settles loses its choices.
  await expect(
    page
      .getByRole('table', { name: 'Notices and their clocks' })
      .getByRole('row')
      .filter({ hasText: notice }),
  ).toContainText(outcome === 'sent' ? 'Sent' : 'Not owed');
}

test('a breach is recorded, its notices recorded with their text, and closed', async ({ page }) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Data breaches' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Personal-data breaches', level: 1 }),
  ).toBeVisible();
  await noSeriousViolations(page);

  await page.getByRole('link', { name: 'Record a breach' }).click();
  await expect(page.getByRole('heading', { name: 'Record a breach' })).toBeVisible();
  await noSeriousViolations(page);
  const title = `Test breach ${Date.now()}`;
  await page.getByLabel('Title').fill(title);
  await page
    .getByLabel('What happened')
    .fill('A test record: a cache served one project page to another account.');
  await page.getByLabel('Became aware at (IST)').fill(ist(60));
  await page.getByLabel('Addresses').check();
  await page.getByLabel('Customers').check();
  await page.getByRole('button', { name: 'Record the breach' }).click();

  await expect(page).toHaveURL(/\/breaches\/pdb_[0-9A-Z]{26}\?notice=breach_recorded/);
  await expect(page.getByText('Breach recorded. Its clocks run')).toBeVisible();
  const clocks = page.getByRole('table', { name: 'Notices and their clocks' });
  await expect(clocks.getByText('Due', { exact: true })).toHaveCount(3);
  await noSeriousViolations(page);

  await page.getByRole('combobox', { name: /^Step/ }).selectOption('contain');
  await page.getByLabel('Taken at (IST)').fill(ist(30));
  await page.getByLabel('What was done').fill('Cache purged and the route closed.');
  await page.getByRole('button', { name: 'Record the step' }).click();
  await expect(page.getByText('Step recorded.')).toBeVisible();
  await page.getByLabel('Contained at (IST)').fill(ist(30));
  await page.getByLabel('People affected (counted)').fill('2');
  await page.getByRole('button', { name: 'Save the facts' }).click();
  await expect(page.getByText('Facts saved.')).toBeVisible();

  await recordNotice(
    page,
    'Intimation to the Data Protection Board',
    'sent',
    `Intimation of ${title}: two customers' addresses shown to another account.`,
  );
  await recordNotice(
    page,
    'Detailed report to the Board',
    'sent',
    `Detailed report on ${title}: cause, timeline, containment and the notices given.`,
  );
  await recordNotice(
    page,
    'Notice to each person affected',
    'not_owed',
    'Counsel: a test record, nobody to tell.',
  );
  await expect(clocks.getByText('Sent', { exact: true })).toHaveCount(2);
  await expect(clocks.getByText('Not owed')).toBeVisible();

  await page.getByLabel('Closing note').fill('Test record closed.');
  await page.getByRole('button', { name: 'Close the breach' }).click();
  await expect(page.getByText('Breach closed.')).toBeVisible();
  const trail = page.getByRole('table', { name: 'Audit trail' });
  await expect(trail.getByText('Breach recorded')).toBeVisible();
  await expect(trail.getByText('Notice recorded')).toHaveCount(3);
  await expect(trail.getByText('Closed', { exact: true })).toBeVisible();
  await noSeriousViolations(page);

  await page.goto('/breaches?view=closed');
  await expect(page.getByText(title)).toBeVisible();
});
