// The automations console (adaptability.md §6.3, R3-29): a rule from the builder's draft and back,
// what core-api's `automation` kind would refuse said first, a rule, a run and a dry run in words,
// webhook endpoints' drafts, Ops' task queue, where forms return and the refusals in words.
import { describe, expect, it } from 'vitest';
import {
  automationError,
  automationsPath,
  codeWords,
  dryRunSummary,
  endpointDraftFrom,
  endpointUrlOk,
  everyProblemOf,
  mayReplay,
  outcomeWords,
  recordHref,
  runCounts,
  taskDue,
  taskFor,
  taskStatusOf,
  testSendWords,
  type DryRunResult,
} from '../src/lib/automation-log';
import {
  actionNeedsRecord,
  actionWords,
  bodyFromDraft,
  conditionWords,
  draftFromBody,
  draftProblems,
  emptyDraft,
  keyFromName,
  needsSecondPerson,
  newAction,
  ruleDraftFrom,
  ruleKeyOk,
  scalarOf,
  triggerWords,
  variablesOf,
  type RuleDraft,
} from '../src/lib/automations';
import { customisePath } from '../src/lib/customise';
import { errorText, noticeText } from '../src/lib/messages';
import { ANY_STAFF, MODULES, modulesFor } from '../src/modules';

const A = 'usr_01M4T000000000000000AGENT1';
const B = 'usr_01M4T000000000000000AGENT2';

/** "A lead idle 2 hours → assign round robin" (the plan's acceptance). */
const IDLE: RuleDraft = {
  ...emptyDraft(),
  name: 'Lead idle 2 hours',
  event: 'crm.lead.sla_breached.v1',
  conditions: [{ path: 'record.state', op: 'eq', value: 'new' }],
  actions: [
    { type: 'assign', target: 'lead', strategy: 'round_robin', staff: [A, B], team: '' },
    { type: 'set_field', field: 'core:lead_follow_up_hours', valueKind: 'number', value: '2' },
  ],
};

const IDLE_BODY = {
  name: 'Lead idle 2 hours',
  when: { kind: 'event', event: 'crm.lead.sla_breached.v1' },
  if: { op: 'eq', path: 'record.state', value: 'new' },
  then: [
    { type: 'assign', target: 'lead', strategy: 'round_robin', staff: [A, B] },
    { type: 'set_field', field: 'core:lead_follow_up_hours', value: 2 },
  ],
};

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('a rule from the builder (§6.3)', () => {
  it('builds the body core-api takes, and reads it back', () => {
    expect(bodyFromDraft(IDLE)).toEqual(IDLE_BODY);
    expect(draftProblems(IDLE)).toEqual([]);
    expect(bodyFromDraft(draftFromBody(IDLE_BODY))).toEqual(IDLE_BODY);
  });

  it('joins several conditions with all or any, and keeps a nested one as it is', () => {
    const two: RuleDraft = {
      ...IDLE,
      match: 'any',
      conditions: [
        { path: 'record.city', op: 'in', value: 'Bengaluru, Mysuru' },
        { path: 'data.assignedTo', op: 'exists', value: 'ignored' },
      ],
    };
    expect(bodyFromDraft(two).if).toEqual({
      any: [
        { op: 'in', path: 'record.city', value: ['Bengaluru', 'Mysuru'] },
        { op: 'exists', path: 'data.assignedTo' },
      ],
    });
    const nested = { all: [{ not: { op: 'eq', path: 'data.x', value: 1 } }] };
    const kept = draftFromBody({ ...IDLE_BODY, if: nested });
    expect(kept.conditions).toEqual([]);
    expect(kept.advancedIf).toEqual(nested);
    expect(bodyFromDraft(kept).if).toEqual(nested);
    expect(conditionWords(nested)).toBe('(not (data.x is 1))');
    expect(bodyFromDraft({ ...IDLE, conditions: [] }).if).toBeUndefined();
  });

  it('types values: numbers and true/false as such, quoted text as text', () => {
    expect(scalarOf(' 12.5 ')).toBe(12.5);
    expect(scalarOf('false')).toBe(false);
    expect(scalarOf('"12"')).toBe('12');
    expect(scalarOf('new')).toBe('new');
    expect(variablesOf('stage = data.stageCode\ncount = 3\nbad line\n = x')).toEqual({
      stage: { path: 'data.stageCode' },
      count: 3,
    });
    // Back to the form, text that looks like a number keeps its quotes.
    const back = draftFromBody({ ...IDLE_BODY, if: { op: 'eq', path: 'data.code', value: '7' } });
    expect(back.conditions[0]!.value).toBe('"7"');
  });

  it('builds each action as core-api takes it', () => {
    const actions: RuleDraft['actions'] = [
      {
        type: 'notify',
        template: 'projects.stage.late',
        recipients: { customer: true, vendor: false, assignee: true, list: 'support', staff: [A] },
        variables: 'stage = data.stageCode',
      },
      { type: 'assign', target: 'ticket', strategy: 'named', staff: [A], team: 'ops' },
      {
        type: 'create_task',
        title: 'Call the lead',
        assignee: 'permission',
        userId: '',
        permission: 'crm:manage',
        city: 'record',
        dueInHours: '4',
      },
      { type: 'create_task', ...newTaskFor(A) },
      { type: 'set_field', field: 'crm_leads.tags', valueKind: 'list', value: 'hot, vip' },
      { type: 'set_field', field: 'crm_leads.note', valueKind: 'empty', value: 'x' },
      { type: 'set_field', field: 'crm_leads.vip', valueKind: 'boolean', value: 'true' },
      { type: 'call_webhook', endpoint: 'erp' },
    ];
    expect(bodyFromDraft({ ...IDLE, actions }).then).toEqual([
      {
        type: 'notify',
        template: 'projects.stage.late',
        to: [
          { kind: 'customer' },
          { kind: 'assignee' },
          { kind: 'list', list: 'support' },
          { kind: 'staff', userIds: [A] },
        ],
        variables: { stage: { path: 'data.stageCode' } },
      },
      { type: 'assign', target: 'ticket', strategy: 'named', staff: [A], team: 'ops' },
      {
        type: 'create_task',
        title: 'Call the lead',
        assignee: { kind: 'permission', permission: 'crm:manage', city: 'record' },
        dueInHours: 4,
      },
      {
        type: 'create_task',
        title: 'Check it',
        assignee: { kind: 'staff', userId: A },
        dueInHours: 24,
      },
      { type: 'set_field', field: 'crm_leads.tags', value: ['hot', 'vip'] },
      { type: 'set_field', field: 'crm_leads.note', value: null },
      { type: 'set_field', field: 'crm_leads.vip', value: true },
      { type: 'call_webhook', endpoint: 'erp' },
    ]);
    // And back: each action reads into the form it came from.
    const again = draftFromBody(bodyFromDraft({ ...IDLE, actions }));
    expect(bodyFromDraft(again)).toEqual(bodyFromDraft({ ...IDLE, actions }));
    expect(draftFromBody({ ...IDLE_BODY, then: [{ type: 'unknown' }, 3] }).actions).toEqual([]);
    expect(draftFromBody('not a body')).toEqual(emptyDraft());
  });

  it('starts every action type blank', () => {
    for (const type of ['notify', 'assign', 'create_task', 'set_field', 'call_webhook'] as const) {
      expect(newAction(type).type).toBe(type);
    }
  });
});

function newTaskFor(userId: string) {
  return {
    title: 'Check it',
    assignee: 'staff' as const,
    userId,
    permission: '',
    city: '',
    dueInHours: '24',
  };
}

describe('what core-api would refuse, said first', () => {
  it('lists every problem of an incomplete rule', () => {
    expect(draftProblems(emptyDraft())).toEqual([
      'Give the rule a name of 1 to 80',
      'Choose the event the rule starts on',
      'Action 1: choose who it goes to',
    ]);
  });

  it('holds conditions to the grammar and its bounds', () => {
    const rows = (n: number) =>
      Array.from({ length: n }, () => ({ path: 'data.x', op: 'eq' as const, value: '1' }));
    expect(
      draftProblems({
        ...IDLE,
        conditions: [
          { path: 'state', op: 'eq', value: 'new' },
          { path: 'data.x', op: 'in', value: ' , ' },
          { path: 'data.y', op: 'gt', value: '' },
        ],
      }),
    ).toEqual([
      'Condition 1: a field such as record.state or data.stageCode',
      'Condition 2: 1 to 50 values, separated by commas',
      'Condition 3: a value of up to 200 characters',
    ]);
    expect(draftProblems({ ...IDLE, conditions: rows(19) })).toEqual([]);
    expect(draftProblems({ ...IDLE, conditions: rows(20) })).toEqual([
      'at most 20 operators in the condition; this has 21',
    ]);
  });

  it('holds each action to its kind', () => {
    const problems = draftProblems({
      ...IDLE,
      actions: [
        {
          type: 'notify',
          template: 'X',
          recipients: { customer: false, vendor: false, assignee: false, list: '', staff: ['bad'] },
          variables: '1x = y',
        },
        { type: 'assign', target: 'ticket', strategy: 'named', staff: [A, B], team: '' },
        { ...newTaskFor('nope'), type: 'create_task', title: 'Hi', dueInHours: '0' },
        {
          type: 'create_task',
          title: 'Fine title',
          assignee: 'permission',
          userId: '',
          permission: 'not a permission',
          city: 'x'.repeat(81),
          dueInHours: '721',
        },
        { type: 'set_field', field: 'core:lead_follow_up_hours', valueKind: 'text', value: '0' },
        { type: 'set_field', field: 'nokey', valueKind: 'number', value: 'abc' },
        { type: 'call_webhook', endpoint: '' },
      ],
      maxRunsPerHour: '0',
    });
    expect(problems).toEqual([
      'Action 1: a message template’s key',
      'Action 1: up to 20 people, each a staff user id (usr_…)',
      'Action 1: up to 20 variables, one a line as name = data.field or text',
      'Action 2: a named assignment names one person',
      'Action 2: a ticket’s assignment names its team',
      'Action 3: a title of 3 to 120 characters',
      'Action 3: the person’s staff user id (usr_…)',
      'Action 3: due in 1 to 720 whole hours',
      'Action 4: a permission such as crm:manage',
      'Action 4: a city of up to 80 characters',
      'Action 4: due in 1 to 720 whole hours',
      'Action 5: the follow-up in 1 to 720 hours',
      'Action 6: a custom field’s key, as crm_leads.priority',
      'Action 6: a number',
      'Action 7: choose a webhook endpoint',
      'Budget: 1 to 1000 runs an hour, or empty for the setting’s',
    ]);
  });

  it('keeps a schedule to its slot: at most hourly, no record, event.* only', () => {
    const scheduled: RuleDraft = { ...IDLE, when: 'schedule', cron: '*/5 * * * *' };
    expect(draftProblems(scheduled)).toEqual([
      'Schedule: the minute is one number from 0 to 59 (a rule runs at most once an hour)',
      'a scheduled rule reads only event.* (the slot’s time)',
      'Action 1: needs a record; a schedule has none',
      'Action 2: needs a record; a schedule has none',
    ]);
    expect(draftProblems({ ...scheduled, cron: '0 9 * *' })[0]).toMatch(/five fields/);
    expect(draftProblems({ ...scheduled, cron: '0 9 * * mon' })[0]).toMatch(/\*\/steps/);
    expect(
      draftProblems({
        ...scheduled,
        cron: '0 9 * * 1-5',
        conditions: [{ path: 'event.weekdayIst', op: 'lt', value: '6' }],
        actions: [{ type: 'create_task', ...newTaskFor(A) }],
      }),
    ).toEqual([]);
    expect(
      actionNeedsRecord({
        type: 'notify',
        template: 'x.y',
        recipients: { customer: false, vendor: false, assignee: false, list: 'support', staff: [] },
        variables: '',
      }),
    ).toBe(false);
  });

  it('says when a second person decides (D-ADAPT-3)', () => {
    expect(needsSecondPerson(IDLE)).toBe(true);
    expect(needsSecondPerson({ actions: [IDLE.actions[0]!] })).toBe(false);
    const notify = newAction('notify');
    if (notify.type !== 'notify') throw new Error('notify');
    expect(needsSecondPerson({ actions: [notify] })).toBe(false);
    expect(
      needsSecondPerson({
        actions: [{ ...notify, recipients: { ...notify.recipients, vendor: true } }],
      }),
    ).toBe(true);
    expect(needsSecondPerson({ actions: [{ type: 'call_webhook', endpoint: 'erp' }] })).toBe(true);
  });

  it('reads the builder’s form again on the server', () => {
    const ok = ruleDraftFrom(
      form({ key: 'lead.idle', draft: JSON.stringify(IDLE), note: ' first cut ' }),
    );
    expect(ok).toEqual({ ok: true, key: 'lead.idle', body: IDLE_BODY, note: 'first cut' });
    expect(ruleDraftFrom(form({ key: 'Lead', draft: JSON.stringify(IDLE) }))).toMatchObject({
      ok: false,
      error: 'rule_key',
    });
    expect(ruleDraftFrom(form({ key: 'new', draft: '{}' }))).toMatchObject({ error: 'rule_key' });
    expect(
      ruleDraftFrom(form({ key: 'a.b', draft: JSON.stringify(IDLE), note: 'x'.repeat(501) })),
    ).toMatchObject({ error: 'item_note' });
    expect(ruleDraftFrom(form({ key: 'a.b', draft: '{' }))).toMatchObject({ error: 'rule_form' });
    expect(ruleDraftFrom(form({ key: 'a.b', draft: '{"name":1}' }))).toMatchObject({
      error: 'rule_form',
      problems: [],
    });
    expect(ruleDraftFrom(form({ key: 'a.b', draft: JSON.stringify(emptyDraft()) }))).toMatchObject({
      error: 'rule_form',
      problems: draftProblems(emptyDraft()),
    });
  });

  it('makes a key from the name until one is typed', () => {
    expect(keyFromName('Lead idle: 2 hours!')).toBe('lead_idle_2_hours');
    expect(keyFromName('42')).toBe('');
    expect(ruleKeyOk('lead_idle_2_hours')).toBe(true);
    expect(ruleKeyOk('webhooks')).toBe(false);
  });
});

describe('a rule in words', () => {
  const events = new Map([['crm.lead.sla_breached.v1', 'A lead’s first response is overdue']]);
  const who = (id: string) => (id === A ? 'Asha' : 'Ravi');

  it('says when it starts, when it acts and what it does', () => {
    expect(triggerWords(IDLE_BODY, events)).toBe('When a lead’s first response is overdue');
    expect(triggerWords({ when: { kind: 'schedule', cron: '0 9 * * *' } }, events)).toBe(
      'On the schedule 0 9 * * * (India time)',
    );
    expect(triggerWords({ when: { kind: 'event', event: 'x.y.z.v1' } }, events)).toBe(
      'When x.y.z.v1',
    );
    expect(conditionWords(IDLE_BODY.if)).toBe('record.state is “new”');
    expect(
      conditionWords({
        any: [
          { op: 'exists', path: 'data.a' },
          { all: [{ op: 'in', path: 'data.b', value: [1, 'x'] }] },
        ],
      }),
    ).toBe('data.a is set or (data.b is one of 1, “x”)');
    expect(conditionWords('nothing')).toBe('');
    expect(IDLE_BODY.then.map((a) => actionWords(a, who))).toEqual([
      'Assign the lead round robin among Asha and Ravi',
      'Set the lead’s next follow-up 2 hours from the run',
    ]);
    expect(
      [
        { type: 'assign', target: 'ticket', strategy: 'named', staff: [B], team: 'ops' },
        {
          type: 'notify',
          template: 't.k',
          to: [{ kind: 'customer' }, { kind: 'list', list: 'finance' }],
        },
        {
          type: 'create_task',
          title: 'Call',
          assignee: { kind: 'permission', permission: 'crm:manage', city: 'record' },
          dueInHours: 4,
        },
        {
          type: 'create_task',
          title: 'Call',
          assignee: { kind: 'permission', permission: 'crm:manage', city: 'Pune' },
          dueInHours: 4,
        },
        { type: 'create_task', title: 'Call', assignee: { kind: 'staff', userId: A } },
        { type: 'set_field', field: 'crm_leads.tags', value: ['a', 'b'] },
        { type: 'set_field', field: 'crm_leads.note', value: null },
        { type: 'call_webhook', endpoint: 'erp' },
        { type: 'mystery' },
      ].map((a) => actionWords(a, who)),
    ).toEqual([
      'Assign the ticket (team ops) to Ravi',
      'Send the message t.k to the customer and the finance list',
      'Make the task “Call” for holders of crm:manage in the record’s city, due in 4 hours',
      'Make the task “Call” for holders of crm:manage in Pune, due in 4 hours',
      'Make the task “Call” for Asha, due in 24 hours',
      'Set crm_leads.tags to “a”, “b”',
      'Set crm_leads.note to nothing',
      'Call the webhook endpoint erp',
      'An action this console does not know',
    ]);
  });
});

const DRY: DryRunResult = {
  from: '2026-10-19T06:30:00.000Z',
  to: '2026-10-26T06:30:00.000Z',
  trigger: 'event',
  examined: 5,
  caused: 1,
  matched: 3,
  overBudget: 1,
  truncated: false,
  runs: [],
};

describe('runs, calls and the dry run in words', () => {
  it('sums up a dry run', () => {
    expect(dryRunSummary(DRY)).toBe(
      '5 events in the last 7 days; 1 caused by automations start nothing; the condition held 3 times: the rule would have run 2 times, 1 over its budget.',
    );
    expect(dryRunSummary({ ...DRY, examined: 0, caused: 0, matched: 0, overBudget: 0 })).toBe(
      'No events in the last 7 days; the rule would not have run.',
    );
    expect(
      dryRunSummary({
        ...DRY,
        trigger: 'schedule',
        caused: 0,
        matched: 1,
        overBudget: 0,
        truncated: true,
      }),
    ).toBe(
      '5 slots of its schedule in the last 7 days (the oldest looked at); the condition held 1 time: the rule would have run 1 time.',
    );
  });

  it('puts outcomes and codes in words', () => {
    expect(outcomeWords({ type: 'assign', outcome: 'done' })).toBe(
      'Assign the lead or ticket: done',
    );
    expect(outcomeWords({ type: 'call_webhook', outcome: 'queued' }, true)).toBe(
      'Call a webhook endpoint: would be queued to send',
    );
    expect(outcomeWords({ type: 'set_field', outcome: 'skipped', code: 'not_a_lead' })).toBe(
      'Set a field: skipped (the record is not a lead)',
    );
    expect(codeWords('http_503')).toBe('the receiver answered 503');
    expect(codeWords('dns_failed')).toBe('the host name did not resolve');
    expect(codeWords('SOMETHING')).toBe('SOMETHING');
    expect(codeWords(null)).toBe('');
    expect(testSendWords({ delivered: true, statusCode: 204, error: null })).toBe(
      'Delivered: the endpoint answered 204.',
    );
    expect(testSendWords({ delivered: false, statusCode: null, error: 'refused_address' })).toBe(
      'Not delivered: the address is private, local or not https.',
    );
  });

  it('replays a finished call for webhooks:manage only, and counts runs per rule', () => {
    expect(mayReplay({ status: 'dead' }, ['webhooks:manage'])).toBe(true);
    expect(mayReplay({ status: 'pending' }, ['webhooks:manage'])).toBe(false);
    expect(mayReplay({ status: 'delivered' }, ['customise:read'])).toBe(false);
    expect(
      runCounts([
        { ruleKey: 'a', status: 'done' },
        { ruleKey: 'a', status: 'partial' },
        { ruleKey: 'b', status: 'failed' },
      ]),
    ).toEqual(
      new Map([
        ['a', { runs: 2, failed: 1 }],
        ['b', { runs: 1, failed: 1 }],
      ]),
    );
  });
});

describe('webhook endpoints', () => {
  it('drafts an endpoint for a second person, refusing what W1 would', () => {
    expect(
      endpointDraftFrom(
        form({ key: 'erp', name: 'ERP', url: 'https://hooks.example.com/in', note: 'n' }),
      ),
    ).toEqual({
      ok: true,
      body: {
        kind: 'webhook_endpoint',
        key: 'erp',
        body: { name: 'ERP', url: 'https://hooks.example.com/in' },
        note: 'n',
      },
    });
    expect(
      endpointDraftFrom(form({ name: 'ERP', url: 'https://a.example', description: 'd' }), 'erp'),
    ).toMatchObject({ ok: true, body: { key: 'erp', body: { description: 'd' } } });
    expect(endpointDraftFrom(form({ key: 'E', name: 'x', url: 'https://a.b' }))).toEqual({
      ok: false,
      error: 'endpoint_key',
    });
    expect(endpointDraftFrom(form({ key: 'erp', name: '', url: 'https://a.b' }))).toMatchObject({
      error: 'endpoint_name',
    });
    expect(endpointDraftFrom(form({ key: 'erp', name: 'x', url: 'http://a.b' }))).toMatchObject({
      error: 'endpoint_url',
    });
    expect(
      endpointDraftFrom(form({ key: 'erp', name: 'x', url: 'https://a.b', note: 'x'.repeat(501) })),
    ).toMatchObject({ error: 'item_note' });
    expect(endpointUrlOk('https://user:pw@a.example/in')).toBe(false);
    expect(endpointUrlOk('not a url')).toBe(false);
  });
});

describe('Ops’ task queue', () => {
  const NOW = new Date('2026-10-26T06:30:00.000Z');

  it('says when a task is due and who it is for', () => {
    expect(taskDue('2026-10-26T09:30:00.000Z', NOW)).toEqual({
      text: 'Due in 3 hours',
      overdue: false,
    });
    expect(taskDue('2026-10-26T05:30:00.000Z', NOW)).toEqual({
      text: 'Overdue by 1 hour',
      overdue: true,
    });
    expect(taskDue('2026-10-26T06:40:00.000Z', NOW).text).toBe('Due in less than an hour');
    const t = { assigneeUserId: null, assigneePermission: 'crm:manage', city: 'Pune' };
    expect(taskFor(t, A)).toBe('Anyone with crm:manage in Pune');
    expect(taskFor({ ...t, assigneeUserId: A }, A)).toBe('You');
    expect(taskFor({ ...t, assigneeUserId: B }, A)).toBe(B);
    // By name where the page could read one (FI-15).
    expect(taskFor({ ...t, assigneeUserId: B }, A, new Map([[B, 'Bina Rao']]))).toBe('Bina Rao');
    expect(taskStatusOf('done')).toBe('done');
    expect(taskStatusOf('<x>')).toBe('open');
    expect(recordHref('crm_leads', 'led_1')).toBe('/crm/led_1');
    expect(recordHref('support_tickets', 'tkt_1')).toBe('/support/tkt_1');
    expect(recordHref('projects', 'prj_1')).toBe('/projects/prj_1');
    expect(recordHref('network_parties', 'org_1')).toBeNull();
    expect(recordHref(null, 'x')).toBeNull();
  });

  it('shows the queue to every staff member, last in the list', () => {
    const tasks = MODULES.find((m) => m.key === 'tasks');
    expect(tasks).toMatchObject({ href: '/tasks', permission: ANY_STAFF });
    expect(MODULES.at(-1)).toBe(tasks);
    expect(modulesFor([]).map((m) => m.key)).toEqual(['tasks']);
    expect(modulesFor(['crm:read'])[0]!.key).not.toBe('tasks');
  });
});

describe('where forms return, and refusals in words', () => {
  it('keeps returns to the console’s own pages', () => {
    expect(automationsPath('/settings/automations/lead.idle')).toBe(
      '/settings/automations/lead.idle',
    );
    expect(automationsPath('/settings/automations/webhooks/erp')).toBe(
      '/settings/automations/webhooks/erp',
    );
    expect(automationsPath('https://evil.example')).toBe('/settings/automations');
    expect(automationsPath(undefined)).toBe('/settings/automations');
    // The register's steps return to the automations pages too.
    expect(customisePath('/settings/automations/lead.idle')).toBe(
      '/settings/automations/lead.idle',
    );
    expect(customisePath('//evil.example/settings/automations')).toBe('/settings/customise');
  });

  it('maps core-api’s codes', () => {
    const clash = { error: { code: 'INVALID_TRANSITION' } };
    expect(automationError(clash, 'call')).toBe('call_pending');
    expect(automationError(clash, 'task')).toBe('task_closed');
    expect(automationError(clash)).toBe('INVALID_TRANSITION');
    expect(automationError({ error: { code: 'WEBHOOK_NO_SECRET' } })).toBe('WEBHOOK_NO_SECRET');
    const many = Array.from({ length: 30 }, (_, i) => `problem ${i}`);
    expect(everyProblemOf({ error: { details: { problems: [...many, 3] } } })).toEqual(many);
    expect(everyProblemOf(undefined)).toEqual([]);
    for (const code of [
      'rule_key',
      'rule_form',
      'endpoint_key',
      'endpoint_name',
      'endpoint_url',
      'webhooks_forbidden',
      'call_pending',
      'task_closed',
      'automations_unavailable',
      'ENDPOINT_NOT_IN_FORCE',
      'WEBHOOK_NO_SECRET',
    ]) {
      expect(errorText(code), code).not.toBe('That did not work; try again.');
    }
    expect(noticeText('call_replayed')).toMatch(/Sent again/);
    expect(noticeText('task_done')).toMatch(/Task done/);
    expect(noticeText('task_cancelled')).toMatch(/Task cancelled/);
  });
});
