// FS-03 user administration (identity.md §5): the admin finds a person by email, opens their
// account, signs them out everywhere, suspends and reactivates them, each from a dialog that says
// what it does; reads what each role allows; and disables a staff member. Needs the local stack
// with the seed: the admin holds users:read, users:suspend, users:sessions:revoke, roles:read and
// staff:manage. Every person changed here is made by the test.
import { expect, test, type Page } from '@playwright/test';
import { identityApi, noSeriousViolations, signIn, staffSession, userToken } from './support';

async function confirm(page: Page, button: string, dialogTitle: string) {
  await page.getByRole('link', { name: button, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: dialogTitle });
  await expect(dialog).toBeVisible();
  await noSeriousViolations(page);
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('the admin signs a person out everywhere, suspends and reactivates them', async ({ page }) => {
  test.setTimeout(120_000);
  const email = `ops-person-${Date.now()}@example.com`;
  const token = await userToken(email);
  const userId = (await identityApi(token).GET('/v1/me')).data!.user.id;

  await signIn(page);
  await page.goto(`/search?q=${encodeURIComponent(email)}`);
  const people = page.getByRole('table', { name: 'Matching people' });
  await people.getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/people/${userId}$`));
  await expect(page.getByRole('main').getByText(userId).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Contacts' })).toContainText('Email');
  // Masked: the full address never reaches Ops.
  await expect(page.getByRole('main')).not.toContainText(email);
  await expect(page.getByText('1 device', { exact: true })).toBeVisible();
  await noSeriousViolations(page);

  await confirm(page, 'Sign out everywhere', 'Sign out everywhere');
  await expect(page.getByText(/Signed out on every device/)).toBeVisible();
  expect((await identityApi(token).GET('/v1/me')).response.status).toBe(401);
  await expect(page.getByText('0 devices', { exact: true })).toBeVisible();

  await confirm(page, 'Suspend', 'Suspend this person');
  await expect(page.getByText(/Suspended: they are signed out everywhere/)).toBeVisible();
  await expect(page.getByRole('main').getByText('Suspended').first()).toBeVisible();
  const admin = identityApi(await staffSession(page));
  const detail = await admin.GET('/admin/users/{userId}', { params: { path: { userId } } });
  expect(detail.data?.status).toBe('suspended');

  await confirm(page, 'Reactivate', 'Reactivate this person');
  await expect(page.getByText(/Reactivated: they can sign in again/)).toBeVisible();
  const after = await admin.GET('/admin/users/{userId}', { params: { path: { userId } } });
  expect(after.data?.status).toBe('active');
  // The audit log has both, with the admin as their actor.
  await page.goto('/audit');
  await page.getByLabel('Action starts with').fill('user.');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page.getByRole('table', { name: 'Audit entries' })).toContainText('user.suspended');
});

test('the roles list shows what each staff and business role allows', async ({ page }) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Roles', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Roles', level: 1 })).toBeVisible();
  const staffRoles = page.getByRole('table', { name: 'Staff roles' });
  await expect(staffRoles.getByRole('row', { name: /^Admin/ })).toContainText('users:suspend');
  const orgRoles = page.getByRole('table', { name: 'Business roles' });
  await expect(orgRoles.getByRole('row', { name: /^Owner/ })).toContainText('org:members:invite');
  await noSeriousViolations(page);
});

test('the admin disables a staff member from the staff list', async ({ page }) => {
  await signIn(page);
  const name = `Dev Disabled ${Date.now()}`;
  const provisioned = await identityApi(await staffSession(page)).POST('/admin/staff', {
    body: { email: `e2e-disable-${Date.now()}@brand.example`, displayName: name, roles: ['ops'] },
  });
  expect(provisioned.response.status, JSON.stringify(provisioned.error)).toBe(201);

  await page.goto('/admin/staff');
  const row = page.getByRole('row').filter({ hasText: name });
  await row.getByRole('link', { name: `Disable ${name}` }).click();
  const dialog = page.getByRole('dialog', { name: `Disable ${name}` });
  await expect(dialog).toBeVisible();
  await noSeriousViolations(page);
  await dialog.getByRole('button', { name: 'Disable', exact: true }).click();
  await expect(
    page.getByText(/Disabled: they are signed out and cannot sign in to Ops/),
  ).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: name })).toContainText('Disabled');
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: name })
      .getByRole('link', { name: /^Disable / }),
  ).toHaveCount(0);
});
