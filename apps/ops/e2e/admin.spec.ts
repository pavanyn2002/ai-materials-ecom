// R1-41 Admin (ops-operations.md §5): fees and commission, rate cards, platform templates and
// SLAs (the settings tagged sla, configuration.md §10 S3). Needs the local stack (see playwright.config.ts) with the seed: the admin holds
// pricing:manage, templates:manage and templates:publish. These tests read and preview only, but
// for one volume rule (trade-extras.md E5) with a spend no business reaches, so nobody moves tier;
// they publish nothing.
import AxeBuilder from '@axe-core/playwright';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './support';

/**
 * The edition of this run (editions.md §7): trade tiers and delivery claims are the shop's, rate
 * cards Projects'.
 */
const EDITION = specEdition(process.env);
const HAS_TRADE_TIERS = EDITION !== 'projects';
const HAS_DELIVERY_CLAIMS = EDITION !== 'projects';
const HAS_RATE_CARDS = EDITION !== 'materials';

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

async function openAdmin(page: Page, name: string) {
  await signIn(page);
  await page.getByRole('navigation', { name: 'Ops modules' }).getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('fees and commission list each version and preview a cost', async ({ page }) => {
  await openAdmin(page, 'Fees and commission');
  const sections = ['Commission and platform fee', 'GST rates by HSN or SAC'];
  for (const name of HAS_TRADE_TIERS ? [...sections, 'Trade tiers'] : sections) {
    // Exact: "Trade tiers" is also the start of "Trade tiers by volume".
    await expect(page.getByRole('heading', { name, level: 2, exact: true })).toBeVisible();
  }
  // A rule is previewed before it is added (adaptability.md §10.2, A6), from its dialog (TF-UI-31).
  await page.locator('#rules').getByRole('link', { name: 'Add a commission or fee' }).click();
  const newRule = page.getByRole('dialog', { name: 'New commission or platform fee version' });
  await expect(newRule.getByRole('button', { name: 'Preview this version' })).toBeVisible();
  await noSeriousViolations(page);
  await newRule.getByRole('link', { name: 'Cancel' }).click();
  await expect(newRule).toHaveCount(0);

  const preview = page.locator('#preview');
  await preview.getByLabel('SAC code of the service').fill('995411');
  await preview.getByLabel('Line amounts, rupees excluding GST').fill('100000.005');
  await preview.getByRole('button', { name: 'Work it out' }).click();
  await expect(preview.getByRole('alert')).toContainText('Not worked out.');

  await preview.getByLabel('Line amounts, rupees excluding GST').fill('100000');
  await preview.getByRole('button', { name: 'Work it out' }).click();
  // Priced, or refused in words when this stack has no default commission or SAC rate yet.
  await expect(preview.getByRole('status').or(preview.getByRole('alert'))).toBeVisible();
  await noSeriousViolations(page);
});

test('a trade tier by volume is added and listed in force', async ({ page }) => {
  test.skip(!HAS_TRADE_TIERS, 'Trade tiers are not part of the Projects edition.');
  await openAdmin(page, 'Fees and commission');
  const rules = page.locator('#volume-rules');
  await expect(
    rules.getByRole('heading', { name: 'Trade tiers by volume', level: 2 }),
  ).toBeVisible();
  // Added in its dialog (TF-UI-31). Exact: the card itself is labelled "Trade tiers by volume".
  await rules.getByRole('link', { name: 'Add a volume rule' }).click();
  const dialog = page.getByRole('dialog', { name: 'New trade tier by volume' });
  await expect(dialog).toBeVisible();
  const tier = dialog.getByLabel('Tier', { exact: true });
  if ((await tier.count()) === 0)
    test.skip(true, 'No trade tiers on this stack to add a rule for.');
  const name = await tier.inputValue();
  await dialog.getByLabel('90-day spend at least, rupees').fill('99,99,99,999');
  await dialog.getByRole('button', { name: 'Add this rule' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'New volume rule added.' }),
  ).toBeVisible();
  await expect(
    page
      .locator('#volume-rules')
      .getByRole('row', { name: new RegExp(`${name}.*₹99,99,99,999`) })
      .first(),
  ).toContainText('In force');
  await noSeriousViolations(page);
});

test('rate cards list the platform cards and look up a rate', async ({ page }) => {
  test.skip(!HAS_RATE_CARDS, 'Rate cards are not part of the Materials edition.');
  await openAdmin(page, 'Rate cards');
  await expect(page.getByRole('heading', { name: 'Which rate applies' })).toBeVisible();
  // A new card is made in a dialog the URL opens (TF-UI-31).
  await page.getByRole('link', { name: 'New card' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Create card' })).toBeVisible();
  await noSeriousViolations(page);
});

test('a platform template shows its versions, checks the draft JSON and previews', async ({
  page,
}) => {
  await openAdmin(page, 'Platform templates');
  await noSeriousViolations(page);
  const first = page.getByRole('table').locator('tbody tr a').first();
  if ((await first.count()) === 0) test.skip(true, 'No platform templates on this stack.');
  await first.click();
  await expect(page.getByRole('heading', { name: 'Versions' })).toBeVisible();

  const content = page.getByLabel('Content', { exact: true });
  const original = await content.inputValue();
  await content.fill('{ "broken": ');
  await expect(page.getByText(/^Content is not valid JSON/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await content.fill(original);
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeEnabled();

  await page.getByRole('button', { name: 'Render preview' }).click();
  // Empty variables either render or are refused with what is missing, in words.
  await expect(
    page.getByRole('figure', { name: 'Rendered preview' }).or(page.getByText('Not done.')),
  ).toBeVisible();
  await noSeriousViolations(page);
});

test('SLAs show each limit and the setting behind it', async ({ page }) => {
  await openAdmin(page, 'SLAs');
  const crm = page.getByRole('row', { name: /Lead response: First response within/ });
  await expect(crm).toContainText('15 minutes');
  await expect(crm).toContainText('crm.leads.first_response_minutes');
  // The claims window is the shop's (commerce settings): absent from the Projects tree.
  if (HAS_DELIVERY_CLAIMS) {
    await expect(page.getByRole('row', { name: /Claims: Damage reported within/ })).toContainText(
      '48 hours',
    );
  }
  await noSeriousViolations(page);
});
