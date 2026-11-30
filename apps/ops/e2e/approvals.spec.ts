// R3-27 (docs/design/adaptability.md §6.2, §6.2.2): an admin drafts an approval policy in the
// editor and replays it over the last 30 days; a second admin activates it. The admin delegates
// in the Delegations screen and ends it early. A promotion over the first band waits for its
// approver, Farhan; Omar decides it as his delegate and it is recorded as "Omar for Farhan". A
// promotion over the second band waits for Sana; past its SLA it escalates to Omar, who decides it.
// Promotions are Materials' (editions.md §2): without Materials the requests are two vendors'
// approvals (shared, network.vendor.activate), told apart by this spec's own trades instead of
// budget bands: a vendor of the first trade waits for Farhan, one of the second for Sana.
//
// The local stack signs in one person through the mock IdP (the admin) and one through the staff
// test hook (Omar, ops2): the requester never decides, so the approvers the policy names are two
// seeded staff who never sign in here (Farhan Finance, Sana Support). Farhan's delegation to Omar
// is therefore written to the local database, as Farhan would make it; the delegation screens
// are driven by the admin. Omar is given the admin role for the run (a policy's second person
// holds config:activate and approvals:policies:manage) and his own roles are put back after. The
// SLA's hour is moved into the past in the local database, and the server's sweep (every 2
// seconds on the local stack) escalates it. Each run uses bands of its own, so no other spec's
// promotion meets the policy (without Materials, trades no other spec's vendor has), and retires
// its policy, ends its promotions and delegations after.
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import pg from 'pg';
import {
  coreApi,
  identityApi,
  noSeriousViolations,
  signIn,
  staffSession,
  userToken,
} from './support';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8')) as Record<
    string,
    Record<string, string>
  >;
const env = local('env.json');
const seed = local('seed.json') as unknown as { secondStaff: { email: string; secret: string } };
const OPS = process.env.OPS_URL ?? 'http://localhost:3003';
/** Promotions with Materials; without it, a vendor's approval, which every edition has. */
const WITH_PROMOTIONS = specEdition(process.env) !== 'projects';
const PROCESS = WITH_PROMOTIONS ? 'pricing.promotion.activate' : 'network.vendor.activate';
/** The approval page's heading: the process's name. */
const PROCESS_NAME = WITH_PROMOTIONS ? 'Promotion going live' : 'Vendor approval';
/** This spec's own trades: only its vendors carry them, so no other approval meets the policy. */
const TRADES = ['e2e_approvals_first', 'e2e_approvals_second'] as const;
const KIND = 'approval_policy';
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Where a saved policy lands: its history, a draft for a second admin. */
const DRAFTED = new RegExp(
  `/approval_policy/${PROCESS.replaceAll('.', '\\.')}\\?notice=item_drafted$`,
);

/** Omar's (ops2's) session and roles, through Identity's staff test hook. */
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

/** core-api's local database as its owner; only a local one is ever changed. */
async function withDatabase<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(process.env.ADMIN_DATABASE_URL ?? env['core-api']!.DATABASE_URL!);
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
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Farhan's delegation to Omar for the process, as Farhan would make it (he never signs in). */
async function delegateAs(delegatorId: string, delegateId: string): Promise<string> {
  const id = `apd_${Array.from({ length: 26 }, () => CROCKFORD[randomInt(32)]).join('')}`;
  await withDatabase((db) =>
    db.query(
      `insert into core_api.approval_delegations
         (id, delegator_id, delegate_id, process, starts_at, ends_at, permissions, cities, note,
          created_at)
       values ($1, $2, $3, $4, now() - interval '1 minute', now() + interval '1 day', '{}', null,
               'E2E: Farhan away', now())`,
      [id, delegatorId, delegateId, PROCESS],
    ),
  );
  return id;
}

/** The open step's SLA passes: opened two hours ago, due an hour ago. */
async function pastDue(approvalId: string): Promise<void> {
  await withDatabase((db) =>
    db.query(
      `update core_api.approval_steps
          set opened_at = now() - interval '2 hours', due_at = now() - interval '1 hour'
        where instance_id = $1 and status = 'open'`,
      [approvalId],
    ),
  );
}

/** Paise as the editor takes rupees: "5001234.57". */
const rupeesText = (paise: number) =>
  `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
/** A `datetime-local` value in India time, `ms` from now. */
const istFromNow = (ms: number) =>
  new Date(Date.now() + ms + 330 * 60_000).toISOString().slice(0, 16);
const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

type Api = ReturnType<typeof coreApi>;
type Refusal = { code: string; details: { approvalId: string } };

/**
 * A vendor of `trade` applies (a customer's new business whose checks clear, as design.spec makes
 * an architect) and the admin approves it: the policy's answer.
 */
async function vendorAsked(admin: Api, trade: string, run: string): Promise<Refusal> {
  const short = trade.slice('e2e_approvals_'.length);
  const added = await admin.POST('/admin/network/trades', {
    body: { code: trade, name: `E2E approvals ${short}` },
  });
  expect([201, 409], JSON.stringify(added.error)).toContain(added.response.status);
  const name = `E2E Approvals ${short} ${run}`;
  const token = await userToken(`ops-approvals-${short}-${run}@example.com`);
  const org = await identityApi(token).POST('/v1/orgs', {
    body: { kind: 'vendor', displayName: name },
  });
  expect(org.error, JSON.stringify(org.error)).toBeUndefined();
  const orgId = org.data!.id;
  await identityApi(token).POST('/v1/me/active-org', { body: { orgId } });
  const vendor = coreApi(token);
  const path = { params: { path: { orgId } } };
  const applied = await vendor.PUT('/v1/orgs/{orgId}/network', {
    ...path,
    body: {
      legalName: `${name} LLP`,
      businessType: 'llp',
      pan: 'AAKFI4321P',
      gstClassification: 'registered',
      gstin: '29AAKFI4321P1Z5',
      suppliesMaterials: false,
      trades: [trade],
      servicePincodes: ['560038'],
      maxConcurrentJobs: 2,
      registeredAddress: {
        line1: '9 Double Road, Indiranagar',
        line2: null,
        city: 'Bengaluru',
        state: 'KA',
        pincode: '560038',
      },
    },
  });
  expect(applied.response.status, JSON.stringify(applied.error)).toBeLessThan(300);
  await vendor.POST('/v1/orgs/{orgId}/network/background-check', {
    ...path,
    body: {
      consent: true,
      noticeVersion: 'bgv-2026-10',
      subject: {
        fullName: 'Asha Rao',
        dateOfBirth: '1986-04-02',
        address: '9 Double Road, Indiranagar, Bengaluru 560038',
        idType: 'pan',
        idNumber: 'BQRPI7781K',
      },
    },
  });
  await expect
    .poll(
      async () => (await vendor.GET('/v1/orgs/{orgId}/network', path)).data?.latestCheck?.status,
    )
    .toBe('clear');
  await vendor.POST('/v1/orgs/{orgId}/network/submit', path);
  const decided = await admin.POST('/admin/network/parties/{orgId}/decision', {
    ...path,
    body: { decision: 'approve', note: 'E2E: the checks are clear.' },
  });
  return (decided.error as unknown as { error: Refusal }).error;
}

test('a delegated approval is recorded as "X for Y", and a breached step escalates', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  await signIn(page);
  const adminToken = await staffSession(page);
  const admin = coreApi(adminToken);
  const staff = (await identityApi(adminToken).GET('/admin/staff')).data!.staff;
  const named = (name: string) => {
    const found = staff.find((s) => s.displayName === name);
    expect(found, name).toBeDefined();
    return found!;
  };
  const asha = named('Asha Admin');
  const farhan = named('Farhan Finance');
  const sana = named('Sana Support');
  const omar = await secondStaff();
  const roles = (userId: string, set: readonly string[]) =>
    identityApi(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId } },
      body: { roles: [...set] as never },
    });

  // Bands of one paisa each, this run's own: no other promotion meets them.
  const run = `${Date.now()}`.slice(-8);
  const first = 500_000_000 + randomInt(1_000_000) * 2;
  const second = first + 1;
  const promotions: string[] = [];
  const approvals: string[] = [];
  const delegations: string[] = [];
  let other: BrowserContext | undefined;

  /** {Brand}'s promotion with this budget, activated by the admin: the policy's answer. */
  async function promotionAsked(budgetPaise: number, code: string): Promise<Refusal> {
    const created = await admin.POST('/admin/pricing/promotions', {
      body: {
        name: `E2E approvals ${code}`,
        kind: 'coupon',
        code,
        benefit: { kind: 'percent', bps: 500, capPaise: '50000' },
        minGoodsPaise: '0',
        scope: {},
        startsAt: new Date(Date.now() - HOUR_MS).toISOString(),
        endsAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
        budgetPaise: String(budgetPaise),
        perCustomer: 1,
        totalUses: null,
        ownerRef: null,
      } as never,
    });
    expect(created.response.status, JSON.stringify(created.error)).toBe(201);
    promotions.push(created.data!.id);
    const activated = await admin.POST('/admin/pricing/promotions/{id}/status', {
      params: { path: { id: created.data!.id } },
      body: { move: 'activate', version: created.data!.version },
    });
    return (activated.error as unknown as { error: Refusal }).error;
  }
  /** The run's request in the first or second band (or trade): its approval's id. */
  async function asked(which: 0 | 1): Promise<string> {
    const error = WITH_PROMOTIONS
      ? await promotionAsked([first, second][which]!, `E2E${'AB'[which]}${run}`)
      : await vendorAsked(admin, TRADES[which], run);
    expect(error.code).toBe('APPROVAL_OPENED');
    approvals.push(error.details.approvalId);
    return error.details.approvalId;
  }
  const approval = async (id: string) =>
    (await admin.GET('/admin/approvals/{id}', { params: { path: { id } } })).data!;

  try {
    expect((await roles(omar.userId, [...omar.roles, 'admin'])).response.status).toBe(200);
    const theirs = await secondStaff();
    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();

    // The admin drafts the policy in the editor: two one-paisa bands, Farhan approves the first;
    // Sana the second, escalating to Omar past a one-hour SLA.
    await page.goto(`/settings/customise/${KIND}`);
    await expect(page.getByRole('heading', { name: 'Approval policy', level: 1 })).toBeVisible();
    const form = page.getByRole('form', { name: 'New approval policy' });
    await form.getByLabel('Process', { exact: true }).selectOption(PROCESS);
    const rule = (n: number) => form.getByRole('group', { name: `Rule ${n}`, exact: true });
    const stage = (n: number) =>
      form.getByRole('group', { name: `Rule ${n}, stage 1`, exact: true });
    /** Rule n's condition: its one-paisa budget band, or its trade. */
    const within = async (n: 1 | 2, paise: number) => {
      if (!WITH_PROMOTIONS) {
        await rule(n)
          .getByLabel('Trades (optional)')
          .fill(TRADES[n - 1]!);
        return;
      }
      await rule(n).getByLabel('From, rupees (optional)').fill(rupeesText(paise));
      await rule(n)
        .getByLabel('Below, rupees (optional)')
        .fill(rupeesText(paise + 1));
    };
    await rule(1).getByLabel('Rule name (optional)').fill(`E2E delegated ${run}`);
    await within(1, first);
    await stage(1).getByLabel('Approver 1: decided by').selectOption('staff');
    await stage(1).getByLabel('Approver 1: staff user ids').fill(farhan.userId);
    await form.getByRole('button', { name: 'Add a rule after rule 1' }).click();
    await rule(2).getByLabel('Rule name (optional)').fill(`E2E breach ${run}`);
    await within(2, second);
    await stage(2).getByLabel('Approver 1: decided by').selectOption('staff');
    await stage(2).getByLabel('Approver 1: staff user ids').fill(sana.userId);
    await stage(2).getByLabel('SLA, hours').fill('1');
    await stage(2).getByLabel('Past the SLA, escalate: someone else may decide too').check();
    await stage(2).getByLabel('Escalation: decided by').selectOption('staff');
    await stage(2).getByLabel('Escalation: staff user ids').fill(omar.userId);
    await noSeriousViolations(page);
    await form.getByRole('button', { name: 'Save approval policy' }).click();
    await expect(page).toHaveURL(DRAFTED);
    const history = await admin.GET('/admin/customise/history/{kind}/{key}', {
      params: { path: { kind: KIND, key: PROCESS } },
    });
    const drafted = history.data!.items.find(
      (i) =>
        i.status === 'draft' &&
        (i.body as { rules: { label?: string }[] }).rules[0]?.label === `E2E delegated ${run}`,
    )!;
    expect(drafted).toBeDefined();

    // Its replay over the last 30 days, read only, on its history card.
    await page
      .getByRole('link', { name: `Replay revision ${drafted.revision} over the last 30 days` })
      .click();
    await expect(page.getByRole('heading', { name: 'Replay: the last 30 days' })).toBeVisible();
    await expect(page.getByText(/requests? recorded from/)).toBeVisible();
    await noSeriousViolations(page);

    // A second admin, Omar, previews it (A6: an approval change is activated only after a fresh
    // preview, its 30-day replay) and activates it on Approvals.
    await them.goto('/settings/approvals');
    const waiting = them
      .getByRole('row')
      .filter({ hasText: PROCESS })
      .filter({ hasText: `revision ${drafted.revision}` });
    await expect(
      waiting.getByText('Activating it needs a preview of it from the last 24 hours.'),
    ).toBeVisible();
    await waiting.getByRole('button', { name: /^Preview/ }).click();
    await expect(them.getByRole('heading', { name: 'Preview', level: 1 })).toBeVisible();
    await expect(notice(them, 'Preview made and kept.')).toBeVisible();
    await expect(them.getByRole('heading', { name: 'The last 30 days replayed' })).toBeVisible();
    await noSeriousViolations(them);
    await them.getByRole('link', { name: 'Back', exact: true }).click();
    await waiting.locator('summary', { hasText: 'Activate…' }).click();
    await waiting.getByRole('button', { name: /^Yes, activate/ }).click();
    await expect(notice(them, 'Activated.')).toBeVisible();

    // The admin delegates on the Delegations screen, sees it running, and ends it early.
    await page.goto('/settings/approvals');
    await page.getByRole('link', { name: 'Delegations', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Delegations', level: 1 })).toBeVisible();
    await page.getByLabel('Delegate (staff user id)').fill(omar.userId);
    await page.getByLabel('Process', { exact: true }).selectOption(PROCESS);
    await page.getByLabel('Ends (India time)').fill(istFromNow(2 * DAY_MS));
    await page.getByRole('button', { name: 'Delegate', exact: true }).click();
    await expect(notice(page, 'Delegation saved.')).toBeVisible();
    const given = page
      .getByRole('table', { name: 'Delegations you gave' })
      .getByRole('row')
      .filter({ hasText: 'Omar Ops' });
    await expect(given.first()).toContainText('Running');
    const received = await coreApi(theirs.token).GET('/admin/approvals/delegations');
    const mine = received.data!.delegations.filter(
      (d) => d.delegatorId === asha.userId && d.delegateId === omar.userId,
    );
    expect(mine.length).toBeGreaterThan(0);
    delegations.push(...mine.map((d) => d.id));
    await noSeriousViolations(page);
    for (let left = await given.count(); left > 0; left -= 1) {
      await given
        .first()
        .getByRole('button', { name: /^End now/ })
        .click();
      await expect(notice(page, 'Delegation ended.')).toBeVisible();
    }
    await expect(given).toHaveCount(0);

    // A promotion over the first band (a vendor of the first trade) waits for Farhan; the admin
    // sees it among their requests.
    const delegated = await asked(0);
    await page.goto('/settings/approvals');
    await expect(page.locator(`tr[data-request="${delegated}"]`)).toContainText(
      'Waiting for approval',
    );

    // Farhan delegates to Omar, who finds it in his queue and approves it for Farhan.
    delegations.push(await delegateAs(farhan.userId, omar.userId));
    await them.goto('/settings/approvals');
    const row = them.locator(`tr[data-approval="${delegated}"]`);
    await expect(row).toContainText('As delegate for Farhan Finance');
    await noSeriousViolations(them);
    await row.getByRole('link').first().click();
    await expect(them.getByRole('heading', { name: PROCESS_NAME, level: 1 })).toBeVisible();
    await expect(them.getByRole('heading', { name: 'What was asked' })).toBeVisible();
    await expect(them.getByText(/You decide as delegate for Farhan Finance/)).toBeVisible();
    await noSeriousViolations(them);
    await them.getByLabel(/^Note/).fill('E2E: the budget is as agreed.');
    await them.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(notice(them, 'Approved.')).toBeVisible();
    await expect(them.getByText(/Approved by You for Farhan Finance/)).toBeVisible();

    // Recorded as "Omar for Farhan", and carried out.
    await expect.poll(async () => (await approval(delegated)).status).toBe('done');
    expect((await approval(delegated)).steps[0]!.approvals).toMatchObject([
      { by: omar.userId, for: farhan.userId, note: 'E2E: the budget is as agreed.' },
    ]);
    await page.goto(`/settings/approvals/${delegated}`);
    await expect(page.getByText(/Approved by Omar Ops for Farhan Finance/)).toBeVisible();

    // A promotion over the second band (a vendor of the second trade) waits for Sana, not Omar ...
    const breached = await asked(1);
    const queue = async () =>
      ((await coreApi(theirs.token).GET('/admin/approvals/steps/mine')).data?.approvals ?? []).map(
        (a) => a.id,
      );
    expect(await queue()).not.toContain(breached);

    // ... until its SLA passes: the sweep escalates it to Omar.
    await pastDue(breached);
    await expect
      .poll(async () => (await approval(breached)).steps[0]!.escalatedAt, { timeout: 60_000 })
      .not.toBeNull();
    expect(await queue()).toContain(breached);
    await them.goto('/settings/approvals');
    const late = them.locator(`tr[data-approval="${breached}"]`);
    await expect(late).toContainText('Past due');
    await expect(late).toContainText('Escalated');
    await late.getByRole('link').first().click();
    await them.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(notice(them, 'Approved.')).toBeVisible();
    await expect.poll(async () => (await approval(breached)).status).toBe('done');
    expect((await approval(breached)).steps[0]!.approvals).toMatchObject([
      { by: omar.userId, for: null },
    ]);
  } finally {
    await other?.close();
    // The run's policy retired (or its draft withdrawn) while Omar is still an admin: retiring a
    // policy takes two people as making it does (CD-7, R3-11 ADAPT-1), so the admin asks and
    // Omar confirms. Then the shipped policy applies again.
    const confirmer = await secondStaff().catch(() => null);
    const history = await admin.GET('/admin/customise/history/{kind}/{key}', {
      params: { path: { kind: KIND, key: PROCESS } },
    });
    for (const item of history.data?.items ?? []) {
      const label = (item.body as { rules?: { label?: string }[] }).rules?.[0]?.label;
      if (label !== `E2E delegated ${run}`) continue;
      if (item.status === 'active' || item.status === 'draft') {
        const asked = await admin.POST('/admin/customise/items/{id}/withdraw', {
          params: { path: { id: item.id } },
        });
        if (item.status === 'active' && asked.data?.status === 'draft' && confirmer) {
          await coreApi(confirmer.token).POST('/admin/customise/items/{id}/activate', {
            params: { path: { id: asked.data.id } },
          });
        }
      }
    }
    // Omar's own roles back: the admin role must not outlive the run.
    await roles(omar.userId, omar.roles);
    for (const id of approvals) {
      await admin.POST('/admin/approvals/{id}/withdraw', { params: { path: { id } } });
    }
    for (const id of promotions) {
      const current = await admin.GET('/admin/pricing/promotions/{id}', {
        params: { path: { id } },
      });
      if (current.data && current.data.status === 'active') {
        await admin.POST('/admin/pricing/promotions/{id}/status', {
          params: { path: { id } },
          body: { move: 'end', version: current.data.version },
        });
      }
    }
    for (const id of delegations) {
      await admin.POST('/admin/approvals/delegations/{id}/revoke', { params: { path: { id } } });
    }
  }
});
