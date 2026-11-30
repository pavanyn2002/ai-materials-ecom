// The lead inbox (crm.md §3, §5, §11). Needs the local stack (see playwright.config.ts) with the
// seed: the admin holds crm:manage and crm:admin. A walk-in is logged with a fresh number (one
// open lead per number, L1), noted, qualified, moved to contacted then qualified, given a
// follow-up, and counted on the pipeline. The presales admin page is read, not changed.
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

/** A fresh Indian mobile number per run, so the walk-in opens a lead of its own (L1). */
const freshPhone = () => `+9198${String(Date.now()).slice(-8)}`;

/** 11:00 India time two days on, as a datetime-local value: inside the 90-day window. */
function inTwoDays(): string {
  const day = new Date(Date.now() + 2 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  return `${day}T11:00`;
}

const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

async function openModule(page: Page, name: string) {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name, exact: true })
    .click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('a walk-in is logged, worked to qualified, followed up and counted', async ({ page }) => {
  await openModule(page, 'Lead inbox');
  await expect(page.getByRole('navigation', { name: 'Inbox views' }).getByRole('link')).toHaveText([
    'All open',
    'Mine',
    'Overdue first response',
    'Follow-up due',
  ]);
  await noSeriousViolations(page);

  // Log a walk-in: it opens its own lead and lands on it.
  const name = `Walk-in E2E ${Date.now()}`;
  await page.getByLabel('How they reached us', { exact: true }).selectOption('walk_in');
  await page.getByLabel('Phone number', { exact: true }).fill(freshPhone());
  await page.getByLabel('Name (optional)', { exact: true }).fill(name);
  await page.getByLabel('City (optional)', { exact: true }).fill('Bengaluru');
  await page.getByRole('button', { name: 'Log the lead', exact: true }).click();
  await expect(page).toHaveURL(/\/crm\/led_[0-9A-Z]{26}\?notice=lead_logged/);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(notice(page, 'Lead logged.')).toBeVisible();
  await noSeriousViolations(page);

  // A note on the timeline.
  const note = `Wants the kitchen retiled before Diwali (E2E ${Date.now()}).`;
  await page.getByRole('radio', { name: 'Internal note', exact: true }).check();
  await page.getByLabel('What happened', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  await expect(notice(page, 'Note added to the timeline.')).toBeVisible();
  await expect(page.getByText(note, { exact: true })).toBeVisible();

  // The qualification, which Qualified needs (L7).
  await page.getByLabel('Budget', { exact: true }).selectOption('3l_7l');
  await page.getByLabel('Timeline to start', { exact: true }).selectOption('within_1m');
  await page.getByLabel('Property type', { exact: true }).selectOption('apartment');
  await page.getByLabel('Services in scope', { exact: true }).fill('tiling');
  await page
    .getByLabel('Brief', { exact: true })
    .fill('Kitchen and two bathrooms in a 2BHK apartment; vitrified tiles.');
  await page.getByRole('button', { name: 'Save qualification', exact: true }).click();
  await expect(notice(page, 'Qualification saved.')).toBeVisible();

  // New → contacted → qualified.
  const moveTo = page.getByLabel('Move to', { exact: true });
  await moveTo.selectOption('contacted');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(moveTo.locator('option')).toHaveText([
    'Qualified',
    'Consultation booked',
    'Site visit booked',
  ]);
  await expect(page.getByText('New → Contacted', { exact: true })).toBeVisible();
  await moveTo.selectOption('qualified');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(moveTo.locator('option')).toHaveText([
    'Consultation booked',
    'Site visit booked',
    'Quoted',
  ]);
  await expect(page.getByText('Contacted → Qualified', { exact: true })).toBeVisible();
  await expect(notice(page, 'Stage changed.')).toBeVisible();

  // A follow-up two days on.
  await page.getByLabel('Follow up at (India time)', { exact: true }).fill(inTwoDays());
  await page.getByLabel('Note (optional)', { exact: true }).fill('Call after the measurement.');
  await page.getByRole('button', { name: 'Set follow-up', exact: true }).click();
  await expect(notice(page, 'Follow-up set.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear follow-up', exact: true })).toBeVisible();
  await noSeriousViolations(page);

  // Counted at Qualified on the pipeline, which opens the inbox at that stage.
  await page.getByRole('link', { name: '← Lead inbox', exact: true }).click();
  await page.getByRole('link', { name: 'Pipeline', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pipeline', level: 1 })).toBeVisible();
  const qualified = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: 'Qualified', exact: true }) });
  await expect(qualified.getByRole('cell').first()).not.toHaveText('0');
  await noSeriousViolations(page);
  await qualified.getByRole('link', { name: 'Qualified', exact: true }).click();
  await expect(page).toHaveURL(/\/crm\?status=qualified$/);
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
});

test('presales agents and snippets list who answers leads and what they say', async ({ page }) => {
  await openModule(page, 'Presales agents and snippets');
  for (const heading of ['Agents', 'Call scripts and quick replies']) {
    await expect(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Add an agent', level: 2 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add agent', exact: true })).toBeVisible();
  await noSeriousViolations(page);
});
