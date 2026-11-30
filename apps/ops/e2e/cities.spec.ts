// R3-01 (docs/design/cities.md §4.4, §8): Ops see each city's readiness (its state's GSTIN, its
// service area, packages priced there), pause and resume a city; an admin limits a staff member to
// Hyderabad and, signed in again, that person's dispatch queue holds no Bengaluru work, enforced
// by core-api; Finance sees GSTR-8 by state with each state's registration.
//
// Needs the local stack with `pnpm db:reset` (its `seed:cities` adds Hyderabad, live, and
// Chennai, planned, with fake test GSTINs, D30) and, for Bengaluru work in the queue, the smoke
// suite's quick jobs. The run puts the second Ops member back to every city.
import { readFileSync } from 'node:fs';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8'));
const env = local('env.json') as Record<string, Record<string, string>>;
const seed = local('seed.json') as { secondStaff: { email: string; secret: string } };
/** Quick jobs, whose queue the city limit narrows, are Projects' (editions.md §7). */
const HAS_QUICK_JOBS = specEdition(process.env) !== 'materials';

/** The second Ops member's session, through Identity's staff test hook. */
async function secondStaff(): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${env.ops!.IDENTITY_URL}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  expect(res.ok).toBe(true);
  const body = (await res.json()) as { sessionToken: string; staff: { userId: string } };
  return { token: body.sessionToken, userId: body.staff.userId };
}

/**
 * Back to every city after the run, in the local database (widening takes two admins and the
 * stack seeds one): the other specs' second person works in every city.
 */
async function everyCityAgain(userId: string) {
  const url = new URL(process.env.ADMIN_DATABASE_URL ?? env.identity!.DATABASE_URL!);
  if (!process.env.ADMIN_DATABASE_URL) {
    url.username = 'postgres';
    url.password = 'postgres';
  }
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`only a local database is changed, not ${url.hostname}`);
  }
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query('delete from identity.staff_city_widenings where user_id = $1', [userId]);
    await client.query('delete from identity.staff_cities where user_id = $1', [userId]);
  } finally {
    await client.end();
  }
}

test('Ops see each city’s readiness, and pause and resume one', async ({ page }) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Cities', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Cities', level: 1 })).toBeVisible();
  const row = (slug: string) => page.locator(`tr[data-city="${slug}"]`);
  await expect(row('bengaluru')).toContainText('Live');
  await expect(row('hyderabad')).toContainText('36AAAAA0000A1Z5');
  await expect(row('hyderabad')).toContainText('Telangana (36)');
  await expect(row('chennai')).toContainText('Coming soon');
  await noSeriousViolations(page);

  await row('hyderabad').getByRole('button', { name: 'Pause Hyderabad' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'City paused' })).toBeVisible();
  await expect(row('hyderabad')).toContainText('Paused');
  await row('hyderabad').getByRole('button', { name: 'Resume Hyderabad' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'City launched' })).toBeVisible();
  await expect(row('hyderabad')).toContainText('Live');
  await noSeriousViolations(page);
});

test('a staff member limited to Hyderabad sees no Bengaluru work, from core-api', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page);
  const everyCity = HAS_QUICK_JOBS
    ? await coreApi(await staffSession(page)).GET('/admin/quick-jobs', { params: { query: {} } })
    : null;
  if (everyCity) expect(everyCity.response.status).toBe(200);
  const second = await secondStaff();

  // The admin limits the second Ops member to Hyderabad on the staff page, audited by Identity.
  await page.goto('/admin/staff');
  const row = page.getByRole('row').filter({ hasText: second.userId });
  await expect(row.getByRole('checkbox', { name: 'Hyderabad' })).toBeVisible();
  await noSeriousViolations(page);
  try {
    await row.getByRole('radio', { name: 'These cities:' }).check();
    for (const box of await row.getByRole('checkbox').all()) await box.uncheck();
    // None ticked is refused, never read as every city.
    await row.getByRole('button', { name: /^Save cities for/ }).click();
    await expect(page.getByText('Tick at least one city, or choose every city.')).toBeVisible();
    await row.getByRole('checkbox', { name: 'Hyderabad' }).check();
    await row.getByRole('button', { name: /^Save cities for/ }).click();
    await expect(page.getByText(/Cities saved: hyderabad/)).toBeVisible();
    if (!everyCity) return;

    // Their new session carries the scope; core-api holds back Bengaluru's work.
    const { token } = await secondStaff();
    const scoped = await coreApi(token).GET('/admin/quick-jobs', { params: { query: {} } });
    expect(scoped.response.status).toBe(200);
    const bengaluru = (everyCity.data?.jobs ?? []).filter((j) => /^560/.test(j.pincode));
    expect(scoped.data?.jobs.filter((j) => /^560/.test(j.pincode))).toEqual([]);
    if (bengaluru[0]) {
      const one = await coreApi(token).GET('/admin/quick-jobs/{id}', {
        params: { path: { id: bengaluru[0].id } },
      });
      expect(one.response.status).toBe(404);
    }
  } finally {
    await everyCityAgain(second.userId);
  }
});

test('Finance sees GSTR-8 by state with each state’s registration', async ({ page }) => {
  await signIn(page);
  await page.goto('/finance/tax');
  await expect(page.getByRole('heading', { name: 'Tax returns', level: 1 })).toBeVisible();
  await page.getByLabel('State').first().selectOption('36');
  await page.getByRole('button', { name: 'Show' }).first().click();
  await expect(page).toHaveURL(/[?&]state=36/);
  await expect(page.getByRole('table', { name: /GSTR-8 by state/ })).toBeVisible();
  await noSeriousViolations(page);
});
