// The console's additions to automations (docs/design/adaptability.md §6.3, §6.3.2; R3-29): the
// 7-day dry run of a rule's body over core-api's own events, read only (nothing assigned, run,
// queued or sent; what an automation caused, older events and the rule's budget held to), and a
// webhook endpoint's test call and secret state, with their permissions.
import type { Permission } from '@platform/authz';
import { newId } from '@platform/kernel';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { crmLeads, outboxEvents } from './schema';
import {
  AutomationBody,
  automationDeliveries,
  automationRuns,
  customNamesOf,
  opsTasks,
  overBudget,
  slotsBetween,
  type Automations,
} from '../src/modules/automations';
import { verifySignature } from '../src/modules/sellerapi';
import { startHarness, type Harness } from './harness';

let h: Harness;
let m: Automations;

beforeAll(async () => {
  h = await startHarness();
  m = coreModules(h.deps).automations;
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.execute(
    sql`truncate automation_deliveries, automation_runs, ops_tasks, automation_webhook_secrets cascade`,
  );
});

const PERMS = [
  'customise:read',
  'customise:manage',
  'webhooks:manage',
  'config:activate',
] as Permission[];
const AUTHOR = { id: 'usr_01M4T0000000000000000AAAAA', permissions: PERMS };
const SECOND = { id: 'usr_01M4T0000000000000000BBBBB', permissions: PERMS };
const AGENTS = ['usr_01M4T000000000000000AGENT1', 'usr_01M4T000000000000000AGENT2'];
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

async function define(kind: string, key: string, body: Record<string, unknown>) {
  const made = await h.deps.customise.create({ kind, key, body }, AUTHOR);
  if (made.status === 'active') return made;
  return h.deps.customise.activate(made.id, SECOND);
}

const ROUND_ROBIN = {
  name: 'Lead idle: share it out',
  when: { kind: 'event', event: 'crm.lead.created.v1' },
  if: { op: 'eq', path: 'record.state', value: 'new' },
  then: [
    { type: 'assign', target: 'lead', strategy: 'round_robin', staff: AGENTS },
    { type: 'set_field', field: 'core:lead_follow_up_hours', value: 2 },
    {
      type: 'create_task',
      title: 'Call the lead',
      assignee: { kind: 'permission', permission: 'crm:manage' },
    },
  ],
};

async function twoLeads() {
  const crm = coreModules(h.deps).crm;
  await crm.ingest({ channel: 'call', phone: '+91 99000 00011' }, { type: 'system' });
  await crm.ingest({ channel: 'call', phone: '+91 99000 00012' }, { type: 'system' });
  return h.service.db
    .select()
    .from(outboxEvents)
    .where(eq(outboxEvents.type, 'crm.lead.created.v1'))
    .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id));
}

const leadIds = (rows: { envelope: unknown }[]) =>
  rows.map((e) => (e.envelope as { data: { leadId: string } }).data.leadId);

describe('the 7-day dry run (§6.3)', () => {
  it('says what a round robin rule would have done, and does none of it', async () => {
    const events = await twoLeads();
    const before = await h.service.db.select().from(crmLeads).orderBy(asc(crmLeads.id));
    const outboxBefore = await h.service.db.select({ id: outboxEvents.id }).from(outboxEvents);

    const result = await m.dryRun.run(AutomationBody.parse(ROUND_ROBIN));

    expect(result).toMatchObject({
      trigger: 'event',
      examined: 2,
      caused: 0,
      matched: 2,
      overBudget: 0,
      truncated: false,
    });
    expect(result.to.getTime() - result.from.getTime()).toBe(7 * DAY_MS);
    expect(result.runs.map((r) => r.recordId)).toEqual(leadIds(events));
    expect(result.runs[0]).toMatchObject({
      eventType: 'crm.lead.created.v1',
      recordType: 'crm_leads',
      status: 'done',
      actions: [
        { type: 'assign', outcome: 'done', detail: AGENTS[0] },
        { type: 'set_field', outcome: 'done', detail: 'core:lead_follow_up_hours' },
        { type: 'create_task', outcome: 'done', detail: 'Call the lead' },
      ],
    });
    expect(result.runs[1]!.actions[0]).toMatchObject({ detail: AGENTS[1] });

    // Read only: no lead moved, no run logged, no call queued, no event raised.
    expect(await h.service.db.select().from(crmLeads).orderBy(asc(crmLeads.id))).toEqual(before);
    expect(await h.service.db.select().from(automationRuns)).toEqual([]);
    expect(await h.service.db.select().from(automationDeliveries)).toEqual([]);
    expect(await h.service.db.select({ id: outboxEvents.id }).from(outboxEvents)).toHaveLength(
      outboxBefore.length,
    );
  });

  it('leaves out events whose condition fails, an automation caused, or older than 7 days', async () => {
    const [first] = await twoLeads();
    // A copy of the first event, as an automation's action would have raised it.
    const envelope = first!.envelope as Record<string, unknown>;
    const id = newId('evt');
    await h.service.db.insert(outboxEvents).values({
      id,
      type: 'crm.lead.created.v1',
      envelope: { ...envelope, id, causedBy: { kind: 'automation', rule: 'x.y', run: 'aru_x' } },
      status: 'published',
      attempts: 0,
      nextAttemptAt: h.clock.now(),
      createdAt: h.clock.now(),
    });
    const none = await m.dryRun.run(
      AutomationBody.parse({ ...ROUND_ROBIN, if: { op: 'eq', path: 'record.state', value: 'x' } }),
    );
    expect(none).toMatchObject({ examined: 3, caused: 1, matched: 0, runs: [] });

    h.clock.advance(8 * DAY_MS);
    expect(await m.dryRun.run(AutomationBody.parse(ROUND_ROBIN))).toMatchObject({
      examined: 0,
      matched: 0,
    });
  });

  it('holds the rule to its budget an hour, and goes on from a saved rule’s runs', async () => {
    await twoLeads();
    const capped = await m.dryRun.run(AutomationBody.parse({ ...ROUND_ROBIN, maxRunsPerHour: 1 }));
    expect(capped).toMatchObject({ matched: 2, overBudget: 1 });
    expect(capped.runs.map((r) => r.status)).toEqual(['done', 'budget_exceeded']);

    // One earlier run of the saved rule: its round robin starts at the second person.
    await h.service.db.insert(automationRuns).values({
      id: newId('aru'),
      ruleKey: 'lead.share',
      ruleItemId: newId('cfi'),
      ruleRevision: 1,
      trigger: 'event',
      triggerId: newId('evt'),
      eventType: 'crm.lead.created.v1',
      status: 'done',
      actions: [],
      createdAt: h.clock.now(),
      finishedAt: h.clock.now(),
    });
    const saved = await m.dryRun.run(AutomationBody.parse(ROUND_ROBIN), 'lead.share');
    expect(saved.runs.map((r) => r.actions[0]!.detail)).toEqual([AGENTS[1], AGENTS[0]]);
  });

  it('says a webhook to an endpoint not in force would fail, and one in force would queue', async () => {
    await twoLeads();
    const body = AutomationBody.parse({
      name: 'Tell the ERP',
      when: { kind: 'event', event: 'crm.lead.created.v1' },
      then: [{ type: 'call_webhook', endpoint: 'erp' }],
    });
    expect((await m.dryRun.run(body)).runs[0]).toMatchObject({
      status: 'failed',
      actions: [{ type: 'call_webhook', outcome: 'failed', code: 'endpoint_not_in_force' }],
    });
    await define('webhook_endpoint', 'erp', { name: 'ERP', url: 'https://hooks.example.com/in' });
    expect((await m.dryRun.run(body)).runs[0]).toMatchObject({
      status: 'done',
      actions: [{ type: 'call_webhook', outcome: 'queued', detail: 'erp' }],
    });
    expect(h.webhooks.sent).toEqual([]);
  });

  it('lists a schedule’s slots in the window', async () => {
    const to = new Date('2026-10-14T06:00:00.000Z');
    const from = new Date(to.getTime() - 7 * DAY_MS);
    // 09:00 IST is 03:30 UTC: seven mornings.
    const slots = slotsBetween('0 9 * * *', from, to, 100)!;
    expect(slots).toHaveLength(7);
    expect(slots.at(-1)!.toISOString()).toBe('2026-10-14T03:30:00.000Z');
    expect(slotsBetween('0 9 * * *', from, to, 3)).toHaveLength(3);
    expect(slotsBetween('*/5 * * * *', from, to, 3)).toBeNull();

    const result = await m.dryRun.run(
      AutomationBody.parse({
        name: 'Morning review',
        when: { kind: 'schedule', cron: '0 9 * * *' },
        then: [
          {
            type: 'create_task',
            title: 'Review the queue',
            assignee: { kind: 'permission', permission: 'projects:manage' },
          },
        ],
      }),
    );
    expect(result).toMatchObject({ trigger: 'schedule', examined: 7, matched: 7 });
    expect(result.runs[0]).toMatchObject({ eventType: null, recordId: null, status: 'done' });
  });

  it('reads a custom field in a condition only for those who may read the field', async () => {
    await twoLeads();
    await define('custom_field', 'crm_leads.budget_band', {
      label: 'Budget band',
      type: 'text',
      personalData: 'none',
      staffRead: ['crm:read'],
      staffWrite: ['crm:manage'],
    });
    const body = AutomationBody.parse({
      name: 'Big budgets',
      when: { kind: 'event', event: 'crm.lead.created.v1' },
      if: {
        all: [
          { op: 'eq', path: 'record.custom.budget_band', value: 'high' },
          { op: 'exists', path: 'record.custom.budget_band' },
        ],
      },
      then: [
        {
          type: 'create_task',
          title: 'Call the lead',
          assignee: { kind: 'permission', permission: 'crm:manage' },
        },
      ],
    });
    expect(customNamesOf(body)).toEqual(['budget_band']);
    // The field's staffRead and the leads' own read permission (crm:read), as its values are read.
    const reader = { permissions: ['customise:read'] };
    const crmReader = { permissions: ['customise:read', 'crm:read'] };
    await expect(m.dryRun.run(body, undefined, reader)).rejects.toMatchObject({
      code: 'FIELD_NOT_READABLE',
      status: 403,
    });
    // A field that is not in force reads as unreadable too (a retired field's values stay).
    const other = AutomationBody.parse({
      ...body,
      if: { op: 'exists', path: 'record.custom.retired_note' },
    });
    await expect(m.dryRun.run(other, undefined, crmReader)).rejects.toMatchObject({
      code: 'FIELD_NOT_READABLE',
    });
    expect(await m.dryRun.run(body, undefined, crmReader)).toMatchObject({
      examined: 2,
      matched: 0,
    });
  });

  it('counts a budget over the hour before each run', () => {
    expect(overBudget([], 10 * HOUR_MS, 1)).toBe(false);
    expect(overBudget([10 * HOUR_MS - 60_000], 10 * HOUR_MS, 1)).toBe(true);
    expect(overBudget([9 * HOUR_MS], 10 * HOUR_MS, 1)).toBe(false);
    expect(overBudget([9.5 * HOUR_MS], 10 * HOUR_MS, 2)).toBe(false);
  });
});

describe('routes: the dry run, a test call and an endpoint’s secret state', () => {
  const inject = (token: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
    h.app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });

  const DRY_RUN = '/admin/automations/dry-run';

  it('dry-runs for Customise readers and answers every problem of a body', async () => {
    await twoLeads();
    const ok = await inject('staff-customise-reader', 'POST', '/admin/automations/dry-run', {
      body: ROUND_ROBIN,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ matched: 2, runs: [{ status: 'done' }, { status: 'done' }] });

    const bad = await inject('staff-customise', 'POST', '/admin/automations/dry-run', {
      body: {
        ...ROUND_ROBIN,
        then: [{ type: 'assign', target: 'lead', strategy: 'named', staff: AGENTS }],
      },
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toMatchObject({
      error: { code: 'ITEM_INVALID', details: { problems: [expect.any(String)] } },
    });
    const off = await inject('staff-customise', 'POST', '/admin/automations/dry-run', {
      body: { ...ROUND_ROBIN, when: { kind: 'event', event: 'crm.lead.closed.v1' } },
    });
    expect(off.statusCode).toBe(422);
    expect(JSON.stringify(off.json())).toContain('is not an event automations start on');
    const customer = await inject('household-owner', 'POST', '/admin/automations/dry-run', {
      body: ROUND_ROBIN,
    });
    expect(customer.statusCode).toBe(403);
    // Staff scoped to cities: it reads every city's events and records.
    const scoped = await inject('staff-customise-hyderabad', 'POST', DRY_RUN, {
      body: ROUND_ROBIN,
    });
    expect(scoped.statusCode).toBe(403);
    expect(scoped.json()).toMatchObject({ error: { code: 'AUTOMATIONS_SCOPED' } });
  });

  it('sends a signed test call to an endpoint in force with a secret, to webhooks:manage only', async () => {
    const url = '/admin/automations/webhook-endpoints/erp/test';
    const SECRET = '/admin/automations/webhook-endpoints/erp/secret';
    const CALLS = '/admin/automations/calls';
    expect((await inject('staff-customise', 'POST', url)).json()).toMatchObject({
      error: { code: 'ENDPOINT_NOT_IN_FORCE' },
    });
    await define('webhook_endpoint', 'erp', { name: 'ERP', url: 'https://hooks.example.com/in' });
    expect((await inject('staff-customise-reader', 'GET', SECRET)).json()).toEqual({ set: false });
    const noSecret = await inject('staff-customise', 'POST', url);
    expect(noSecret.statusCode).toBe(409);
    expect(noSecret.json()).toMatchObject({ error: { code: 'WEBHOOK_NO_SECRET' } });

    const { secret } = await m.outbound.rotateSecret('erp', { id: AUTHOR.id });
    expect((await inject('staff-customise-reader', 'GET', SECRET)).json()).toEqual({ set: true });
    expect((await inject('staff-customise-reader', 'POST', url)).statusCode).toBe(403);
    const sent = await inject('staff-customise', 'POST', url);
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toMatchObject({ delivered: true, statusCode: 200, error: null });
    const [request] = h.webhooks.sent;
    expect(request!.headers['webhook-event']).toBe('automation.test');
    expect(
      verifySignature(
        request!.headers['webhook-signature']!,
        secret,
        request!.body,
        Number(request!.headers['webhook-timestamp']),
      ),
    ).toBe(true);
    expect(JSON.parse(request!.body)).toMatchObject({
      type: 'automation.test',
      data: { endpoint: 'erp', test: true },
    });
    // Not a call of any rule: nothing in the log or the queue.
    expect(await h.service.db.select().from(automationDeliveries)).toEqual([]);

    h.webhooks.answer = () => ({ statusCode: 500, snippet: 'down' });
    expect((await inject('staff-customise', 'POST', url)).json()).toMatchObject({
      delivered: false,
      statusCode: 500,
      error: 'http_500',
    });
    const log = await inject('staff-customise-reader', 'GET', `${CALLS}?endpoint=erp`);
    expect(log.json()).toEqual({ calls: [] });
  });
});

describe('staff scoped to cities (cities.md C7)', () => {
  const HYD = 'staff-customise-hyderabad';
  const READER = 'staff-customise-reader';
  const get = (token: string, url: string) =>
    h.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
  const post = (token: string, url: string) =>
    h.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` } });

  it('refuses them the run log and the calls, which cover every city', async () => {
    for (const url of ['/admin/automations/runs', '/admin/automations/calls']) {
      const scoped = await get(HYD, url);
      expect(scoped.statusCode).toBe(403);
      expect(scoped.json()).toMatchObject({ error: { code: 'AUTOMATIONS_SCOPED' } });
      expect((await get(READER, url)).statusCode).toBe(200);
    }
  });

  it('shows a task for a permission in a city only to its holders in that city', async () => {
    const city = await h.client('staff-admin').POST('/admin/cities', {
      body: { slug: 'hyderabad', name: 'Hyderabad', stateCode: '36', pincodePrefixes: ['500'] },
    });
    expect(city.response.status, JSON.stringify(city.error)).toBe(201);
    const now = h.clock.now();
    const task = (title: string, where: string | null) => ({
      id: newId('otk'),
      title,
      assigneePermission: 'customise:read',
      city: where,
      dueAt: new Date(now.getTime() + HOUR_MS),
      status: 'open' as const,
      ruleKey: 'city.tasks',
      runId: newId('aru'),
      createdAt: now,
    });
    // A rule names a city by its name; the registry's matching places it (C3).
    const hyd = task('Call the Hyderabad lead', 'Hyderabad');
    const pune = task('Call the Pune lead', 'Pune');
    const anywhere = task('Review the queue', null);
    await h.service.db.insert(opsTasks).values([hyd, pune, anywhere]);
    const titles = async (token: string) => {
      const body = (await get(token, '/admin/ops-tasks')).json() as { tasks: { title: string }[] };
      return body.tasks.map((t) => t.title).sort();
    };

    expect(await titles(HYD)).toEqual(['Call the Hyderabad lead', 'Review the queue']);
    expect(await titles(READER)).toEqual([
      'Call the Hyderabad lead',
      'Call the Pune lead',
      'Review the queue',
    ]);
    // Another city's task is not theirs to close either: as if it did not exist.
    expect((await post(HYD, `/admin/ops-tasks/${pune.id}/done`)).statusCode).toBe(404);
    expect((await post(HYD, `/admin/ops-tasks/${hyd.id}/done`)).statusCode).toBe(200);
  });
});
