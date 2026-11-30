// C6 (docs/design/content.md): editors sign in as staff through Identity, and the CMS has no
// passwords of its own. A person with a session who is not staff gets Payload's sign-in screen,
// which offers only the company account, and cannot write.
import { expect, test } from '@playwright/test';
import { CMS, editorOf, signIn, unique, vendorToken } from './stack';

test('staff sign in through Identity and become an editor', async ({ page }) => {
  await signIn(page);
  const editor = await editorOf(page);
  expect(editor?.identityUserId).toMatch(/^usr_/);

  // Payload's own log-out ends the Identity session too, and the admin asks for sign-in again.
  await page.goto('/admin/logout');
  await expect(page.getByText('You are signed out of the CMS.')).toBeVisible();
  expect(await editorOf(page)).toBeNull();
});

test('a person who is not staff is refused', async ({ page, context }) => {
  // The demo vendor has a real Identity session, but not a staff one.
  await context.addCookies([
    { name: 'cms_session', value: await vendorToken(), url: CMS, httpOnly: true, sameSite: 'Lax' },
  ]);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(page.getByRole('link', { name: 'Sign in with your company account' })).toBeVisible();
  // No email and password form: the CMS keeps no passwords (C6).
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  expect(await editorOf(page)).toBeNull();

  const write = await page.request.post(`${CMS}/api/service-pages?draft=true`, {
    headers: { origin: CMS },
    data: {
      title: 'Not an editor',
      slug: `not-an-editor-${unique()}`,
      serviceCode: 'tiling',
      summary: 'Refused.',
      _status: 'draft',
    },
  });
  expect(write.status()).toBe(403);
});
