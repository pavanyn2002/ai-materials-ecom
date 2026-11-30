// FS-03 (pro-team.md §4, identity.md §4.6): a person invited to a trade buyer's business sees the
// invitation where signing in lands, accepts it through the page and is a member of the business;
// another invitation is declined through the page; then they add an email to their account on the
// security page, confirming with a code on their current email first and a code on the new one.
// Codes come from Mailpit. Axe finds no serious violation on the pages.
import { expect, test } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { codeFor, customerSession, customerToken, EDITION, identityApi, mailMark } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
/** The firm's kind (editions.md E-D9): a trade buyer is the shop's, so Projects invites to a household. */
const FIRM_KIND = EDITION === 'projects' ? 'household' : 'trade_buyer';
/** Where the invitations wait: the projects list, or the trade account without Projects. */
const INVITED_AT = EDITION === 'materials' ? '/account/trade' : '/account/projects';

test('an invitee accepts and declines invitations, then adds an email after a code', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const run = Date.now();
  const ownerEmail = `web-owner-${run}@example.com`;
  const inviteeEmail = `web-invitee-${run}@example.com`;
  const addedEmail = `zed-${run}@example.com`;
  const firm = `E2E Studio ${run}`;
  const home = `E2E Home ${run}`;

  // The owner sets up a trade buyer's business and a household, and invites the person to both.
  const owner = identityApi(await customerToken(ownerEmail));
  const invitee = identityApi(await customerSession(context, inviteeEmail, WEB));
  const orgIds: Record<string, string> = {};
  for (const [kind, displayName] of [
    [FIRM_KIND, firm],
    ['household', home],
  ] as const) {
    const created = await owner.POST('/v1/orgs', { body: { kind, displayName } });
    expect(created.data, JSON.stringify(created.error)).toBeTruthy();
    orgIds[displayName] = created.data!.id;
    // Invitations go out from the session's working business, and only the first business made
    // becomes it on its own: the owner switches to each before inviting from it.
    const active = await owner.POST('/v1/me/active-org', { body: { orgId: created.data!.id } });
    expect(active.response.ok, JSON.stringify(active.error)).toBe(true);
    const invited = await owner.POST('/v1/orgs/{orgId}/members/invite', {
      params: { path: { orgId: created.data!.id } },
      body: { kind: 'email', value: inviteeEmail, role: 'member' },
    });
    expect(invited.response.status, JSON.stringify(invited.error)).toBe(201);
  }

  // Where signing in lands, the invitations wait to be answered.
  await page.goto(INVITED_AT);
  const invitations = page.locator('#invitations');
  await expect(
    invitations.getByRole('heading', { name: 'Invitations to join a business' }),
  ).toBeVisible();
  const toFirm = invitations.getByRole('region', { name: firm });
  await expect(toFirm).toContainText('As member');
  await noSeriousViolations(page);

  // Accepted through the page: the business is theirs, and its session's working one.
  await toFirm.getByRole('button', { name: 'Accept' }).click();
  await expect(page).toHaveURL(/[?&]notice=invitation_accepted/);
  await expect(page.getByText('You have joined the business.')).toBeVisible();
  await expect(page.locator('#invitations').getByRole('region', { name: firm })).toHaveCount(0);
  const me = (await invitee.GET('/v1/me')).data!;
  expect(me.organisations).toContainEqual(
    expect.objectContaining({ id: orgIds[firm], kind: FIRM_KIND, role: 'member' }),
  );
  expect(me.activeOrgId).toBe(orgIds[firm]);

  // Declined through the page: no membership, and the invitation is gone.
  await page
    .locator('#invitations')
    .getByRole('region', { name: home })
    .getByRole('button', { name: 'Decline' })
    .click();
  await expect(page).toHaveURL(/[?&]notice=invitation_declined/);
  await expect(page.locator('#invitations')).toHaveCount(0);
  const after = (await invitee.GET('/v1/me')).data!;
  expect(after.organisations.map((o) => o.id)).not.toContain(orgIds[home]);
  expect((await invitee.GET('/v1/me/invitations')).data?.invitations).toEqual([]);

  // Adding an email: a code on the current email first (step-up), then one on the new email.
  await page.goto('/account/security');
  const contacts = page.locator('#contacts');
  await expect(contacts.getByRole('heading', { name: 'Your phone and email' })).toBeVisible();
  await expect(contacts.getByText('w•••@example.com', { exact: true })).toBeVisible();
  await noSeriousViolations(page);
  let seen = await mailMark(inviteeEmail);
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
  await expect(contacts.getByText('We sent a 6-digit code to w•••@example.com.')).toBeVisible();
  await contacts
    .getByRole('textbox', { name: 'Code', exact: true })
    .fill(await codeFor(inviteeEmail, seen));
  await contacts.getByRole('button', { name: 'Confirm' }).click();
  await expect(page).toHaveURL(/[?&]stage=change/);
  await noSeriousViolations(page);

  await expect(contacts.getByRole('radio', { name: 'Email' })).toBeChecked();
  await contacts.getByLabel('New phone number or email address').fill(addedEmail);
  seen = await mailMark(addedEmail);
  await contacts.getByRole('button', { name: 'Send a code to it' }).click();
  await expect(page).toHaveURL(/[?&]stage=verify/);
  // The new contact never travels in the address.
  expect(page.url()).not.toContain('zed-');
  await contacts
    .getByRole('textbox', { name: 'Code', exact: true })
    .fill(await codeFor(addedEmail, seen));
  await contacts.getByRole('button', { name: 'Add it' }).click();
  await expect(page).toHaveURL(/[?&]notice=contact_added/);
  await expect(
    page.locator('#contacts').getByText('z•••@example.com', { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('#contacts').getByText('w•••@example.com', { exact: true }),
  ).toBeVisible();
  await noSeriousViolations(page);
});
