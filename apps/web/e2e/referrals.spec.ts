// R2-02's referrals in the shop (docs/design/growth.md §4, §8, G1): a customer's code is made on
// first view (through the API, as the referrer would see it), a visitor lands on a shop page with
// `?ref=` in the link, signs in with a new account, and the code is claimed once at sign-in: the
// account says so, the cookie is gone, and the referrer's Refer a friend page shows a friend who
// joined, nothing about who. The referrer typing their own code is refused in words. Axe finds no
// serious violation, and nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup).
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Page } from '@playwright/test';
import { coreApi, customerToken, EDITION, signIn } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';

async function accessible(page: Page) {
  // Reduced motion, so text is not read halfway through its entrance (ui-direction.md §6).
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

test('a friend lands with a referral link, signs up, and the referrer sees them join', async ({
  page,
  context,
  browser,
}) => {
  const run = Date.now();
  // The referrer: an account of its own each run, its code made on first view.
  const referrerEmail = `referrer-${run}@example.com`;
  const referrerToken = await customerToken(referrerEmail);
  const mine = await coreApi(referrerToken).GET('/v1/me/referral');
  expect(mine.data?.kind, JSON.stringify(mine.error)).toBe('customer');
  const code = mine.data!.code;
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  expect(mine.data!.referrals).toEqual([]);

  // The friend follows the link to a shop page (the home without the shop, editions.md §7), the
  // code typed in small letters as people share it.
  const landing = EDITION === 'projects' ? '/' : '/products';
  await page.goto(`${landing}?ref=${code.toLowerCase()}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const kept = (await context.cookies(WEB)).find((c) => c.name === 'web_ref');
  expect(kept).toMatchObject({ value: code, httpOnly: true, sameSite: 'Lax' });

  // A new account, made by signing in with a code: the referral is claimed once, and said.
  const friendEmail = `referred-${run}@example.com`;
  await signIn(page, friendEmail);
  await expect(page).toHaveURL(/referral=joined/);
  await expect(
    page.getByRole('status').filter({ hasText: 'You joined with a friend’s referral code' }),
  ).toBeVisible();
  expect((await context.cookies(WEB)).some((c) => c.name === 'web_ref')).toBe(false);
  await accessible(page);

  // The friend's own page: their own code to share, and the form that takes a friend's code.
  await page.goto('/account/refer');
  await expect(page.getByRole('heading', { level: 1, name: 'Refer a friend' })).toBeVisible();
  await expect(page.getByLabel('Referral code')).toHaveValue('');
  // Using the same code again answers the same referral.
  await page.getByLabel('Referral code').fill(code);
  await page.getByRole('button', { name: 'Use this code' }).click();
  await expect(page).toHaveURL(/referral=joined/);
  await accessible(page);

  // The referrer's page: one friend who joined, by date only.
  const referrer = await browser.newContext({ ...devices['Pixel 7'], baseURL: WEB });
  try {
    // The session made at the start: a second code within 30 seconds would be refused.
    await referrer.addCookies([
      { name: 'web_session', value: referrerToken, url: WEB, httpOnly: true, sameSite: 'Lax' },
    ]);
    const theirs = await referrer.newPage();
    await theirs.goto('/account/refer');
    await expect(theirs.locator('[data-slot="referral-code"]')).toHaveText(code);
    await expect(theirs.getByLabel('Your link')).toHaveValue(`${WEB}/?ref=${code}`);
    await expect(theirs.getByRole('link', { name: 'Share on WhatsApp' })).toHaveAttribute(
      'href',
      new RegExp(`^https://wa\\.me/\\?text=.*${code}`),
    );
    const rows = theirs.locator('[data-slot="referral-row"]');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('A friend who joined on');
    await expect(rows.first()).toContainText('Joined');
    await expect(rows.first()).not.toContainText(friendEmail);
    await accessible(theirs);

    // Their own code is refused in words.
    await theirs.getByLabel('Referral code').fill(code);
    await theirs.getByRole('button', { name: 'Use this code' }).click();
    await expect(theirs).toHaveURL(/referral=self/);
    // The page has another alert (Next's route announcer): the one with these words.
    await expect(
      theirs.getByRole('alert').filter({ hasText: 'That is your own referral code' }),
    ).toBeVisible();
    await accessible(theirs);
  } finally {
    await referrer.close();
  }

  const after = await coreApi(referrerToken).GET('/v1/me/referral');
  expect(after.data?.referrals.map((r) => r.status)).toEqual(['attributed']);
});
