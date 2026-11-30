// The guide's account flow: signing up with a code, the account's first page, adding an email on
// the security page, and the notifications page. Derived from stack.ts's `signIn` (the sign-in
// screens), account-identity.spec.ts (the security page's code, change and verify steps) and
// notifications.spec.ts (the notifications page, in the full Chromium that file runs in).
import { expect, test } from '@playwright/test';
import { ACCOUNT_HOME, codeFor, EDITION, mailMark } from '../stack';
import { attemptEmail, guide, WEB } from './guide-kit';

// As notifications.spec.ts: the headless shell has no notifications, the full Chromium does.
test.use({ channel: 'chromium' });

test('sign up with a code, add an email and see the notifications page', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const shot = guide(page, 'sign-in-and-account');
  // Both are typed on screen; a new account and a new address are needed on each attempt.
  const email = attemptEmail('meera.iyer');
  const added = attemptEmail('iyer.studio');

  // Signing in (stack.ts `signIn`), step by step.
  await page.goto(ACCOUNT_HOME);
  await expect(page.getByRole('heading', { name: 'Follow your project' })).toBeVisible();
  await page.getByLabel('Email address or mobile number').fill(email);
  await shot(
    'Sign in or create an account',
    'Enter your email address or mobile number. There is no password: the platform sends you a one-time code, and a new account is made the first time you sign in.',
  );
  let seen = await mailMark(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await shot(
    'Enter the code you were sent',
    'Type the 6-digit code from your email or text message. A new account also confirms that you are 18 or over.',
  );
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Without Projects, signing in lands on the orders (editions.md §4.4).
  if (EDITION === 'materials') await expect(page).toHaveURL(/\/account\/orders(\?|$)/);
  else await expect(page.getByRole('link', { name: 'Start a project' })).toBeVisible();
  await shot(
    'Land on your projects',
    'Signing in brings you to your projects. From here you start a new project, and the menu leads to your orders, boards, payments and settings.',
  );

  // Adding an email: a code on the current email first, then one on the new email.
  await page.goto('/account/security');
  const contacts = page.locator('#contacts');
  await expect(contacts.getByRole('heading', { name: 'Your phone and email' })).toBeVisible();
  await expect(contacts.getByText('m•••@example.com', { exact: true })).toBeVisible();
  await shot(
    'Check your phone and email',
    'The security page shows the phone and email on your account, partly hidden. Use it to add another one or change the one you have.',
  );
  seen = await mailMark(email);
  // Signing in sent a code moments ago, and one code goes per contact each 30 s: ask again until
  // the wait is over (account-identity.spec.ts).
  await expect(async () => {
    if (!/[?&]stage=confirm/.test(page.url())) {
      await contacts
        .getByRole('button', { name: 'Change your phone or email' })
        .click({ timeout: 5_000 });
    }
    await expect(page).toHaveURL(/[?&]stage=confirm/, { timeout: 10_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000, 10_000] });
  await expect(contacts.getByText('We sent a 6-digit code to m•••@example.com.')).toBeVisible();
  await shot(
    'Confirm it is you',
    'Before anything changes, the platform sends a code to the contact you already have. Enter it to show it is really you.',
  );
  await contacts
    .getByRole('textbox', { name: 'Code', exact: true })
    .fill(await codeFor(email, seen));
  await contacts.getByRole('button', { name: 'Confirm' }).click();
  await expect(page).toHaveURL(/[?&]stage=change/);
  await expect(contacts.getByRole('radio', { name: 'Email' })).toBeChecked();
  await contacts.getByLabel('New phone number or email address').fill(added);
  await shot(
    'Enter the new email',
    'Type the new email address or phone number and ask for a code to be sent to it.',
  );
  seen = await mailMark(added);
  await contacts.getByRole('button', { name: 'Send a code to it' }).click();
  await expect(page).toHaveURL(/[?&]stage=verify/);
  await contacts
    .getByRole('textbox', { name: 'Code', exact: true })
    .fill(await codeFor(added, seen));
  await contacts.getByRole('button', { name: 'Add it' }).click();
  await expect(page).toHaveURL(/[?&]notice=contact_added/);
  await expect(
    page.locator('#contacts').getByText('i•••@example.com', { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('#contacts').getByText('m•••@example.com', { exact: true }),
  ).toBeVisible();
  await shot(
    'See the new email added',
    'With the second code entered, the new email is on your account. You can sign in with either one from now on.',
  );

  // The notifications page (notifications.spec.ts).
  await context.grantPermissions(['notifications'], { origin: WEB });
  await page.goto(`${WEB}/account/notifications`);
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This device' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Get notifications on this device' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Devices that get notifications' })).toBeVisible();
  await shot(
    'Choose how you hear from the platform',
    'Turn on notifications on this phone to hear at once about quotes, payments and visits, and choose below which messages you want and where.',
    { fullPage: true },
  );
});
