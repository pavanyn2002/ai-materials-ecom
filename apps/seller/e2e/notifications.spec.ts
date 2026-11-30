// R3-03 in Seller Hub (docs/design/pwa.md §6): a new seller's notifications page offers
// notifications on this device, lists the devices that get them (none yet) and keeps the choices
// below. Axe finds no serious violations. The push itself is Pro's pwa.spec.ts.
import { expect, test } from '@playwright/test';
import { noSeriousViolations, signUp } from './stack';

const RUN = Date.now().toString(36);

// Chromium's headless shell (Playwright's default headless browser) has no notifications: it
// reports them as blocked even when granted. The full Chromium in its new headless mode behaves as
// on a phone or desk, so this file runs there.
test.use({ channel: 'chromium' });

test('the notifications page offers this device and lists the devices @materials', async ({
  page,
  context,
}) => {
  // Allowed, but not yet subscribed: the page offers this device.
  await context.grantPermissions(['notifications']);
  await signUp(page, `push-e2e-${RUN}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Push ${RUN}`);
  await page.getByRole('button', { name: 'Set up the business' }).click();
  await expect(page).toHaveURL(/[?&]notice=org_created/);
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This device' })).toBeVisible();
  await expect(page.getByText('This device does not get notifications.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Get notifications on this device' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Devices that get notifications' })).toBeVisible();
  await expect(page.getByText(/None yet/)).toBeVisible();
  await noSeriousViolations(page);
});
