// Promotions (docs/design/promotions.md §3, §6; R2-03). Needs the local stack (see
// playwright.config.ts) with the seed: the admin holds pricing:read and promotions:manage. An
// admin makes a coupon as a draft, activates it and finds it running in the list. Each run uses a
// code of its own (a code is unique among coupons not ended) and ends its coupon afterwards, so
// the shared stack keeps no extra running promotion.
import { expect, test, type Page } from '@playwright/test';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** A `datetime-local` value in India time, `days` from today at `time`. */
function istDay(days: number, time: string): string {
  const day = new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  return `${day}T${time}`;
}

/** Ends the run's coupon through core-api, whatever state the test left it in. */
async function endPromotion(page: Page, id: string) {
  const api = coreApi(await staffSession(page));
  const current = await api.GET('/admin/pricing/promotions/{id}', { params: { path: { id } } });
  if (!current.data || current.data.status === 'ended') return;
  await api.POST('/admin/pricing/promotions/{id}/status', {
    params: { path: { id } },
    body: { move: 'end', version: current.data.version },
  });
}

test('an admin makes a coupon, activates it and sees it running @materials', async ({ page }) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Promotions', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
  await noSeriousViolations(page);

  // The draft: 10% up to ₹500, live from yesterday for a month.
  await page.getByRole('link', { name: 'New promotion', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New promotion', level: 1 })).toBeVisible();
  const code = `E2E${String(Date.now()).slice(-9)}`;
  const name = `E2E coupon ${code}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Kind', { exact: true }).selectOption('coupon');
  // Typed in lower case; kept in capitals.
  await page.getByLabel('Coupon code', { exact: true }).fill(code.toLowerCase());
  await page.getByLabel('Discount, percent', { exact: true }).fill('10');
  await page.getByLabel('Cap on the percentage, rupees (optional)', { exact: true }).fill('500');
  await page.getByLabel('Starts', { exact: true }).fill(istDay(-1, '00:00'));
  await page.getByLabel('Ends', { exact: true }).fill(istDay(30, '23:59'));
  await page.getByLabel('Budget, rupees', { exact: true }).fill('10000');
  await noSeriousViolations(page);
  await page.getByRole('button', { name: 'Save as a draft', exact: true }).click();

  await expect(page).toHaveURL(/\/admin\/promotions\/prm_[0-9A-Z]{26}\?notice=promotion_created/);
  const id = /prm_[0-9A-Z]{26}/.exec(page.url())![0];
  try {
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    await expect(notice(page, 'Draft saved.')).toBeVisible();
    await expect(page.getByText('10% up to ₹500', { exact: true })).toBeVisible();
    await expect(page.locator('[data-slot="page-head"] [data-slot="badge"]')).toHaveText('Draft');
    await noSeriousViolations(page);

    // Activated: its terms freeze, so only the running change is offered.
    await page.getByRole('button', { name: 'Activate', exact: true }).click();
    await expect(notice(page, 'Active: customers get it')).toBeVisible();
    await expect(page.locator('[data-slot="page-head"] [data-slot="badge"]')).toHaveText('Active');
    await expect(page.getByRole('heading', { name: 'Change it while it runs' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

    // The list shows it running, with what it gives and its budget.
    await page.getByRole('link', { name: '← Promotions' }).click();
    await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: code });
    await expect(row.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(row.locator('[data-slot="badge"]')).toHaveText('Active');
    await expect(row.getByText('10% up to ₹500', { exact: true })).toBeVisible();
    await expect(row.getByText('₹10,000.00 left of ₹10,000.00')).toBeVisible();
    await noSeriousViolations(page);
  } finally {
    await endPromotion(page, id);
  }
});
