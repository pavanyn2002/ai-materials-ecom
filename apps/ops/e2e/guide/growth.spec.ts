// The guide's growth flow: a walk-in lead logged, summarised, qualified, followed up and counted on
// the pipeline; a coupon made and activated; the referral reward changed; and an automation built
// in the rule builder, dry-run and activated by a second person. Derived from crm.spec.ts, ai.spec.ts
// (the lead's summary), promotions.spec.ts, referrals.spec.ts and automations.spec.ts. As they do,
// the coupon is ended, the programme's values put back and the automation retired at the end, and
// the second Ops member holds the admin role for the run only.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { coreApi, signIn, staffSession } from '../support';
import {
  guide,
  istDay,
  notice,
  OPS,
  seededAdmin,
  secondStaff,
  setRoles,
  unitOfRun,
} from './guide-kit';

const shot = guide('growth');
const REWARD = 'Each customer’s coupon, rupees';
/** Coupons and promotions are the shop's (editions.md E-D8): not in the Projects edition. */
const HAS_PROMOTIONS = specEdition(process.env) !== 'projects';

type Programme =
  CoreApiPaths['/admin/growth/settings']['get']['responses'][200]['content']['application/json'];

/** 11:00 India time two days on, as a datetime-local value. */
const inTwoDays = () => istDay(2, '11:00');

async function workALead(page: Page) {
  const modules = page.getByRole('navigation', { name: 'Ops modules' });
  await modules.getByRole('link', { name: 'Lead inbox', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lead inbox', level: 1 })).toBeVisible();
  await shot(
    page,
    1,
    'Work the lead inbox',
    'Every enquiry from the website, the phone and walk-ins lands here. Views show all open leads, your own, those overdue for a first response and follow-ups due.',
  );

  const name = 'Rohan Kulkarni';
  await page.getByLabel('How they reached us', { exact: true }).selectOption('walk_in');
  await page
    .getByLabel('Phone number', { exact: true })
    .fill(`+9198${String(Date.now()).slice(-8)}`);
  await page.getByLabel('Name (optional)', { exact: true }).fill(name);
  await page.getByLabel('City (optional)', { exact: true }).fill('Bengaluru');
  await page.getByRole('button', { name: 'Log the lead', exact: true }).click();
  await expect(page).toHaveURL(/\/crm\/led_[0-9A-Z]{26}\?notice=lead_logged/);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Summarise this lead' }).click();
  const panel = page.getByRole('region', { name: 'Summary' });
  await expect(panel.getByText('Drafted by AI.')).toBeVisible();
  await expect(panel.getByText('Next step', { exact: true })).toBeVisible();
  await shot(
    page,
    2,
    'Log a walk-in and get a summary',
    'Log a visitor with their phone number; each number has one open lead. Ask for a summary and a suggested next step, marked as a draft for you to check.',
  );

  await page.getByRole('radio', { name: 'Internal note', exact: true }).check();
  await page
    .getByLabel('What happened', { exact: true })
    .fill('Wants the kitchen retiled before Diwali.');
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  await expect(notice(page, 'Note added to the timeline.')).toBeVisible();
  await page.getByLabel('Budget', { exact: true }).selectOption('3l_7l');
  await page.getByLabel('Timeline to start', { exact: true }).selectOption('within_1m');
  await page.getByLabel('Property type', { exact: true }).selectOption('apartment');
  await page.getByLabel('Services in scope', { exact: true }).fill('tiling');
  await page
    .getByLabel('Brief', { exact: true })
    .fill('Kitchen and two bathrooms in a 2BHK apartment in HSR Layout; vitrified tiles.');
  await page.getByRole('button', { name: 'Save qualification', exact: true }).click();
  await expect(notice(page, 'Qualification saved.')).toBeVisible();
  const moveTo = page.getByLabel('Move to', { exact: true });
  await moveTo.selectOption('contacted');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByText('New → Contacted', { exact: true })).toBeVisible();
  await moveTo.selectOption('qualified');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByText('Contacted → Qualified', { exact: true })).toBeVisible();
  await page.getByLabel('Follow up at (India time)', { exact: true }).fill(inTwoDays());
  await page.getByLabel('Note (optional)', { exact: true }).fill('Call after the measurement.');
  await page.getByRole('button', { name: 'Set follow-up', exact: true }).click();
  await expect(notice(page, 'Follow-up set.')).toBeVisible();
  await shot(
    page,
    3,
    'Qualify the lead and plan the follow-up',
    'Record the budget, timeline, property and services, move the lead through its stages and set the next follow-up. Every step is kept on the timeline.',
    { fullPage: true },
  );

  await page.getByRole('link', { name: '← Lead inbox', exact: true }).click();
  await page.getByRole('link', { name: 'Pipeline', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pipeline', level: 1 })).toBeVisible();
  const qualified = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: 'Qualified', exact: true }) });
  await expect(qualified.getByRole('cell').first()).not.toHaveText('0');
  await shot(
    page,
    4,
    'Read the pipeline',
    'The pipeline counts leads at each stage. Open a stage to see its leads in the inbox.',
  );
}

/** Coupon codes as shops print them, one per attempt. */
const COUPONS = ['DIWALI10', 'DEEPAVALI10', 'FESTIVE10', 'TILES10'];

async function runACoupon(page: Page): Promise<string> {
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Promotions', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'New promotion', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New promotion', level: 1 })).toBeVisible();
  // A coupon's code is unique while it runs: the offer's own on the first attempt, another on a
  // retry (which runs on the same database).
  const code = COUPONS[test.info().retry % COUPONS.length]!;
  const name = 'Diwali tiling offer';
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Kind', { exact: true }).selectOption('coupon');
  await page.getByLabel('Coupon code', { exact: true }).fill(code.toLowerCase());
  await page.getByLabel('Discount, percent', { exact: true }).fill('10');
  await page.getByLabel('Cap on the percentage, rupees (optional)', { exact: true }).fill('500');
  await page.getByLabel('Starts', { exact: true }).fill(istDay(-1, '00:00'));
  await page.getByLabel('Ends', { exact: true }).fill(istDay(30, '23:59'));
  await page.getByLabel('Budget, rupees', { exact: true }).fill('10000');
  await shot(
    page,
    5,
    'Make a coupon',
    'Name the promotion, give the coupon code, the discount and its cap, the dates it runs and the budget it may spend. It saves as a draft.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Save as a draft', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/promotions\/prm_[0-9A-Z]{26}\?notice=promotion_created/);
  const id = /prm_[0-9A-Z]{26}/.exec(page.url())![0];
  await expect(page.getByText('10% up to ₹500', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  await expect(notice(page, 'Active: customers get it')).toBeVisible();
  await expect(page.locator('[data-slot="page-head"] [data-slot="badge"]')).toHaveText('Active');
  await expect(page.getByRole('heading', { name: 'Change it while it runs' })).toBeVisible();
  await shot(
    page,
    6,
    'Activate it',
    'Once active, customers can use the coupon and its terms are fixed. You can still pause it or change what is allowed while it runs.',
  );
  return id;
}

async function changeTheReward(page: Page, before: Programme) {
  const reward = before.customerRewardPaise === '30000' ? '275' : '300';
  await page
    .getByRole('navigation', { name: 'Ops modules' })
    .getByRole('link', { name: 'Referrals', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Referrals', level: 1 })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Referrals and the programme' })
    .getByRole('link', { name: 'Programme settings', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Referral programme', level: 1 })).toBeVisible();
  await page.getByLabel(REWARD, { exact: true }).fill(reward);
  await page.getByRole('button', { name: 'Save the programme', exact: true }).click();
  await expect(notice(page, 'Programme saved as a new version.')).toBeVisible();
  await expect(page.getByText(`each get a ₹${reward} coupon`)).toBeVisible();
  // The head's version moves on from the one the page showed (referrals.spec reads it so).
  await expect(page.locator('[data-slot="page-head"] [data-slot="head-counts"]')).toHaveText(
    `Version ${before.version + 1}`,
  );
  await shot(
    page,
    7,
    'Set the referral rewards',
    'Change what a customer and the friend they refer each receive. Each save makes a new version, numbered at the top right (until the first save the platform’s defaults apply), and the page says what the programme now gives.',
    { fullPage: true },
  );
}

async function revisions(token: string, key: string) {
  const history = await coreApi(token).GET('/admin/customise/history/{kind}/{key}', {
    params: { path: { kind: 'automation', key } },
  });
  return history.data?.items ?? [];
}

test('guide: work leads, run promotions and automate follow-ups', async ({ page, browser }) => {
  test.setTimeout(240_000);
  // A rule's key is new on every attempt (automations.spec); its name reads as staff would write it.
  const key = `crm.idle_leads_${unitOfRun()}`;
  const ruleName = 'Idle leads to the next agent';
  await signIn(page);
  const adminToken = await staffSession(page);
  const admin = await seededAdmin(adminToken);
  const second = await secondStaff();
  const before = (await coreApi(adminToken).GET('/admin/growth/settings')).data!;
  let couponId: string | undefined;
  let other: BrowserContext | undefined;

  try {
    await workALead(page);
    if (HAS_PROMOTIONS) couponId = await runACoupon(page);
    await changeTheReward(page, before);

    // An automation: a lead idle past its first response is assigned round robin.
    expect(
      (await setRoles(adminToken, second.userId, [...second.roles, 'admin'])).response.status,
    ).toBe(200);
    const theirs = await secondStaff();
    await page.goto('/settings/customise');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .locator('a[href="/settings/automations"]')
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
    await page.getByRole('link', { name: 'New automation', exact: true }).click();
    const builder = page.getByRole('form', { name: 'New automation' });
    await builder.getByLabel('Name', { exact: true }).fill(ruleName);
    await builder.getByLabel('Key', { exact: true }).fill(key);
    await builder.getByLabel('Event', { exact: true }).selectOption('crm.lead.sla_breached.v1');
    await builder.getByRole('button', { name: 'Add a condition' }).click();
    const condition = builder.getByRole('group', { name: 'Condition 1' });
    await condition.getByLabel('Field', { exact: true }).fill('record.state');
    await condition.getByLabel('Test', { exact: true }).selectOption('eq');
    await condition.getByLabel('Value', { exact: true }).fill('new');
    const assign = builder.getByRole('group', { name: /^Action 1:/ });
    await expect(assign.getByLabel('Do', { exact: true })).toHaveValue('assign');
    await assign.getByLabel('Assign', { exact: true }).selectOption('lead');
    await assign.getByLabel('How', { exact: true }).selectOption('round_robin');
    await assign.getByRole('checkbox', { name: new RegExp(admin.userId) }).check();
    await assign.getByRole('checkbox', { name: new RegExp(second.userId) }).check();
    await builder.getByRole('button', { name: 'Add an action' }).click();
    const followUp = builder.getByRole('group', { name: /^Action 2:/ });
    await followUp.getByLabel('Do', { exact: true }).selectOption('set_field');
    await followUp.getByLabel('Field', { exact: true }).fill('core:lead_follow_up_hours');
    await followUp.getByLabel('Hours from the run', { exact: true }).fill('2');
    await expect(builder.getByText(/waits on Approvals for a second person/)).toBeVisible();
    await shot(
      page,
      8,
      'Build an automation without code',
      'Choose the event a rule starts on, the conditions it checks and the actions it takes: here, a lead nobody has answered in time goes to the next agent and gets a follow-up.',
      { fullPage: true },
    );
    await builder.getByRole('button', { name: 'Dry run over the last 7 days' }).click();
    const dry = builder.getByRole('region', { name: 'Dry run, last 7 days' });
    await expect(dry).toContainText(/in the last 7 days|No events in the last 7 days/);
    await expect(dry).toContainText('the rule would');
    await shot(
      page,
      9,
      'Dry-run it first',
      'The dry run replays the last seven days and says what the rule would have done, without doing anything. On a new platform no lead has waited too long yet, so it says the rule would not have run.',
      { target: dry },
    );
    await builder.getByRole('button', { name: 'Save automation' }).click();
    await expect(notice(page, 'Another admin activates it under Approvals')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: ruleName })).toBeVisible();
    await expect(page.getByText('Waiting for approval').first()).toBeVisible();
    await expect(page.getByText('You drafted this, so someone else activates it.')).toBeVisible();
    await shot(
      page,
      10,
      'Save it for a second admin',
      'A rule that changes records waits for a second admin. Its page says in plain words what it will do.',
    );

    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();
    await them.goto(`/settings/automations/${key}`);
    await them.locator('summary', { hasText: 'Activate…' }).first().click();
    await them.getByRole('button', { name: /^Yes, activate/ }).click();
    await expect(notice(them, 'Activated.')).toBeVisible();
    await expect(them.getByText('In force').first()).toBeVisible();
    await expect(them.getByRole('heading', { name: 'Run log' })).toBeVisible();
    await shot(
      them,
      11,
      'A second admin activates it',
      'The second admin activates the rule in their own session. From then on its run log shows each time it acted.',
    );
  } finally {
    const api = coreApi(adminToken);
    // The automation retired: the admin asks and the second person, still an admin, confirms.
    const confirmer = await secondStaff().catch(() => null);
    for (const r of await revisions(adminToken, key)) {
      if (r.status === 'active' || r.status === 'draft') {
        const asked = await api.POST('/admin/customise/items/{id}/withdraw', {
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
    await setRoles(adminToken, second.userId, second.roles);
    if (couponId) {
      const current = await api.GET('/admin/pricing/promotions/{id}', {
        params: { path: { id: couponId } },
      });
      if (current.data && current.data.status !== 'ended') {
        await api.POST('/admin/pricing/promotions/{id}/status', {
          params: { path: { id: couponId } },
          body: { move: 'end', version: current.data.version },
        });
      }
    }
    const current = (await api.GET('/admin/growth/settings')).data;
    if (current && current.version !== before.version) {
      await api.PUT('/admin/growth/settings', { body: { ...before, version: current.version } });
    }
  }
});
