// Automations' routes (docs/design/adaptability.md §6.3): what rules may start on and set, the run
// log with each run's calls, the calls' dead letters and replay, an endpoint's signing secret
// (shown once), and Ops' task queue. Rules and endpoints themselves are definition items, drafted
// and activated on the register's routes (`/admin/customise/items`). R3-29 adds the console's
// 7-day dry run of a rule's body, an endpoint's test call and whether it has a secret.
import { cityScopeOf, requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { placeAllowedOf } from '../cities';
import { parseBody } from '../customise';
import type { DryRun, DryRunner } from './dry-run';
import {
  AUTOMATION,
  CORE_FIELDS,
  ENDPOINT_KEY,
  isTriggerEvent,
  STAFF_LISTS,
  TRIGGER_EVENTS,
  type AutomationBody,
} from './kinds';
import type { Outbound } from './outbound';
import {
  CALL_STATUSES,
  RUN_STATUSES,
  TASK_STATUSES,
  type AutomationDelivery,
  type AutomationRun,
  type OpsTask,
} from './schema';
import type { TaskViewer, Tasks } from './tasks';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
const WEBHOOKS = { auth: { permission: 'webhooks:manage', kinds: ['staff'] } } as const;
/**
 * Ops' queue: any staff member, who sees and closes only the tasks named to them or to a permission
 * they hold (tasks.ts), so a task for `projects:manage` reaches its holders without customise:read.
 */
const STAFF = { auth: { authenticated: true, kinds: ['staff'] } } as const;
/** The dry run reads a week of events: a few a minute. */
const DRY_RUN = { ...READ, rateLimit: { max: 20, timeWindow: '1 minute' } } as const;
/** A test call reaches outside: a few a minute. */
const TEST_SEND = { ...WEBHOOKS, rateLimit: { max: 10, timeWindow: '1 minute' } } as const;
const tags = ['automations'];
const iso = (d: Date | null) => d?.toISOString() ?? null;

const Outcome = z.object({
  type: z.string(),
  outcome: z.enum(['done', 'queued', 'skipped', 'failed']),
  code: z.string().optional(),
});

const CallDto = z.object({
  id: z.string(),
  runId: z.string(),
  ruleKey: z.string(),
  actionIndex: z.number().int(),
  kind: z.enum(['webhook', 'notify']),
  target: z.string(),
  status: z.enum(CALL_STATUSES),
  attempts: z.number().int(),
  nextAttemptAt: z.iso.datetime(),
  lastAttemptAt: z.iso.datetime().nullable(),
  lastStatusCode: z.number().int().nullable(),
  lastError: z.string().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
  deadAt: z.iso.datetime().nullable(),
  replays: z.number().int(),
  createdAt: z.iso.datetime(),
});

const RunDto = z.object({
  id: z.string(),
  ruleKey: z.string(),
  ruleItemId: z.string(),
  ruleRevision: z.number().int(),
  trigger: z.enum(['event', 'schedule']),
  triggerId: z.string(),
  eventType: z.string().nullable(),
  recordType: z.string().nullable(),
  recordId: z.string().nullable(),
  status: z.enum(RUN_STATUSES),
  actions: z.array(Outcome),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  calls: z.array(CallDto),
});

const TaskDto = z.object({
  id: z.string(),
  title: z.string(),
  recordType: z.string().nullable(),
  recordId: z.string().nullable(),
  assigneeUserId: z.string().nullable(),
  assigneePermission: z.string().nullable(),
  city: z.string().nullable(),
  dueAt: z.iso.datetime(),
  status: z.enum(TASK_STATUSES),
  ruleKey: z.string(),
  runId: z.string(),
  createdAt: z.iso.datetime(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
});

const callOut = (c: AutomationDelivery): z.infer<typeof CallDto> => ({
  id: c.id,
  runId: c.runId,
  ruleKey: c.ruleKey,
  actionIndex: c.actionIndex,
  kind: c.kind,
  target: c.target,
  status: c.status,
  attempts: c.attempts,
  nextAttemptAt: c.nextAttemptAt.toISOString(),
  lastAttemptAt: iso(c.lastAttemptAt),
  lastStatusCode: c.lastStatusCode,
  lastError: c.lastError,
  deliveredAt: iso(c.deliveredAt),
  deadAt: iso(c.deadAt),
  replays: c.replays,
  createdAt: c.createdAt.toISOString(),
});

const runOut = (r: AutomationRun, calls: AutomationDelivery[]): z.infer<typeof RunDto> => ({
  id: r.id,
  ruleKey: r.ruleKey,
  ruleItemId: r.ruleItemId,
  ruleRevision: r.ruleRevision,
  trigger: r.trigger,
  triggerId: r.triggerId,
  eventType: r.eventType,
  recordType: r.recordType,
  recordId: r.recordId,
  status: r.status,
  actions: r.actions,
  createdAt: r.createdAt.toISOString(),
  finishedAt: iso(r.finishedAt),
  calls: calls.map(callOut),
});

const DryActionDto = Outcome.extend({ detail: z.string().optional() });

const DryRunDto = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  trigger: z.enum(['event', 'schedule']),
  examined: z.number().int(),
  caused: z.number().int(),
  matched: z.number().int(),
  overBudget: z.number().int(),
  truncated: z.boolean(),
  runs: z.array(
    z.object({
      triggerId: z.string(),
      eventType: z.string().nullable(),
      occurredAt: z.iso.datetime(),
      recordType: z.string().nullable(),
      recordId: z.string().nullable(),
      status: z.enum(['done', 'partial', 'failed', 'budget_exceeded']),
      actions: z.array(DryActionDto),
    }),
  ),
});

const dryRunOut = (d: DryRun): z.infer<typeof DryRunDto> => ({
  from: d.from.toISOString(),
  to: d.to.toISOString(),
  trigger: d.trigger,
  examined: d.examined,
  caused: d.caused,
  matched: d.matched,
  overBudget: d.overBudget,
  truncated: d.truncated,
  runs: d.runs.map((r) => ({
    triggerId: r.triggerId,
    eventType: r.eventType,
    occurredAt: r.occurredAt.toISOString(),
    recordType: r.recordType,
    recordId: r.recordId,
    status: r.status,
    actions: r.actions.map((a) => ({
      type: a.type,
      outcome: a.outcome,
      ...(a.code ? { code: a.code } : {}),
      ...(a.detail ? { detail: a.detail } : {}),
    })),
  })),
});

/** The body as the register would take it (its kind's schema), or the register's 422. */
function automationBodyOf(body: unknown): AutomationBody {
  const parsed = parseBody(AUTOMATION, body);
  const problems: string[] = parsed.ok ? [] : [...parsed.problems];
  if (parsed.ok) {
    const when = (parsed.body as AutomationBody).when;
    if (when.kind === 'event' && !isTriggerEvent(when.event)) {
      problems.push(`${when.event} is not an event automations start on`);
    }
  }
  if (!parsed.ok || problems.length > 0) {
    throw new AppError('ITEM_INVALID', 422, 'That definition does not fit its kind.', {
      problems,
    });
  }
  return parsed.body as AutomationBody;
}

const taskOut = (t: OpsTask): z.infer<typeof TaskDto> => ({
  id: t.id,
  title: t.title,
  recordType: t.recordType,
  recordId: t.recordId,
  assigneeUserId: t.assigneeUserId,
  assigneePermission: t.assigneePermission,
  city: t.city,
  dueAt: t.dueAt.toISOString(),
  status: t.status,
  ruleKey: t.ruleKey,
  runId: t.runId,
  createdAt: t.createdAt.toISOString(),
  closedBy: t.closedBy,
  closedAt: iso(t.closedAt),
});

const staffOf = (request: FastifyRequest): TaskViewer => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return { userId: principal.userId, permissions: principal.permissions, requestId: request.id };
};

/** A staff member's view of Ops' queue: their cities' tasks when they are scoped (C7). */
const taskViewerOf = (request: FastifyRequest): TaskViewer => {
  const allowed = placeAllowedOf(request);
  return {
    ...staffOf(request),
    ...(allowed ? { inCity: (city: string) => allowed({ city, pincode: null }) } : {}),
  };
};

/**
 * The run log, its calls and the dry run hold every city's records and their runs carry no city:
 * staff scoped to cities (cities.md C7) are refused them.
 */
function requireEveryCity(request: FastifyRequest): void {
  if (cityScopeOf(request.principal) !== null) {
    throw new AppError(
      'AUTOMATIONS_SCOPED',
      403,
      'Runs, calls and dry runs cover every city: staff who work in every city read them.',
    );
  }
}

const RuleKey = z.string().regex(/^[a-z][a-z0-9_.-]{1,59}$/);
const CallId = z.object({ id: z.string().regex(/^awd_[0-9A-HJKMNP-TV-Z]{26}$/) });
const TaskId = z.object({ id: z.string().regex(/^otk_[0-9A-HJKMNP-TV-Z]{26}$/) });

export function registerAutomationRoutes(
  app: ZodApp,
  deps: { outbound: Outbound; tasks: Tasks; dryRun: DryRunner },
): void {
  const { outbound, tasks, dryRun } = deps;

  app.get(
    '/admin/automations/triggers',
    {
      config: READ,
      schema: {
        operationId: 'listAutomationTriggers',
        tags,
        response: {
          200: z.object({
            events: z.array(z.object({ type: z.string(), label: z.string() })),
            coreFields: z.array(z.object({ field: z.string(), label: z.string() })),
            staffLists: z.array(z.string()),
          }),
        },
      },
    },
    async () => ({
      events: Object.entries(TRIGGER_EVENTS).map(([type, label]) => ({ type, label })),
      coreFields: Object.entries(CORE_FIELDS).map(([field, label]) => ({ field, label })),
      staffLists: [...STAFF_LISTS],
    }),
  );

  app.get(
    '/admin/automations/runs',
    {
      config: READ,
      schema: {
        operationId: 'listAutomationRuns',
        tags,
        querystring: z.object({
          rule: RuleKey.optional(),
          status: z.enum(RUN_STATUSES).optional(),
        }),
        response: { 200: z.object({ runs: z.array(RunDto) }) },
      },
    },
    async (request) => {
      requireEveryCity(request);
      const runs = await tasks.runs({ ruleKey: request.query.rule, status: request.query.status });
      return { runs: runs.map(({ run, calls }) => runOut(run, calls)) };
    },
  );

  app.get(
    '/admin/automations/calls',
    {
      config: READ,
      schema: {
        operationId: 'listAutomationCalls',
        tags,
        querystring: z.object({
          rule: RuleKey.optional(),
          /** `dead`: the dead-letter list. */
          status: z.enum(CALL_STATUSES).optional(),
          /** One webhook endpoint's calls (its delivery log). */
          endpoint: z.string().regex(ENDPOINT_KEY).optional(),
        }),
        response: { 200: z.object({ calls: z.array(CallDto) }) },
      },
    },
    async (request) => {
      requireEveryCity(request);
      const calls = await outbound.list({
        ruleKey: request.query.rule,
        status: request.query.status,
        endpoint: request.query.endpoint,
      });
      return { calls: calls.map(callOut) };
    },
  );

  app.post(
    '/admin/automations/dry-run',
    {
      config: DRY_RUN,
      schema: {
        operationId: 'dryRunAutomation',
        tags,
        body: z.object({
          /** A rule's body, saved or not; checked by the `automation` kind's schema. */
          body: z.unknown(),
          /** The rule's key when it is saved: its round robin goes on from its runs. */
          key: RuleKey.optional(),
        }),
        response: { 200: DryRunDto },
      },
    },
    async (request) => {
      const viewer = staffOf(request);
      // It reads every city's events and records (C7).
      requireEveryCity(request);
      const body = automationBodyOf(request.body.body);
      return dryRunOut(await dryRun.run(body, request.body.key, viewer));
    },
  );

  app.post(
    '/admin/automations/calls/:id/replay',
    {
      config: WEBHOOKS,
      schema: {
        operationId: 'replayAutomationCall',
        tags,
        params: CallId,
        response: { 200: CallDto },
      },
    },
    async (request) => {
      const viewer = staffOf(request);
      requireEveryCity(request);
      return callOut(
        await outbound.replay(request.params.id, {
          id: viewer.userId,
          requestId: viewer.requestId,
        }),
      );
    },
  );

  app.post(
    '/admin/automations/webhook-endpoints/:key/secret',
    {
      config: WEBHOOKS,
      schema: {
        operationId: 'rotateAutomationWebhookSecret',
        tags,
        params: z.object({ key: z.string().regex(ENDPOINT_KEY) }),
        response: {
          /** The secret, this once; the previous one still signs for 24 hours. */
          200: z.object({ secret: z.string() }),
        },
      },
    },
    async (request) => {
      const viewer = staffOf(request);
      return outbound.rotateSecret(request.params.key, {
        id: viewer.userId,
        requestId: viewer.requestId,
      });
    },
  );

  app.get(
    '/admin/automations/webhook-endpoints/:key/secret',
    {
      config: READ,
      schema: {
        operationId: 'getAutomationWebhookSecretState',
        tags,
        params: z.object({ key: z.string().regex(ENDPOINT_KEY) }),
        /** Whether a secret is set; never the secret. */
        response: { 200: z.object({ set: z.boolean() }) },
      },
    },
    async (request) => ({ set: await outbound.hasSecret(request.params.key) }),
  );

  app.post(
    '/admin/automations/webhook-endpoints/:key/test',
    {
      config: TEST_SEND,
      schema: {
        operationId: 'testAutomationWebhook',
        tags,
        params: z.object({ key: z.string().regex(ENDPOINT_KEY) }),
        response: {
          200: z.object({
            delivered: z.boolean(),
            statusCode: z.number().int().nullable(),
            error: z.string().nullable(),
            durationMs: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const viewer = staffOf(request);
      return outbound.testSend(request.params.key, {
        id: viewer.userId,
        requestId: viewer.requestId,
      });
    },
  );

  app.get(
    '/admin/ops-tasks',
    {
      config: STAFF,
      schema: {
        operationId: 'listOpsTasks',
        tags,
        querystring: z.object({ status: z.enum(TASK_STATUSES).optional() }),
        response: { 200: z.object({ tasks: z.array(TaskDto) }) },
      },
    },
    async (request) => ({
      tasks: (await tasks.list(taskViewerOf(request), request.query.status)).map(taskOut),
    }),
  );

  for (const [path, to] of [
    ['done', 'done'],
    ['cancel', 'cancelled'],
  ] as const) {
    app.post(
      `/admin/ops-tasks/:id/${path}`,
      {
        config: STAFF,
        schema: {
          operationId: path === 'done' ? 'completeOpsTask' : 'cancelOpsTask',
          tags,
          params: TaskId,
          response: { 200: TaskDto },
        },
      },
      async (request) => taskOut(await tasks.close(request.params.id, to, taskViewerOf(request))),
    );
  }
}
