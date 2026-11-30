// Automations' pure rules (docs/design/adaptability.md §6.3, §14 "expression evaluation and its
// budget"; R3-28): the bounded grammar and its evaluation, the IST schedule at most hourly, the
// kinds' bodies, their two-person rule (D-ADAPT-3) and A5 checks, the allow-listed events, the
// host allow-list, and the engine's small decisions.
import { parseEvent } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import {
  AUTOMATION,
  AutomationBody,
  automationNeedsTwo,
  automationProblems,
  endpointDraftProblems,
  endpointProblems,
  evaluate,
  Expr,
  expressionProblems,
  hostAllowed,
  latestSlot,
  leastOpen,
  matches,
  MAX_ACTIVE_RULES,
  parseCron,
  roundRobin,
  runStatus,
  TRIGGER_EVENTS,
  valueAt,
  WEBHOOK_ENDPOINT,
  type Facts,
} from '../src/modules/automations';
import type { ItemContext } from '../src/modules/customise';

const facts: Facts = {
  data: { stageCode: 'inspection', amount: 12, tags: ['urgent', 'solar'], when: '2026-10-20' },
  event: { type: 'projects.stage.sla_breached.v1', hourIst: 11 },
  record: { state: 'requested', city: 'Bengaluru', custom: { plot_area: 1200, note: null } },
};
const run = (expr: unknown) => evaluate(Expr.parse(expr), facts);

describe('the expression grammar (§6.3: no scripting, bounded)', () => {
  it('compares paths into the event’s data, the event and the record', () => {
    expect(run({ op: 'eq', path: 'data.stageCode', value: 'inspection' })).toBe(true);
    expect(run({ op: 'ne', path: 'data.stageCode', value: 'inspection' })).toBe(false);
    expect(run({ op: 'gt', path: 'data.amount', value: 10 })).toBe(true);
    expect(run({ op: 'lte', path: 'record.custom.plot_area', value: 1000 })).toBe(false);
    expect(run({ op: 'gte', path: 'data.when', value: '2026-10-01' })).toBe(true);
    expect(run({ op: 'in', path: 'record.city', value: ['Bengaluru', 'Mysuru'] })).toBe(true);
    expect(run({ op: 'contains', path: 'data.tags', value: 'urgent' })).toBe(true);
    expect(run({ op: 'contains', path: 'data.stageCode', value: 'spect' })).toBe(true);
    expect(run({ op: 'exists', path: 'record.custom.plot_area' })).toBe(true);
    expect(run({ op: 'exists', path: 'record.custom.note' })).toBe(false);
    expect(run({ op: 'lt', path: 'event.hourIst', value: 12 })).toBe(true);
  });

  it('combines with all, any and not; a missing fact is false (ne true)', () => {
    expect(
      run({
        all: [
          { op: 'eq', path: 'data.stageCode', value: 'inspection' },
          {
            any: [
              { op: 'eq', path: 'record.city', value: 'Pune' },
              { not: { op: 'exists', path: 'data.missing' } },
            ],
          },
        ],
      }),
    ).toBe(true);
    expect(run({ op: 'eq', path: 'data.missing.deeper', value: 1 })).toBe(false);
    expect(run({ op: 'ne', path: 'data.missing', value: 1 })).toBe(true);
    // Numbers and strings never order against each other.
    expect(run({ op: 'gt', path: 'data.stageCode', value: 1 })).toBe(false);
  });

  it('never reads a prototype’s member', () => {
    expect(valueAt(facts, 'data.constructor')).toBeUndefined();
    expect(valueAt(facts, 'data.tags.length')).toBeUndefined();
    expect(run({ op: 'exists', path: 'data.__proto__' })).toBe(false);
  });

  it('refuses what is not the grammar: other roots, scripts, wrong value shapes', () => {
    const bad = [
      { op: 'eq', path: 'process.env.SECRET', value: 'x' },
      { op: 'eq', path: 'data', value: 'x' },
      { op: 'eq', path: 'data.a', value: { nested: true } },
      { op: 'regex', path: 'data.a', value: '.*' },
      { op: 'in', path: 'data.a', value: 'one' },
      { op: 'eq', path: 'data.a', value: ['one'] },
      { op: 'exists', path: 'data.a', value: 1 },
      { op: 'eq', path: 'data.a' },
      { all: [] },
      { script: 'return true' },
    ];
    for (const expr of bad) expect(Expr.safeParse(expr).success, JSON.stringify(expr)).toBe(false);
  });

  it('bounds a condition to 20 operators and 6 levels', () => {
    const leaf = { op: 'exists', path: 'data.a' } as const;
    const wide = Expr.parse({ any: Array.from({ length: 19 }, () => leaf) });
    expect(expressionProblems(wide)).toEqual([]);
    const tooWide = Expr.parse({ any: Array.from({ length: 20 }, () => leaf) });
    expect(expressionProblems(tooWide)).toEqual(['at most 20 operators; this has 21']);
    let deep: unknown = leaf;
    for (let i = 0; i < 6; i++) deep = { not: deep };
    expect(expressionProblems(Expr.parse(deep))).toEqual(['at most 6 levels; this has 7']);
    // And the body refuses it.
    const body = {
      name: 'Too much',
      when: { kind: 'event', event: 'crm.lead.created.v1' },
      if: { any: Array.from({ length: 20 }, () => leaf) },
      then: [
        {
          type: 'create_task',
          title: 'Call',
          assignee: { kind: 'permission', permission: 'crm:manage' },
        },
      ],
    };
    expect(AutomationBody.safeParse(body).success).toBe(false);
  });
});

describe('schedules: IST cron, at most hourly', () => {
  it('parses five fields with the minute one number', () => {
    expect(typeof parseCron('0 9 * * 1-5')).toBe('object');
    expect(parseCron('*/5 * * * *')).toMatch(/at most once an hour/);
    expect(parseCron('0,30 * * * *')).toMatch(/at most once an hour/);
    expect(parseCron('0 9 * *')).toMatch(/five fields/);
    expect(parseCron('0 24 * * *')).toMatch(/hour: 24 is out of range/);
    expect(parseCron('0 9 * * mon')).toMatch(/weekday/);
  });

  it('matches in IST and finds the latest slot once since the rule came into force', () => {
    const cron = parseCron('30 9 * * 1-5');
    if (typeof cron === 'string') throw new Error(cron);
    // Tuesday 2026-10-20 09:30 IST is 04:00 UTC.
    expect(matches(cron, new Date('2026-10-20T04:00:00.000Z'))).toBe(true);
    expect(matches(cron, new Date('2026-10-20T09:30:00.000Z'))).toBe(false);
    // Saturday.
    expect(matches(cron, new Date('2026-10-24T04:00:00.000Z'))).toBe(false);
    const now = new Date('2026-10-20T04:20:30.000Z');
    expect(latestSlot(cron, now, new Date('2026-10-01T00:00:00.000Z'))?.toISOString()).toBe(
      '2026-10-20T04:00:00.000Z',
    );
    // Activated after today's slot: nothing until tomorrow's.
    expect(latestSlot(cron, now, new Date('2026-10-20T04:10:00.000Z'))).toBeNull();
    // More than two hours late: the slot is passed over, not run late.
    expect(latestSlot(cron, new Date('2026-10-20T06:30:00.000Z'), new Date(0))).toBeNull();
  });
});

const ctx = (over: Partial<ItemContext> = {}): ItemContext => ({
  now: new Date('2026-10-20T04:00:00.000Z'),
  key: 'stage.sla.task',
  inForce: () => null,
  keysInForce: () => [],
  previous: null,
  ...over,
});
const task = {
  type: 'create_task',
  title: 'Chase the inspection',
  assignee: { kind: 'permission', permission: 'projects:manage', city: 'record' },
};
const rule = (over: Record<string, unknown> = {}) =>
  AutomationBody.parse({
    name: 'SLA task',
    when: { kind: 'event', event: 'projects.stage.sla_breached.v1' },
    then: [task],
    ...over,
  });

describe('the automation kind (D-ADAPT-3, A5)', () => {
  it('starts only on registered events of the allow-list', () => {
    for (const type of Object.keys(TRIGGER_EVENTS)) {
      const parsed = parseEvent({ type });
      expect(parsed.ok || parsed.error !== 'UNKNOWN_EVENT_TYPE', type).toBe(true);
    }
    expect(automationProblems(rule(), ctx())).toEqual([]);
    expect(
      automationProblems(
        rule({ when: { kind: 'event', event: 'payments.hold.released.v1' } }),
        ctx(),
      ),
    ).toEqual(['payments.hold.released.v1 is not an event automations start on']);
  });

  it('needs a second person for webhooks, customers or vendors notified, and fields set', () => {
    expect(automationNeedsTwo(rule())).toBe(false);
    const staffNotice = {
      type: 'notify',
      template: 'ops.sla.alert',
      to: [{ kind: 'list', list: 'support' }],
    };
    expect(automationNeedsTwo(rule({ then: [staffNotice] }))).toBe(false);
    expect(
      automationNeedsTwo(rule({ then: [{ ...staffNotice, to: [{ kind: 'customer' }] }] })),
    ).toBe(true);
    expect(
      automationNeedsTwo(rule({ then: [task, { type: 'call_webhook', endpoint: 'erp' }] })),
    ).toBe(true);
    expect(
      automationNeedsTwo(
        rule({ then: [{ type: 'set_field', field: 'projects.flag', value: 'x' }] }),
      ),
    ).toBe(true);
    expect(
      automationNeedsTwo(
        rule({
          when: { kind: 'event', event: 'crm.lead.created.v1' },
          then: [
            {
              type: 'assign',
              target: 'lead',
              strategy: 'round_robin',
              staff: ['usr_01M4T000000000000000AGENT1', 'usr_01M4T000000000000000AGENT2'],
            },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      WEBHOOK_ENDPOINT.twoPerson({ name: 'ERP', url: 'https://erp.example.com/in' }, null),
    ).toBe(true);
  });

  it('names the endpoints and fields it depends on, and refuses fields not in force', () => {
    const body = rule({
      then: [
        { type: 'call_webhook', endpoint: 'erp' },
        { type: 'set_field', field: 'projects.flag', value: 'x' },
        { type: 'set_field', field: 'core:lead_follow_up_hours', value: 4 },
      ],
    });
    expect(AUTOMATION.dependsOn!(body)).toEqual([
      { kind: 'webhook_endpoint', key: 'erp' },
      { kind: 'custom_field', key: 'projects.flag' },
    ]);
    expect(automationProblems(body, ctx())).toEqual([
      'projects.flag is not a custom field in force',
    ]);
    expect(
      automationProblems(body, ctx({ inForce: () => ({ type: 'text', deleted: false }) })),
    ).toEqual([]);
    // §6.3: never an amount, even a display-only custom one.
    expect(
      automationProblems(body, ctx({ inForce: () => ({ type: 'money', deleted: false }) })),
    ).toEqual(['projects.flag is an amount, which a rule never sets']);
  });

  it('keeps at most 100 rules in force, counting new keys only (boot disables none)', () => {
    const full = Array.from({ length: MAX_ACTIVE_RULES }, (_, i) => `rule.${i}`);
    expect(automationProblems(rule(), ctx({ keysInForce: () => full }))).toEqual([
      'at most 100 automations are in force at once',
    ]);
    expect(automationProblems(rule(), ctx({ key: 'rule.3', keysInForce: () => full }))).toEqual([]);
    expect(automationProblems(rule(), ctx({ standing: true, keysInForce: () => full }))).toEqual(
      [],
    );
  });

  it('refuses bodies out of bounds: too many actions, record actions on a schedule, bad values', () => {
    expect(
      AutomationBody.safeParse({ ...rule(), then: Array.from({ length: 11 }, () => task) }).success,
    ).toBe(false);
    const scheduled = { name: 'Daily', when: { kind: 'schedule', cron: '0 9 * * *' } };
    expect(
      AutomationBody.safeParse({
        ...scheduled,
        then: [{ ...task, assignee: { kind: 'permission', permission: 'projects:manage' } }],
      }).success,
    ).toBe(true);
    expect(AutomationBody.safeParse({ ...scheduled, then: [task] }).success).toBe(false);
    expect(
      AutomationBody.safeParse({
        ...scheduled,
        then: [{ type: 'set_field', field: 'projects.flag', value: 1 }],
      }).success,
    ).toBe(false);
    expect(
      AutomationBody.safeParse({
        ...rule(),
        then: [{ type: 'set_field', field: 'core:lead_follow_up_hours', value: 9999 }],
      }).success,
    ).toBe(false);
    expect(
      AutomationBody.safeParse({
        ...rule(),
        then: [{ type: 'set_field', field: 'status', value: 'done' }],
      }).success,
    ).toBe(false);
    expect(
      AutomationBody.safeParse({
        ...rule(),
        then: [
          {
            type: 'assign',
            target: 'ticket',
            strategy: 'named',
            staff: ['usr_01M4T000000000000000AGENT1'],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      AutomationBody.safeParse({ ...rule(), then: [{ type: 'run_script', code: 'x' }] }).success,
    ).toBe(false);
  });
});

describe('webhook endpoints (W1) and the host allow-list', () => {
  it('refuses private, local and plain-http addresses when drafted', () => {
    const at = (url: string) => endpointProblems({ name: 'Hook', url });
    expect(at('https://hooks.example.com/in')).toEqual([]);
    expect(at('https://10.0.0.7/in')).toEqual([
      'url: The address must not be a private or local network address.',
    ]);
    expect(at('https://169.254.169.254/latest')).toHaveLength(1);
    expect(at('https://[::1]/in')).toHaveLength(1);
    expect(at('https://localhost/in')).toEqual([
      'url: The address must be a public internet name.',
    ]);
    expect(at('http://hooks.example.com/in')).toEqual([
      'url: Webhooks go only to https addresses.',
    ]);
    expect(at('https://user:pw@hooks.example.com/in')).toHaveLength(1);
  });

  it('lets an empty allow-list through (any public host) and narrows a list to its hosts', () => {
    expect(hostAllowed([], 'anything.example.org')).toBe(true);
    expect(hostAllowed(['hooks.example.com'], 'hooks.example.com')).toBe(true);
    expect(hostAllowed(['hooks.example.com'], 'evil.example.com')).toBe(false);
    expect(hostAllowed(['*.example.com'], 'a.b.example.com')).toBe(true);
    expect(hostAllowed(['*.example.com'], 'example.com.evil.net')).toBe(false);
    expect(
      endpointDraftProblems({ name: 'Hook', url: 'https://evil.example.net/x' }, ['*.example.com']),
    ).toEqual(['url: evil.example.net is not on automations.webhooks.allowed_hosts']);
  });
});

describe('the engine’s small decisions', () => {
  it('a run is done, partial or failed by its actions', () => {
    expect(
      runStatus([
        { type: 'create_task', outcome: 'done' },
        { type: 'call_webhook', outcome: 'queued' },
      ]),
    ).toBe('done');
    expect(
      runStatus([
        { type: 'create_task', outcome: 'done' },
        { type: 'set_field', outcome: 'failed' },
      ]),
    ).toBe('partial');
    expect(runStatus([{ type: 'set_field', outcome: 'failed' }])).toBe('failed');
    expect(runStatus([{ type: 'assign', outcome: 'skipped', code: 'no_record' }])).toBe('done');
  });

  it('round robin turns and least open picks the fewest, the first on a tie', () => {
    expect([0, 1, 2, 3].map((n) => roundRobin(['a', 'b', 'c'], n))).toEqual(['a', 'b', 'c', 'a']);
    expect(
      leastOpen(
        ['a', 'b', 'c'],
        new Map([
          ['a', 3],
          ['b', 1],
          ['c', 1],
        ]),
      ),
    ).toBe('b');
    expect(leastOpen(['a', 'b'], new Map())).toBe('a');
  });
});
