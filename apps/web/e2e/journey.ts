// Steps the customer journeys share (project-home.spec.ts, materials.spec.ts, public-site.spec.ts,
// reviews.spec.ts): axe on a page, an action that comes back with its notice, a new project
// request from the app, and booking and following a quick job.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export async function noSeriousViolations(page: Page) {
  // Entrance fades (`ui-enter`) would otherwise be measured half-faded under load (colour contrast).
  // Scroll-driven animations (the public header, ui-direction.md §6) and endless ones never finish,
  // so only time-based ones with an end are awaited.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.timeline === document.timeline && a.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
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

/** Submits an action and waits for the app to come back with its notice (the redirect). */
export async function act(page: Page, button: string | RegExp) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(/[?&](notice|error)=/);
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** Books the quick job from the time step and pays on the mock aggregator; returns the job id. */
export async function bookAndPay(page: Page, day: 'first' | 'last') {
  const days = page.locator('[data-slot="booking-day"]');
  const chosen = day === 'first' ? days.first() : days.last();
  await chosen.locator('[data-slot="booking-time"]').first().click();
  await page.getByLabel('A note for the professional (optional)').fill('E2E: ring twice.');
  await page.getByRole('button', { name: 'Book and pay' }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/jobs\/qjb_[0-9A-Z]{26}\?notice=paid/);
  return page.url().split('/account/jobs/')[1]!.split('?')[0]!;
}

/** Reloads until the page's next step reads `text` (other services' steps land meanwhile). */
export async function expectCard(page: Page, text: string | RegExp) {
  await expect(async () => {
    await page.reload();
    await expect(page.locator('[data-slot="next-action"] h2')).toContainText(text, {
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
}

export async function requestProject(page: Page, scope: string) {
  await page.getByRole('link', { name: 'Start a project' }).click();
  await page.getByLabel('What do you want done?').selectOption('tiling');
  await page.getByLabel('Describe the work').fill(scope);
  await page.getByLabel('Address', { exact: true }).fill('7, 2nd Main, Indiranagar');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('PIN code').fill('560038');
  await page.getByLabel('Name of the person at the site').fill('Asha Rao');
  await page.getByRole('button', { name: 'Send the request' }).click();
  await expect(page).toHaveURL(/\/account\/projects\/prj_/);
  return page.url().split('/').pop()!.split('?')[0]!;
}
