// TF-UI-50 (PRODUCT_PLAN.md §4, Phase F0-UI): Ops' one screen in the gallery, the
// home (scripts/screens.json), captured at 390 and 1440 px with axe
// on each, and the keyboard walk on the console's main pages: a skip link first, then focus that
// moves through the sidebar and the work, is never covered by the header and always shows. Each
// walk Tabs some forty times with two frames between, more than Ops' 30 s default allows.
import { captureScreen, keyboardAudit } from '@brand/site-ui/e2e';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test } from '@playwright/test';
import { noSeriousViolations, signIn } from './support';

test.describe.configure({ timeout: 180_000 });

test('the home at a phone’s and a desk’s width', async ({ page }) => {
  await signIn(page);
  await captureScreen(page, test.info(), 'ops', 'home', {
    check: (shot) => noSeriousViolations(shot),
  });
});

/** The main pages; the projects board only with Projects (editions.md §7). */
const PAGES = ['/', '/projects', '/queues/network', '/admin/cities', '/settings'].filter(
  (path) => path !== '/projects' || specEdition(process.env) !== 'materials',
);

for (const path of PAGES) {
  test(`the keyboard reaches every part of ${path}`, async ({ page }) => {
    await signIn(page);
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    const { problems, visited } = await keyboardAudit(page);
    expect(problems, `keyboard on ${path}; focus went ${visited.join(' → ')}`).toEqual([]);
  });
}
