// R2-76's rule packs (docs/design/configuration.md §8 S5): Finance imports a pack in the Settings
// console, accepts two rows and excludes one, and marks it reviewed; a second Finance member
// activates it, and only the accepted rows reach the register, from their dates. A pack whose
// golden case fails cannot be activated. Statutory values need Finance (C5, Q3), and the local
// stack signs in one person through the mock IdP, so the admin and the second Ops member (the
// staff test hook) are given the finance role for the run, and their own roles put back after.
//
// Needs the local stack (see playwright.config.ts) with the seed. The rows start on a day after
// any the register already has from 2099 on, with a value other than the one in force then, so
// every run (a rerun on the same stack too) meets new, changed rows.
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
const DAY_MS = 86_400_000;
/** Far enough that nothing else on the stack reads these rows. */
const FAR = Date.parse('2099-04-01T00:00:00+05:30');
const TCS = 'tax.gst_tcs.rate_bps';
const EWAY = 'tax.eway.threshold_paise';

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

/** The rows a run's pack carries: a start no earlier row of these keys has, values that change. */
async function plan(token: string) {
  const history = async (key: string) =>
    (
      await coreApi(token).GET('/admin/settings/{key}/history', { params: { path: { key } } })
    ).data!.values.filter((v) => v.status === 'active' && v.validFrom);
  const rows = [...(await history(TCS)), ...(await history(EWAY))];
  const latest = Math.max(FAR - DAY_MS, ...rows.map((r) => Date.parse(r.validFrom!)));
  const start = latest + DAY_MS;
  const inForce = (key: string, scope: string, at: number) =>
    rows
      .filter((r) => r.key === key && r.scope === scope && Date.parse(r.validFrom!) <= at)
      .sort((a, b) => Date.parse(b.validFrom!) - Date.parse(a.validFrom!))[0]?.value;
  return {
    start,
    tcs: inForce(TCS, 'default', start) === 100 ? 75 : 100,
    eway: inForce(EWAY, 'state:29', start) === 10000000 ? 9000000 : 10000000,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();
/** The IST date of an instant, for a golden case's `at`. */
const day = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

/** A pack from `start`: TCS and Karnataka's threshold, and the GST rates (to be excluded). */
const packFile = (
  start: number,
  values: { tcs: number; eway: number },
  tcsPaise: string,
  title: string,
) =>
  JSON.stringify({
    pack: 'IN-E2E-27',
    version: 1,
    country: 'IN',
    title,
    rows: [
      { key: TCS, value: values.tcs, validFrom: iso(start), citation: 'E2E notification: TCS' },
      {
        key: EWAY,
        scope: 'state:29',
        value: values.eway,
        validFrom: iso(start),
        citation: 'E2E notification: Karnataka within the state',
      },
      {
        key: 'tax.gst.allowed_rates_bps',
        value: [0, 500, 1800, 4000],
        validFrom: iso(start),
        citation: 'E2E notification: the rates',
      },
    ],
    cases: [
      {
        name: 'TCS on ₹10,000',
        check: 'settlement',
        input: { at: day(start + 30 * DAY_MS), taxablePaise: '1000000', supplyGstPaise: '180000' },
        expect: { tcsPaise },
      },
      {
        name: 'Karnataka within the state',
        check: 'eway',
        input: {
          at: day(start + 30 * DAY_MS),
          valuePaise: '7500000',
          origin: 'KA',
          destination: 'KA',
        },
        expect: { required: false },
      },
    ],
  });

const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

async function upload(page: Page, name: string, content: string) {
  await page.goto('/settings/packs');
  await expect(page.getByRole('heading', { name: 'Rule packs', level: 1 })).toBeVisible();
  // A pack is imported in a dialog the URL opens (TF-UI-31).
  await page.getByRole('link', { name: 'Import a pack' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/^Pack file/)
    .setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(content),
    });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(notice(page, 'Pack imported as a draft')).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/packs\/cfp_/);
}

async function decide(page: Page, button: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(notice(page, 'Decision saved.')).toBeVisible();
}

test('Finance imports and reviews a pack; a second person activates it; a failing case blocks', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signIn(page);
  const adminToken = await staffSession(page);
  const staff = await identityApi(adminToken).GET('/admin/staff');
  const admin = staff.data!.staff.find((s) => s.displayName === 'Asha Admin');
  expect(admin).toBeDefined();
  const second = await secondStaff();
  // Their own roles, put back however the run ends.
  const adminRoles = admin!.roles;
  const roles = (userId: string, set: readonly string[]) =>
    identityApi(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId } },
      body: { roles: [...set] as never },
    });
  let other: BrowserContext | undefined;

  try {
    expect((await roles(admin!.userId, [...adminRoles, 'finance'])).response.status).toBe(200);
    expect((await roles(second.userId, [...second.roles, 'finance'])).response.status).toBe(200);
    // Fresh sessions carry the finance role.
    await signIn(page);
    const token = await staffSession(page);
    const theirs = await secondStaff();
    const run = await plan(token);
    await page.goto('/settings');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'Rule packs', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Rule packs', level: 1 })).toBeVisible();
    await noSeriousViolations(page);

    // Import, accept two rows, exclude one, review.
    const tcsPaise = String((1000000 * run.tcs) / 10000);
    await upload(
      page,
      'IN-E2E-1.json',
      packFile(run.start, run, tcsPaise, `E2E ${iso(run.start)}`),
    );
    const packUrl = page.url().replace(/\?.*$/, '');
    await expect(page.getByRole('heading', { name: 'IN-E2E-27 v1', level: 1 })).toBeVisible();
    await noSeriousViolations(page);
    await decide(page, 'Accept GST TCS');
    await decide(page, 'Accept E-way bill above (state:29)');
    await decide(page, 'Exclude GST rates in force');
    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await expect(notice(page, 'Pack reviewed')).toBeVisible();
    await expect(
      page.getByText('You imported, decided or reviewed this pack, so someone else activates it.'),
    ).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'TCS on ₹10,000' })).toContainText(
      'Passes',
    );

    // The second Finance member activates it in their own session.
    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();
    await them.goto(packUrl);
    await them.getByText('Activate…').click();
    await them.getByRole('button', { name: 'Yes, activate', exact: true }).click();
    await expect(notice(them, 'Pack activated')).toBeVisible();
    await expect(them.getByText('Active', { exact: true })).toBeVisible();
    await expect(them.getByRole('row').filter({ hasText: 'E2E notification: TCS' })).toContainText(
      'Added from',
    );
    await noSeriousViolations(them);

    // On the register: the accepted rows from their date; the excluded one never.
    const history = async (key: string) =>
      (await coreApi(token).GET('/admin/settings/{key}/history', { params: { path: { key } } }))
        .data!.values;
    expect(await history(TCS)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: run.tcs, validFrom: iso(run.start), status: 'active' }),
      ]),
    );
    expect(
      (await history('tax.gst.allowed_rates_bps')).some((v) => v.validFrom === iso(run.start)),
    ).toBe(false);

    // A pack whose golden case fails cannot be activated; Finance rejects it.
    const next = run.start + DAY_MS;
    await upload(
      page,
      'IN-E2E-2.json',
      packFile(next, { tcs: run.tcs === 100 ? 75 : 100, eway: run.eway }, '1', `E2E ${iso(next)}`),
    );
    await decide(page, 'Accept GST TCS');
    await decide(page, 'Exclude E-way bill above (state:29)');
    await decide(page, 'Exclude GST rates in force');
    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await expect(notice(page, 'Pack reviewed')).toBeVisible();
    await them.goto(page.url().replace(/\?.*$/, ''));
    await expect(
      them.getByText('1 golden case fails; the pack cannot be activated.'),
    ).toBeVisible();
    await expect(them.getByText('Activate…')).toHaveCount(0);
    await page.getByText('Reject the pack…').click();
    await page.getByRole('button', { name: 'Yes, reject the pack', exact: true }).click();
    await expect(notice(page, 'Pack rejected')).toBeVisible();
  } finally {
    await other?.close();
    await roles(admin!.userId, adminRoles);
    await roles(second.userId, second.roles);
  }
});
