// AI assists (docs/design/ai-gateway.md, ai-assists-ops.md; R2-01, R2-61). Needs the local stack
// with core-api on the mock AI provider (the default locally). An admin sees the assists and
// switches one off and on; on a ticket, the summary appears labelled, a suggested reply fills the
// box, is edited and sent, and the timeline marks it; with the summary switched off the panel says
// so and the desk works as before.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

const seed = JSON.parse(
  readFileSync(new URL('../../../.local/seed.json', import.meta.url), 'utf8'),
) as { customerId: string };

const SUMMARY = 'Support: a summary of a ticket and a next step';

async function openAssists(page: Page) {
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'AI assists', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'AI assists', level: 1 })).toBeVisible();
}

async function setSummary(page: Page, on: boolean) {
  await openAssists(page);
  const row = page.getByRole('row').filter({ hasText: SUMMARY });
  const box = row.getByRole('checkbox', { name: `${SUMMARY}: on` });
  if (on) await box.check();
  else await box.uncheck();
  await row.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Saved. The assist follows it from its next use.' }),
  ).toBeVisible();
  await expect(
    // The status badge, not the checkbox's own label.
    page
      .getByRole('row')
      .filter({ hasText: SUMMARY })
      .locator('[data-slot="badge"]')
      .filter({ hasText: on ? /^On$/ : /^Off$/ }),
  ).toBeVisible();
}

test('admins see the assists and switch one off and on', async ({ page }) => {
  await signIn(page);
  await openAssists(page);
  for (const assist of [
    SUMMARY,
    'Support: a suggested reply to the customer',
    'Lead inbox: a summary of a lead and a next step',
  ]) {
    await expect(page.getByRole('row').filter({ hasText: assist })).toBeVisible();
  }
  await noSeriousViolations(page);
  try {
    await setSummary(page, false);
  } finally {
    // A failure in between must not leave the assist off for the next run.
    await setSummary(page, true);
  }
});

test('a ticket is summarised, and a suggested reply is edited and sent', async ({ page }) => {
  await signIn(page);
  await page.goto('/support/new');
  const subject = `Tiles arrived cracked (${Date.now()})`;
  await page.getByLabel('Kind').selectOption('complaint');
  await page.getByLabel('Channel').selectOption('phone');
  await page.getByLabel('Customer id (optional)').fill(seed.customerId);
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('What they said').fill('Three boxes were cracked on arrival.');
  await page.getByRole('button', { name: 'Log the ticket' }).click();
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();

  // The summary, labelled as a draft.
  await page.getByRole('button', { name: 'Summarise this ticket' }).click();
  const panel = page.getByRole('region', { name: 'Summary' });
  await expect(panel.getByText('Drafted by AI.')).toBeVisible();
  await expect(panel.getByText(subject, { exact: false })).toBeVisible();
  await expect(panel.getByText('Next step', { exact: true })).toBeVisible();
  await noSeriousViolations(page);

  // A suggested reply fills the box; the person edits it and sends it.
  await page.getByRole('button', { name: 'Suggest a reply' }).click();
  const message = page.getByLabel('Message');
  await expect(message).toHaveValue(/Thank you for writing about/);
  await expect(page.getByText('Edit it into your own words before you send it.')).toBeVisible();
  await message.fill('Thank you for telling us. We are replacing the three boxes this week.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Reply sent to the customer.' }),
  ).toBeVisible();
  const reply = page
    .locator('[data-slot="ticket-entries"] > li')
    .filter({ hasText: 'We are replacing the three boxes this week.' });
  await expect(reply.getByText('From an AI draft', { exact: true })).toBeVisible();
  await noSeriousViolations(page);

  // Switched off, the panel says so and the desk carries on.
  const ticketUrl = page.url().split('?')[0]!;
  try {
    await setSummary(page, false);
    await page.goto(ticketUrl);
    await page.getByRole('button', { name: 'Summarise this ticket' }).click();
    await expect(
      page
        .getByRole('region', { name: 'Summary' })
        .getByText(/No draft: this assist is switched off/),
    ).toBeVisible();
  } finally {
    await setSummary(page, true);
  }
});

test('a lead is summarised, labelled as a draft', async ({ page }) => {
  await signIn(page);
  await page.goto('/crm#log');
  const name = `Meera ${Date.now()}`;
  await page.getByLabel('How they reached us', { exact: true }).selectOption('walk_in');
  await page.getByLabel('Phone number', { exact: true }).fill(`9${String(Date.now()).slice(-9)}`);
  await page.getByLabel('Name (optional)', { exact: true }).fill(name);
  await page.getByLabel('City (optional)', { exact: true }).fill('Bengaluru');
  await page.getByRole('button', { name: 'Log the lead', exact: true }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Summarise this lead' }).click();
  const panel = page.getByRole('region', { name: 'Summary' });
  await expect(panel.getByText('Drafted by AI.')).toBeVisible();
  await expect(panel.getByText('Next step', { exact: true })).toBeVisible();
  await noSeriousViolations(page);
});
