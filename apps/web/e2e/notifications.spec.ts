// R3-03 on the site (docs/design/pwa.md §6): a customer's notifications page offers notifications
// on this device, lists the devices that get them (none yet for a new customer) and keeps the
// choices below. Axe finds no serious violations. The push itself is Pro's pwa.spec.ts.
import { expect, test } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { customerSession } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';

// Chromium's headless shell (Playwright's default headless browser) has no notifications: it
// reports them as blocked even when granted. The full Chromium in its new headless mode behaves as
// on a phone or desk, so this file runs there.
test.use({ channel: 'chromium' });

test('the notifications page offers this device and lists the devices', async ({
  page,
  context,
}) => {
  const email = `push-e2e-${Date.now().toString(36)}@example.com`;
  await customerSession(context, email, WEB);
  // Allowed, but not yet subscribed: the page offers this device.
  await context.grantPermissions(['notifications'], { origin: WEB });
  await page.goto(`${WEB}/account/notifications`);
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
