// R3-29's automations console (docs/design/adaptability.md §6.3): an admin opens Automations from
// the Settings console and builds "a lead idle 2 hours → assign round robin" in the rule builder
// rather than JSON: when a lead's first response is overdue (crm.lead.sla_breached.v1, the engine's
// "idle" event: its window is the CRM setting crm.leads.first_response_minutes) and the lead is
// still new, assign it round robin between two people and set its next follow-up two hours out.
// The builder says what to fix before anything is sent, the 7-day dry run says what the rule would
// have done without doing it, and setting a field takes a second person (D-ADAPT-3), so the rule
// is saved as a draft that its author cannot activate; the second Ops member activates it in their
// own session. The key is new on every run, and the rule is retired however the run ends, so no
// lead is assigned by it after the run. Axe finds no serious violations on the pages.
//
// Needs the local stack (see playwright.config.ts) with the seed. The second Ops member (the staff
// test hook) is given the admin role for the run (customise:manage, config:activate) and their own
// roles put back after.
import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { coreApi, identityApi, noSeriousViolations, signIn, staffSession } from './support';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8')) as Record<
    string,
    Record<string, string>
  >;
const env = local('env.json');
const seed = local('seed.json') as unknown as { secondStaff: { email: string; secret: string } };
const OPS = process.env.OPS_URL ?? 'http://localhost:3003';

/** The second Ops member's session and roles, through Identity's staff test hook. */
async function secondStaff(): Promise<{ token: string; userId: string; roles: string[] }> {
  const res = await fetch(`${env.ops!.IDENTITY_URL}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  expect(res.ok).toBe(true);
  const body = (await res.json()) as {
    sessionToken: string;
    staff: { userId: string; roles: string[] };
  };
  return { token: body.sessionToken, userId: body.staff.userId, roles: body.staff.roles };
}

const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** The rule's revisions on the register (none before it is saved). */
async function revisions(token: string, key: string) {
  const history = await coreApi(token).GET('/admin/customise/history/{kind}/{key}', {
    params: { path: { kind: 'automation', key } },
  });
  return history.data?.items ?? [];
}

test('an admin builds "a lead idle 2 hours → assign round robin", dry-runs it, a second person activates it', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const run = Date.now().toString(36);
  const key = `e2e.lead_idle.${run}`;
  const name = `Lead idle 2 hours ${run}`;
  await signIn(page);
  const adminToken = await staffSession(page);
  const listed = await identityApi(adminToken).GET('/admin/staff');
  const admin = listed.data!.staff.find((s) => s.displayName === 'Asha Admin');
  expect(admin).toBeDefined();
  const second = await secondStaff();
  const roles = (userId: string, set: readonly string[]) =>
    identityApi(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId } },
      body: { roles: [...set] as never },
    });
  let other: BrowserContext | undefined;

  try {
    expect((await roles(second.userId, [...second.roles, 'admin'])).response.status).toBe(200);
    // Their fresh session carries the admin role.
    const theirs = await secondStaff();

    // Automations, from the Settings console's navigation.
    await page.goto('/settings/customise');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      // The console's own page: a settings group of the same name is listed under its area.
      .locator('a[href="/settings/automations"]')
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
    await noSeriousViolations(page);
    await page.getByRole('link', { name: 'New automation', exact: true }).click();
    const builder = page.getByRole('form', { name: 'New automation' });
    await expect(builder).toBeVisible();

    // A rule without a trigger or people is caught before anything is sent.
    await builder.getByLabel('Name', { exact: true }).fill(name);
    await builder.getByLabel('Key', { exact: true }).fill(key);
    await builder.getByRole('button', { name: 'Save automation' }).click();
    await expect(builder.getByRole('alert')).toContainText('Not saved yet: check these first.');
    await expect(builder.getByRole('alert')).toContainText('Choose the event the rule starts on');
    await expect(builder.getByRole('alert')).toContainText('Action 1: choose who it goes to');

    // When a lead's first response is overdue, and it is still new...
    await builder.getByLabel('Event', { exact: true }).selectOption('crm.lead.sla_breached.v1');
    await builder.getByRole('button', { name: 'Add a condition' }).click();
    const condition = builder.getByRole('group', { name: 'Condition 1' });
    await condition.getByLabel('Field', { exact: true }).fill('record.state');
    await condition.getByLabel('Test', { exact: true }).selectOption('eq');
    await condition.getByLabel('Value', { exact: true }).fill('new');

    // ...assign it round robin between two people...
    const assign = builder.getByRole('group', { name: /^Action 1:/ });
    await expect(assign.getByLabel('Do', { exact: true })).toHaveValue('assign');
    await assign.getByLabel('Assign', { exact: true }).selectOption('lead');
    await assign.getByLabel('How', { exact: true }).selectOption('round_robin');
    await assign.getByRole('checkbox', { name: new RegExp(admin!.userId) }).check();
    await assign.getByRole('checkbox', { name: new RegExp(second.userId) }).check();

    // ...and follow it up within two hours: setting a field takes a second person.
    await builder.getByRole('button', { name: 'Add an action' }).click();
    const followUp = builder.getByRole('group', { name: /^Action 2:/ });
    await followUp.getByLabel('Do', { exact: true }).selectOption('set_field');
    await followUp.getByLabel('Field', { exact: true }).fill('core:lead_follow_up_hours');
    await followUp.getByLabel('Hours from the run', { exact: true }).fill('2');
    await expect(builder.getByText(/waits on Approvals for a second person/)).toBeVisible();
    await noSeriousViolations(page);

    // The dry run says what the rule would have done over the last seven days, and does nothing.
    await builder.getByRole('button', { name: 'Dry run over the last 7 days' }).click();
    const dry = builder.getByRole('region', { name: 'Dry run, last 7 days' });
    await expect(dry).toContainText(/in the last 7 days|No events in the last 7 days/);
    await expect(dry).toContainText('the rule would');
    await noSeriousViolations(page);
    expect(await revisions(adminToken, key)).toEqual([]);

    // Saved: a draft waiting for someone else.
    await builder.getByRole('button', { name: 'Save automation' }).click();
    await expect(notice(page, 'Another admin activates it under Approvals')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/settings/automations/${key.replaceAll('.', '\\.')}`));
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText('Waiting for approval').first()).toBeVisible();
    await expect(page.getByText('Two people decide').first()).toBeVisible();
    await expect(
      page.getByText(/^Assign the lead round robin among you and /).first(),
    ).toBeVisible();
    await expect(
      page.getByText('Set the lead’s next follow-up 2 hours from the run').first(),
    ).toBeVisible();
    await expect(page.getByText('You drafted this, so someone else activates it.')).toBeVisible();
    await noSeriousViolations(page);

    // The second person activates it in their own session.
    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();
    await them.goto(`/settings/automations/${key}`);
    await them.locator('summary', { hasText: 'Activate…' }).first().click();
    await them.getByRole('button', { name: /^Yes, activate/ }).click();
    await expect(notice(them, 'Activated.')).toBeVisible();
    await expect(them.getByText('In force').first()).toBeVisible();
    await expect(them.getByRole('heading', { name: 'Run log' })).toBeVisible();
    await noSeriousViolations(them);

    // On the register: in force, activated by the second person.
    await expect
      .poll(async () => (await revisions(adminToken, key)).find((r) => r.status === 'active'))
      .toMatchObject({ activatedBy: second.userId, twoPerson: true });
  } finally {
    // Retired (or withdrawn) whatever happened, so it assigns no lead after the run. A rule that
    // sets a field took two people, so retiring it does (R3-11 ADAPT-1): the admin asks and the
    // second person, still an admin here, confirms.
    const confirmer = await secondStaff().catch(() => null);
    for (const r of await revisions(adminToken, key)) {
      if (r.status === 'active' || r.status === 'draft') {
        const asked = await coreApi(adminToken).POST('/admin/customise/items/{id}/withdraw', {
          params: { path: { id: r.id } },
        });
        if (r.status === 'active' && asked.data?.status === 'draft' && confirmer) {
          await coreApi(confirmer.token).POST('/admin/customise/items/{id}/activate', {
            params: { path: { id: asked.data.id } },
          });
        }
      }
    }
    await other?.close();
    await roles(second.userId, second.roles);
  }
  expect((await revisions(adminToken, key)).some((r) => r.status === 'active')).toBe(false);
});
