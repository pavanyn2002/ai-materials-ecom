// R2-65 Dark theme in Ops (ops-dark-theme.md): the switch in the shell's bar keeps System, Light
// or Dark for this browser; the server writes it on <html>, so the first paint is already right;
// key screens pass axe in both themes, and their surfaces really are dark or light. The repo has
// no screenshot baselines, so a computed-style check stands in for visual regression. Needs the
// local stack (see playwright.config.ts) with the seeded admin; it reads only.
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

type Shown = 'light' | 'dark';

/** The page's surfaces and text read as the theme shown: dark ground and light text, or the reverse. */
async function looks(page: Page, shown: Shown) {
  const [ground, text, bar] = await page.evaluate(() => {
    // Rough lightness 0-1 of a computed colour, whatever syntax the browser serialises it in (the
    // build emits hex with lab() overrides): painted on a canvas and read back as sRGB. NaN for a
    // transparent colour, which has no lightness of its own.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const lightness = (color: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return a === 0 ? NaN : (r! + g! + b!) / 765;
    };
    const body = getComputedStyle(document.body);
    const surface =
      document.querySelector('.shell__bar') ?? document.querySelector('.signin__panel');
    return [
      lightness(body.backgroundColor),
      lightness(body.color),
      surface ? lightness(getComputedStyle(surface).backgroundColor) : NaN,
    ];
  });
  if (shown === 'dark') {
    expect(ground).toBeLessThan(0.3);
    expect(text).toBeGreaterThan(0.8);
    if (!Number.isNaN(bar)) expect(bar).toBeLessThan(0.3);
  } else {
    expect(ground).toBeGreaterThan(0.9);
    expect(text).toBeLessThan(0.3);
    if (!Number.isNaN(bar)) expect(bar).toBeGreaterThan(0.9);
  }
}

async function choose(page: Page, theme: 'System' | 'Light' | 'Dark') {
  const button = page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: theme });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

/** The screens checked: the projects board only with Projects (editions.md §7). */
const KEY_SCREENS = [
  '/',
  '/projects',
  '/support/new',
  '/admin/staff',
  '/admin/pricing',
  '/settings',
].filter((path) => path !== '/projects' || specEdition(process.env) !== 'materials');

/** A list, a detail page when the stack has one, a form, admin pages and Settings, each checked. */
async function keyScreens(page: Page, shown: Shown) {
  for (const path of KEY_SCREENS) {
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    await noSeriousViolations(page);
    await looks(page, shown);
    if (path !== '/projects') continue;
    const first = page.getByRole('main').locator('tbody tr a').first();
    if ((await first.count()) === 0) continue;
    await first.click();
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    await noSeriousViolations(page);
    await looks(page, shown);
  }
}

for (const [label, shown] of [
  ['Light', 'light'],
  ['Dark', 'dark'],
] as const) {
  test(`key Ops screens pass axe in the ${shown} theme`, async ({ page }) => {
    // Seven screens, each with axe, and a project page that grows with what the suites leave.
    test.setTimeout(90_000);
    await signIn(page);
    await choose(page, label);
    await expect(page.locator('html')).toHaveAttribute('data-theme', shown);
    await keyScreens(page, shown);
  });
}

test('the choice is kept for this browser and arrives with the page', async ({ page }) => {
  await signIn(page);
  await choose(page, 'Dark');
  const cookie = (await page.context().cookies()).find((c) => c.name === 'ops_theme');
  expect(cookie?.value).toBe('dark');

  // The server's HTML already carries the theme: no flash of light before scripts run.
  const html = await (await page.request.get('/admin/staff')).text();
  expect(html).toMatch(/<html[^>]*data-theme="dark"/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(
    page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' }),
  ).toHaveAttribute('aria-pressed', 'true');

  // Sign-in is themed too, from the same cookie.
  await page.goto('/login');
  await looks(page, 'dark');
  await noSeriousViolations(page);
});

test('System follows the device', async ({ page }) => {
  await signIn(page);
  await choose(page, 'System');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await looks(page, 'dark');
  await noSeriousViolations(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await looks(page, 'light');
});
