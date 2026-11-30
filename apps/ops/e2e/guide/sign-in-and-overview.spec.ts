// The guide's first Ops flow: signing in, finding a business and a person, staff roles, what each
// role allows, the audit log and the projects board. Derived from ops.spec.ts (sign-in, roles and
// the audit log, search), people.spec.ts (a person's account, the roles list) and
// operations.spec.ts (the projects board's head, which runs before that spec's data check).
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test } from '@playwright/test';
import { identityApi, userToken } from '../support';
import { guide, unitOfRun } from './guide-kit';

const shot = guide('sign-in-and-overview');
/** The projects board is Projects', its late deliveries Combined's only (editions.md §5 L16). */
const EDITION = specEdition(process.env);
/**
 * A demo business this edition seeds (identity's demo-orgs.ts): the vendor with Projects, else
 * the anchor seller, as ops.spec.ts searches for.
 */
const DEMO_BUSINESS =
  EDITION === 'materials'
    ? { query: 'Kaveri', name: 'Kaveri Building Supplies' }
    : { query: 'Sharma', name: 'Sharma Interiors' };

test('guide: sign in and find your way around the console', async ({ page }) => {
  test.setTimeout(120_000);
  const email = `kavya.menon.${unitOfRun()}@example.com`;
  const token = await userToken(email);
  const userId = (await identityApi(token).GET('/v1/me')).data!.user.id;

  await page.goto('/login');
  const signInLink = page.getByRole('link', { name: 'Sign in with your company account' });
  await expect(signInLink).toBeVisible();
  await shot(
    page,
    1,
    'Sign in with your company account',
    'Staff sign in with the account their company already gives them; the console keeps no passwords of its own.',
  );
  await signInLink.click();
  await expect(page.getByRole('navigation', { name: 'Ops modules' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await shot(
    page,
    2,
    'Start from your first module',
    'After signing in you land on the first module your roles allow. The menu on the left lists every module you can open.',
  );

  await page.goto(`/search?q=${DEMO_BUSINESS.query}`);
  await expect(page.getByRole('table', { name: 'Matching organisations' })).toContainText(
    DEMO_BUSINESS.name,
  );
  await shot(
    page,
    3,
    'Search for a business or a person',
    'Press the slash key anywhere, or use the search box, to find a business by name or a person by email or phone number.',
  );

  await page.goto(`/search?q=${encodeURIComponent(email)}`);
  await page.getByRole('table', { name: 'Matching people' }).getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/people/${userId}$`));
  await expect(page.getByRole('table', { name: 'Contacts' })).toContainText('Email');
  await expect(page.getByRole('main')).not.toContainText(email);
  await expect(page.getByText('1 device', { exact: true })).toBeVisible();
  await shot(
    page,
    4,
    'Open a person’s account',
    'A person’s page shows their status, their devices and their contacts, partly hidden. From here you can sign them out everywhere, or suspend and reactivate them.',
  );

  await page.getByRole('link', { name: 'Sign out everywhere', exact: true }).click();
  const signOut = page.getByRole('dialog', { name: 'Sign out everywhere' });
  await expect(signOut).toBeVisible();
  await shot(
    page,
    5,
    'Confirm before you act',
    'Every action that affects a person asks first and says exactly what it will do.',
  );
  await signOut.getByRole('button', { name: 'Sign out everywhere', exact: true }).click();
  await expect(signOut).toHaveCount(0);
  await expect(page.getByText(/Signed out on every device/)).toBeVisible();

  await page.getByRole('link', { name: 'Staff and roles' }).click();
  await expect(page.getByRole('heading', { name: 'Staff and roles' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Sana Support' });
  const finance = row.getByRole('checkbox', { name: 'finance' });
  await finance.setChecked(!(await finance.isChecked()));
  await row.getByRole('button', { name: 'Save roles for Sana Support' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Roles saved' })).toBeVisible();
  await shot(
    page,
    6,
    'Give staff their roles',
    'Tick the roles each staff member needs and save. Roles decide which modules and actions each person sees.',
  );

  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Roles', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Roles', level: 1 })).toBeVisible();
  await expect(
    page.getByRole('table', { name: 'Staff roles' }).getByRole('row', { name: /^Admin/ }),
  ).toContainText('users:suspend');
  await shot(
    page,
    7,
    'See what each role allows',
    'The roles page lists every staff role and every business role with the permissions it carries.',
  );

  await page.getByRole('link', { name: 'Audit log' }).click();
  await page.getByLabel('Action starts with').fill('staff.roles');
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page.getByRole('table', { name: 'Audit entries' })).toContainText('staff.roles');
  await shot(
    page,
    8,
    'Check the audit log',
    'Every change is recorded with who made it and when. Filter by the kind of action to find one quickly.',
  );

  if (EDITION === 'materials') return;
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Projects', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Exceptions' })).toBeVisible();
  if (EDITION === 'combined') {
    await expect(page.getByRole('heading', { name: 'Late deliveries' })).toBeVisible();
  }
  await shot(
    page,
    9,
    'Watch the projects board',
    'The projects board gathers what needs attention: issues raised, overdue milestones and releases, stalled invitations and late deliveries, oldest first. When nothing needs attention, as here, both lists say so.',
    { fullPage: true },
  );
});
