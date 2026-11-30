// FS-03 (identity.md §4.4, §4.6; pro-team.md R2-30): a seller's owner invites two people by email
// through the API; the first signs in to Seller Hub, finds the invitation where an invitee with no
// business lands (/setup), accepts it there and works in the business; the second declines it
// there. The member then changes their own contacts on Your account: a code to their current email
// first (step-up), then a code to the new email, which is listed after. Codes come from Mailpit.
// Axe finds no serious violations on the pages, and each fits every width.
import { expect, test, type Page } from '@playwright/test';
import {
  codeFor,
  customerToken,
  fitsEveryWidth,
  identityApi,
  mailMark,
  noSeriousViolations,
  sellerSession,
} from './stack';

const RUN = Date.now().toString(36);
const BUSINESS = `E2E Team Supplies ${RUN.toUpperCase()}`;

async function checked(page: Page) {
  await noSeriousViolations(page);
  await fitsEveryWidth(page);
}

/** A seller business owned by a new person, who invites `emails` as members. */
async function businessInviting(emails: readonly string[]): Promise<string> {
  const owner = identityApi(await customerToken(`seller-owner-${RUN}@example.com`));
  const created = await owner.POST('/v1/orgs', {
    body: { kind: 'seller', displayName: BUSINESS },
  });
  expect(created.data, JSON.stringify(created.error)).toBeTruthy();
  for (const value of emails) {
    const invited = await owner.POST('/v1/orgs/{orgId}/members/invite', {
      params: { path: { orgId: created.data!.id } },
      body: { kind: 'email', value, role: 'member' },
    });
    expect(invited.response.status, JSON.stringify(invited.error)).toBe(201);
  }
  return created.data!.id;
}

test('an invitee accepts in Seller Hub, another declines, and the member changes their email @materials', async ({
  page,
}) => {
  // Two sign-ups, two invitations and two email codes, one of them behind Identity's 30 s code
  // cooldown (up to 90 s below).
  test.setTimeout(300_000);
  const joiner = `seller-joiner-${RUN}@example.com`;
  const decliner = `seller-decliner-${RUN}@example.com`;
  const orgId = await businessInviting([joiner, decliner]);

  // The first invitee, with no business of their own, lands on /setup and accepts there.
  // One session each, reused: Identity allows five codes per contact in 15 minutes.
  const joinerToken = await customerToken(joiner);
  await sellerSession(page, joinerToken);
  await page.goto('/setup');
  await expect(page.getByRole('heading', { level: 1, name: 'Join a business' })).toBeVisible();
  await expect(page.getByText(BUSINESS)).toBeVisible();
  await expect(page.getByText(/Join as a member · open until/)).toBeVisible();
  await checked(page);
  await page.getByRole('button', { name: `Accept the invitation to ${BUSINESS}` }).click();
  await expect(page).toHaveURL(/\/\?notice=invitation_accepted$/);
  await expect(page.getByText('Invitation accepted. You now work in this business.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: BUSINESS })).toBeVisible();
  const joined = await identityApi(joinerToken).GET('/v1/me');
  expect(joined.data?.organisations.map((o) => [o.id, o.role])).toContainEqual([orgId, 'member']);

  // The second declines on /setup; the invitation is gone and they may set up their own.
  await page.context().clearCookies();
  await sellerSession(page, await customerToken(decliner));
  await page.goto('/setup');
  await page.getByRole('button', { name: `Decline the invitation to ${BUSINESS}` }).click();
  await expect(page).toHaveURL(/\/setup\?notice=invitation_declined$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Set up your business' })).toBeVisible();
  await expect(page.getByText(BUSINESS)).toHaveCount(0);
  await checked(page);

  // The member changes their own email: a code to the current one first, then to the new one.
  await page.context().clearCookies();
  await sellerSession(page, joinerToken);
  await page.goto('/account');
  await expect(page.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible();
  const contacts = page.locator('#contacts');
  await expect(contacts.getByText('s•••@example.com', { exact: true })).toBeVisible();
  await checked(page);

  let seen = await mailMark(joiner);
  // Signing in sent this contact a code moments ago, and Identity sends one code per contact each
  // 30 s (ADR-0004; the page then says OTP_RATE_LIMITED): ask again until the cooldown has passed.
  await expect(async () => {
    if (!/[?&]stage=confirm/.test(page.url())) {
      await contacts
        .getByRole('button', { name: 'Change your phone or email' })
        .click({ timeout: 5_000 });
    }
    await expect(page).toHaveURL(/[?&]stage=confirm/, { timeout: 10_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000, 10_000] });
  await contacts.getByLabel(/^Code sent to/).fill(await codeFor(joiner, seen));
  await contacts.getByRole('button', { name: 'Confirm it is me' }).click();
  await expect(page).toHaveURL(/\/account\?stage=change$/);
  await checked(page);

  const fresh = `moved-${RUN}@example.com`;
  // The select sits inside its label, so the label's text also holds the options' words; name it
  // by its accessible name instead.
  await contacts
    .getByRole('combobox', { name: 'Phone or email', exact: true })
    .selectOption('email');
  await contacts.getByLabel('New mobile number or email address').fill(fresh);
  await contacts.getByLabel(/^Replace my current one/).check();
  seen = await mailMark(fresh);
  await contacts.getByRole('button', { name: 'Send a code to the new contact' }).click();
  await expect(page).toHaveURL(/stage=verify/);
  expect(page.url()).not.toContain(fresh);
  await contacts.getByLabel('Code sent to your new contact').fill(await codeFor(fresh, seen));
  await contacts.getByRole('button', { name: 'Confirm the new contact' }).click();
  await expect(page).toHaveURL(/\/account\?notice=contact_added$/);
  await expect(page.getByText('Contact confirmed. Sign in with it from now on.')).toBeVisible();
  await expect(contacts.getByText('m•••@example.com', { exact: true })).toBeVisible();
  // Replaced: the old email no longer signs them in.
  await expect(contacts.getByText('s•••@example.com', { exact: true })).toHaveCount(0);
  await checked(page);
});
