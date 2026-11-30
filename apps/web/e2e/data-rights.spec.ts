// R2-64 Verify (docs/design/data-rights.md §8): a customer confirms with a code and downloads a
// zip of their data; they ask to erase their account, see the cooling-off and cancel it, ask
// again, and once it is due their account is gone. A fresh customer each run, so the erasure is
// real. Axe finds no serious violation on either page.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { codeFor, customerSession, eraseNow, identityApi, mailMark } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';

/** Asks for the code, then enters it on the confirm page; `tick` for an erasure's box. */
async function confirmWithCode(page: Page, email: string, button: string, tick = false) {
  const seen = await mailMark(email);
  // Not exact: the site's buttons end in a drawn arrow, which is part of their name. Identity
  // sends one code per address every 30 seconds (the sign-in's was moments ago): until then the
  // page says so, and the button is pressed again.
  const confirmPage = page.getByRole('heading', { level: 1, name: 'Confirm it is you' });
  await expect(async () => {
    if (!(await confirmPage.isVisible())) {
      await page.getByRole('button', { name: button }).click({ timeout: 5_000 });
    }
    await expect(confirmPage).toBeVisible({ timeout: 5_000 });
  }).toPass({ intervals: [5_000], timeout: 60_000 });
  await noSeriousViolations(page);
  await page.getByRole('textbox', { name: 'Code' }).fill(await codeFor(email, seen));
  if (tick) await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /^Confirm and / }).click();
  await expect(page).toHaveURL(/\/account\/privacy\?notice=/);
}

test('download my data, then erase my account', async ({ page, context }) => {
  const email = `rights-${randomUUID().slice(0, 8)}@example.com`;
  const token = await customerSession(context, email, WEB);
  const me = await identityApi(token).GET('/v1/me');
  const userId = me.data!.user.id;

  await page.goto(`${WEB}/account/privacy`);
  await expect(page.getByRole('heading', { level: 1, name: 'Your privacy' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Grievance Officer' })).toHaveAttribute(
    'href',
    '/support#grievance',
  );
  await noSeriousViolations(page);

  // Download: confirmed with a code, gathered from every part, bundled by workers.
  await confirmWithCode(page, email, 'Download my data');
  await expect(page.getByRole('status')).toContainText('We are gathering your data');
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Download the zip' })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 90_000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download the zip' }).click(),
  ]);
  const zip = readFileSync((await download.path())!);
  expect(zip.subarray(0, 2).toString('latin1')).toBe('PK');
  expect(zip.includes(Buffer.from('identity.json'))).toBe(true);

  // Erase: scheduled after the cooling-off, cancelled, then asked again.
  await page.goto(`${WEB}/account/privacy`);
  await confirmWithCode(page, email, 'Erase my account', true);
  await expect(page.getByRole('status')).toContainText('will be erased on the date shown');
  await expect(page.getByText(/Your account will be erased on \d+ \w+ \d{4}/)).toBeVisible();
  await page.getByRole('button', { name: 'Keep my account' }).click();
  await expect(page.getByRole('status')).toContainText('Your account stays as it is.');
  await confirmWithCode(page, email, 'Erase my account', true);

  // Once due, the job erases it part by part; Identity last, so the session stops working.
  await eraseNow(userId);
  await expect(async () => {
    expect((await identityApi(token).GET('/v1/me')).response.status).toBe(401);
  }).toPass({ timeout: 90_000 });
  await page.goto(`${WEB}/account/privacy`);
  await expect(page).toHaveURL(/\/account\/sign-in/);
});
