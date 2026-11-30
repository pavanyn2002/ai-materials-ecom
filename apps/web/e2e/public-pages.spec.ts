// TF-UI-10: the public pages in the site's look. The home page's service search narrows /services
// on the server; About us counts only what core-api says; the EMI calculator shows the banks'
// plans for an amount (or says there are none) and refuses an amount out of range. Each page has
// no serious accessibility violation and is no wider than the screen. In one product (editions.md
// §7) the home shows only that product's parts: the service search with Projects, the shop with
// Materials.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { EDITION } from './stack';

const HAS_PROJECTS = EDITION !== 'materials';
const HAS_SHOP = EDITION !== 'projects';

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

test('the home page searches services, and /services says when nothing matches', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (HAS_PROJECTS) {
    await expect(page.getByRole('heading', { name: 'How the money works' })).toBeVisible();
  }
  // TB-02's pillars lead into flows that already exist.
  const offer = page.getByRole('region', { name: 'Everything a home project needs, in one place' });
  if (HAS_PROJECTS) {
    await expect(offer.getByRole('link', { name: 'Find a professional' })).toHaveAttribute(
      'href',
      '/pros',
    );
  }
  if (HAS_SHOP) {
    await expect(offer.getByRole('link', { name: 'Shop materials' })).toHaveAttribute(
      'href',
      '/products',
    );
  }
  await accessible(page);
  // The service search and /services are Projects' (editions.md §4.4).
  if (!HAS_PROJECTS) return;

  const search = page.getByRole('main').getByRole('search');
  await search.getByRole('searchbox', { name: 'Search services' }).fill('zzqx');
  await search.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/services\?q=zzqx$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The work we take on');
  await expect(page.getByText(/No service matches “zzqx” yet/)).toBeVisible();
  await page.getByRole('link', { name: 'Show every service' }).click();
  await expect(page).toHaveURL(/\/services$/);
  await accessible(page);
});

test('About us names the company and counts nothing it cannot read', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Home and building work, run the way it should be',
  );
  const facts = page.getByRole('list', { name: 'In numbers' });
  await expect(facts.getByText('Every milestone held until you approve it')).toBeVisible();
  await expect(page.getByText(/^CIN U\d/)).toBeVisible();
  await accessible(page);
});

test('the EMI calculator shows the banks’ plans for an amount, or refuses one out of range', async ({
  page,
}) => {
  await page.goto('/calculator');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('EMI calculator');
  await page.getByLabel('Amount in rupees').fill('50000');
  await page.getByRole('button', { name: 'Show the plans' }).click();
  await expect(page).toHaveURL(/\/calculator\?amount=50000$/);
  await expect(page.getByRole('heading', { name: 'Plans for ₹50,000' })).toBeVisible();
  await expect(
    page.getByRole('table').or(page.getByText(/No plan is offered for ₹50,000/)),
  ).toBeVisible();
  await accessible(page);

  await page.goto('/calculator?amount=12');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Enter an amount between ₹1,000 and',
  );
  await expect(page.getByRole('heading', { name: /^Plans for/ })).toHaveCount(0);
});
