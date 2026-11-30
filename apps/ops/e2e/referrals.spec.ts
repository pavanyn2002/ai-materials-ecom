// The referral programme (docs/design/growth.md §2, §4, G6; R2-02). Needs the local stack (see
// playwright.config.ts) with the seed: the admin holds growth:read and growth:manage. An admin
// opens the programme from Referrals, changes the customer reward, saves it and sees the next
// version, with the new reward in what the programme gives. The run then puts the programme's
// values back (as one more version), so the shared stack keeps the rewards it had.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { expect, test, type Page } from '@playwright/test';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

type Programme =
  CoreApiPaths['/admin/growth/settings']['get']['responses'][200]['content']['application/json'];

const REWARD = 'Each customer’s coupon, rupees';

const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

const versionText = (version: number) =>
  version === 0 ? 'The defaults, never saved' : `Version ${version}`;

/** Saves the values the run found, whatever state the test left the programme in. */
async function restore(page: Page, before: Programme) {
  const api = coreApi(await staffSession(page));
  const current = (await api.GET('/admin/growth/settings')).data;
  if (!current || current.version === before.version) return;
  await api.PUT('/admin/growth/settings', { body: { ...before, version: current.version } });
}

test('an admin changes the customer reward and sees the new version', async ({ page }) => {
  await signIn(page);
  const before = (await coreApi(await staffSession(page)).GET('/admin/growth/settings')).data!;
  // A reward unlike the one in place, so the save is a change anyone can see.
  const reward = before.customerRewardPaise === '30000' ? '275' : '300';

  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Referrals', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Referrals', level: 1 })).toBeVisible();
  await noSeriousViolations(page);

  await page
    .getByRole('navigation', { name: 'Referrals and the programme' })
    .getByRole('link', { name: 'Programme settings', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Referral programme', level: 1 })).toBeVisible();
  const version = page.locator('[data-slot="page-head"] [data-slot="head-counts"]');
  await expect(version).toHaveText(versionText(before.version));
  await noSeriousViolations(page);

  try {
    await page.getByLabel(REWARD, { exact: true }).fill(reward);
    await page.getByRole('button', { name: 'Save the programme', exact: true }).click();

    await expect(page).toHaveURL(/\/admin\/referrals\/programme\?notice=programme_saved$/);
    await expect(notice(page, 'Programme saved as a new version.')).toBeVisible();
    await expect(version).toHaveText(`Version ${before.version + 1}`);
    await expect(page.getByLabel(REWARD, { exact: true })).toHaveValue(reward);
    await expect(page.getByText(`each get a ₹${reward} coupon`)).toBeVisible();
    await noSeriousViolations(page);
  } finally {
    await restore(page, before);
  }
});
