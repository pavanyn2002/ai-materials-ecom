// R3-01 (docs/design/cities.md §4.4, §8): the city chooser lists where we work and where we are
// coming; choosing a live city keeps it in the header and opens its generated page; a planned
// city's page says it is coming and still takes a lead. Axe finds no serious violation, and
// nothing is wider than a phone.
//
// Needs the local stack with `pnpm db:reset`, whose `seed:cities` adds Hyderabad (live) and
// Chennai (planned) with fake test GSTINs (D30); Bengaluru is the migration's.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { EDITION } from './stack';

/** A city's page sells the services (editions.md §7): not part of the Materials edition. */
const CITY_PAGES = EDITION !== 'materials';

async function accessible(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `page wider than the screen by ${overflow}px`).toBeLessThanOrEqual(0);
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

test('a visitor chooses Hyderabad and lands on its generated page', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: 'Choose your city' }).first().click();
  await expect(page).toHaveURL(/\/cities$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Choose your city');
  const now = page.getByRole('region', { name: 'Where we work' });
  await expect(now.getByRole('heading', { name: 'Bengaluru' })).toBeVisible();
  await expect(now.getByRole('heading', { name: 'Hyderabad' })).toBeVisible();
  const soon = page.getByRole('region', { name: 'Coming soon' });
  await expect(soon.getByRole('heading', { name: 'Chennai' })).toBeVisible();
  // A city coming soon cannot be chosen yet.
  await expect(page.getByRole('button', { name: 'Choose Chennai' })).toHaveCount(0);
  await accessible(page);

  await page.getByRole('button', { name: 'Choose Hyderabad' }).click();
  // Without city pages (Materials) the choice is kept for the buy box and the store's home opens.
  await expect(page).toHaveURL(CITY_PAGES ? /\/hyderabad$/ : /\/$/);
  if (CITY_PAGES) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Home improvement in Hyderabad',
    );
    await expect(page.getByText('We work here')).toBeVisible();
    await expect(page.getByText(/Checked professionals in Hyderabad, Telangana/)).toBeVisible();
    // The header keeps the choice.
    await expect(
      page.getByRole('link', { name: 'Your city: Hyderabad. Choose another city' }).first(),
    ).toBeVisible();
    // The lead form has the city filled in.
    await expect(page.locator('#lead')).toContainText('Hyderabad');
    await accessible(page);
  }

  await page.goto('/cities');
  await expect(page.getByText('Your city: Hyderabad')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose Hyderabad' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose Bengaluru' })).toBeVisible();
  await context.close();
});

test('a planned city’s page says it is coming and takes a lead', async ({ browser }) => {
  test.skip(!CITY_PAGES, 'A city’s page is not part of the Materials edition.');
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  await page.goto('/chennai');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home improvement in Chennai');
  await expect(page.getByText('Coming soon', { exact: true })).toBeVisible();
  await expect(page.getByText(/We are coming to Chennai/)).toBeVisible();
  await expect(page.locator('#lead')).toBeVisible();
  // Not offered to search engines until it launches.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  // No prices or services where we do not work yet.
  await expect(page.getByRole('heading', { name: 'Fixed prices in Chennai' })).toHaveCount(0);
  await accessible(page);
  // A city the registry does not know is not a page.
  const missing = await page.goto('/atlantis');
  expect(missing?.status()).toBe(404);
  await context.close();
});
