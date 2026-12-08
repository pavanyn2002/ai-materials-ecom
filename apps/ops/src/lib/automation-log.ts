// The automations console's log (docs/design/adaptability.md §6.3, R3-29): runs, their calls and
// the dry run as core-api answers them (automations/routes.ts; the generated client follows once
// the contracts are regenerated), in words; webhook endpoints' drafts and test calls; Ops' task
// queue; and core-api's refusals as codes for the pages. Pure: unit-tested.
import { ACTION_LABEL, ENDPOINT_KEY, type ActionType } from './automations';
import { errorCode } from './messages';

const MAX_NOTE = 500;

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type RunStatus = 'running' | 'done' | 'partial' | 'failed' | 'budget_exceeded';
export type Outcome = 'done' | 'queued' | 'skipped' | 'failed';
export type CallStatus = 'pending' | 'delivered' | 'dead';

/** As core-api answers them (routes.ts); the generated client follows once regenerated. */
export interface ActionOutcome {
  type: string;
  outcome: Outcome;
  code?: string | undefined;
  detail?: string | undefined;
}

export interface AutomationCall {
  id: string;
  runId: string;
  ruleKey: string;
  actionIndex: number;
  kind: 'webhook' | 'notify';
  target: string;
  status: CallStatus;
  attempts: number;
  nextAttemptAt: string;
  lastAttemptAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  deliveredAt: string | null;
  deadAt: string | null;
  replays: number;
  createdAt: string;
}

export interface AutomationRun {
  id: string;
  ruleKey: string;
  ruleRevision: number;
  trigger: 'event' | 'schedule';
  triggerId: string;
  eventType: string | null;
  recordType: string | null;
  recordId: string | null;
  status: RunStatus;
  actions: ActionOutcome[];
  createdAt: string;
  finishedAt: string | null;
  calls: AutomationCall[];
}

export interface DryRunResult {
  from: string;
  to: string;
  trigger: 'event' | 'schedule';
  examined: number;
  caused: number;
  matched: number;
  overBudget: number;
  truncated: boolean;
  runs: {
    triggerId: string;
    eventType: string | null;
    occurredAt: string;
    recordType: string | null;
    recordId: string | null;
    status: Exclude<RunStatus, 'running'>;
    actions: ActionOutcome[];
  }[];
}

export const RUN_STATUS: Record<RunStatus, { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'info' },
  done: { label: 'Done', tone: 'success' },
  partial: { label: 'Partly failed', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  budget_exceeded: { label: 'Over budget', tone: 'warning' },
};

export const CALL_STATUS: Record<CallStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Being tried', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'success' },
  dead: { label: 'Dead letter', tone: 'danger' },
};

const OUTCOME_WORDS: Record<Outcome, [string, string]> = {
  done: ['Done', 'Would be done'],
  queued: ['Queued to send', 'Would be queued to send'],
  skipped: ['Skipped', 'Would be skipped'],
  failed: ['Failed', 'Would fail'],
};

/** Codes a run, a call or a test send carries, in words. */
export const CODE_WORDS: Readonly<Record<string, string>> = {
  no_record: 'the event names no record of that kind',
  not_a_lead: 'the record is not a lead',
  other_record_type: 'the field is on another kind of record',
  no_recipient: 'nobody to send it to',
  endpoint_not_in_force: 'the endpoint is not in force',
  no_secret: 'the endpoint has no signing secret',
  refused_address: 'the address is private, local or not https',
  host_not_allowed: 'the host is not on the allowed list',
  invalid_url: 'the address is not valid',
  dns_failed: 'the host name did not resolve',
  connection_failed: 'the receiver could not be reached',
  tls_failed: 'the receiver’s certificate was refused',
  comms_failed: 'Comms did not take the message',
  comms_unavailable: 'Comms is not connected',
  internal_error: 'the platform could not send it',
  timeout: 'the receiver did not answer in time',
  CUSTOM_FIELD_INVALID: 'the value does not fit the field',
  CUSTOM_FIELD_FORBIDDEN: 'the field cannot be written',
};

export function codeWords(code: string | null | undefined): string {
  if (!code) return '';
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return `the receiver answered ${http[1]}`;
  return CODE_WORDS[code] ?? code;
}

/** An action's outcome in words, as it was (the log) or would be (the dry run). */
export function outcomeWords(o: ActionOutcome, dry = false): string {
  const [past, would] = OUTCOME_WORDS[o.outcome] ?? [o.outcome, o.outcome];
  const label = ACTION_LABEL[o.type as ActionType] ?? o.type;
  const head = `${label}: ${(dry ? would : past).toLowerCase()}`;
  const why = codeWords(o.code);
  return why ? `${head} (${why})` : head;
}

/** The dry run's answer in a sentence. */
export function dryRunSummary(d: DryRunResult): string {
  const what = d.trigger === 'schedule' ? 'slots of its schedule' : 'events';
  const seen =
    d.examined === 0
      ? `No ${what} in the last 7 days`
      : `${d.examined} ${what} in the last 7 days${d.truncated ? ' (the oldest looked at)' : ''}`;
  const caused = d.caused > 0 ? `; ${d.caused} caused by automations start nothing` : '';
  const ran = d.matched - d.overBudget;
  const times = (n: number) => (n === 1 ? '1 time' : `${n} times`);
  const over = d.overBudget > 0 ? `, ${d.overBudget} over its budget` : '';
  const verdict =
    d.matched === 0
      ? 'the rule would not have run.'
      : `the condition held ${times(d.matched)}: the rule would have run ${times(ran)}${over}.`;
  return `${seen}${caused}; ${verdict}`;
}

/** A dead or delivered call may go again (outbound.ts replay), by webhooks:manage. */
export const mayReplay = (
  call: Pick<AutomationCall, 'status'>,
  permissions: readonly string[],
): boolean => call.status !== 'pending' && permissions.includes('webhooks:manage');

/** Runs per rule over a log: how many, and how many failed or partly. */
export function runCounts(runs: readonly Pick<AutomationRun, 'ruleKey' | 'status'>[]) {
  const counts = new Map<string, { runs: number; failed: number }>();
  for (const r of runs) {
    const c = counts.get(r.ruleKey) ?? { runs: 0, failed: 0 };
    counts.set(r.ruleKey, {
      runs: c.runs + 1,
      failed: c.failed + (r.status === 'failed' || r.status === 'partial' ? 1 : 0),
    });
  }
  return counts;
}

// ---- Webhook endpoints -------------------------------------------------------------------------

export type EndpointRead =
  | {
      ok: true;
      body: {
        kind: 'webhook_endpoint';
        key: string;
        body: { name: string; url: string; description?: string };
        note?: string;
      };
    }
  | { ok: false; error: 'endpoint_key' | 'endpoint_name' | 'endpoint_url' | 'item_note' };

/** W1 as far as the console can say: https, no credentials, a name or address (core-api checks). */
export function endpointUrlOk(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && raw.length <= 500;
  } catch {
    return false;
  }
}

/** A webhook endpoint's draft from its form (two people always activate it). */
export function endpointDraftFrom(form: FormData, fixedKey?: string): EndpointRead {
  const get = (name: string) => String(form.get(name) ?? '').trim();
  const key = fixedKey ?? get('key');
  const name = get('name');
  const url = get('url');
  const description = get('description');
  const note = get('note');
  if (!ENDPOINT_KEY.test(key)) return { ok: false, error: 'endpoint_key' };
  if (name.length < 1 || name.length > 80 || description.length > 500) {
    return { ok: false, error: 'endpoint_name' };
  }
  if (!endpointUrlOk(url)) return { ok: false, error: 'endpoint_url' };
  if (note.length > MAX_NOTE) return { ok: false, error: 'item_note' };
  return {
    ok: true,
    body: {
      kind: 'webhook_endpoint',
      key,
      body: { name, url, ...(description ? { description } : {}) },
      ...(note ? { note } : {}),
    },
  };
}

/** A test call's answer (`POST /admin/automations/webhook-endpoints/:key/test`). */
export interface TestSend {
  delivered: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number;
}

/** A test call's answer in words. */
export function testSendWords(t: Pick<TestSend, 'delivered' | 'statusCode' | 'error'>): string {
  return t.delivered
    ? `Delivered: the endpoint answered ${t.statusCode ?? 'OK'}.`
    : `Not delivered: ${codeWords(t.error) || 'it failed'}.`;
}

// ---- Ops' task queue ---------------------------------------------------------------------------

export type TaskStatus = 'open' | 'done' | 'cancelled';

export interface OpsTask {
  id: string;
  title: string;
  recordType: string | null;
  recordId: string | null;
  assigneeUserId: string | null;
  assigneePermission: string | null;
  city: string | null;
  dueAt: string;
  status: TaskStatus;
  ruleKey: string;
  runId: string;
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
}

export const TASK_STATUSES: readonly TaskStatus[] = ['open', 'done', 'cancelled'];

export const taskStatusOf = (value: unknown): TaskStatus =>
  TASK_STATUSES.includes(value as TaskStatus) ? (value as TaskStatus) : 'open';

/** When a task is due, against now: overdue tasks say so. */
export function taskDue(dueAt: string, now: Date): { text: string; overdue: boolean } {
  const ms = Date.parse(dueAt) - now.getTime();
  const hours = Math.round(Math.abs(ms) / 3_600_000);
  const span = hours < 1 ? 'less than an hour' : hours === 1 ? '1 hour' : `${hours} hours`;
  return ms < 0
    ? { text: `Overdue by ${span}`, overdue: true }
    : { text: `Due in ${span}`, overdue: false };
}

/** Who a task is for, in words: a named person by name where one is known, else by id. */
export const taskFor = (
  t: Pick<OpsTask, 'assigneeUserId' | 'assigneePermission' | 'city'>,
  me: string,
  names: ReadonlyMap<string, string> = new Map(),
): string =>
  t.assigneeUserId
    ? t.assigneeUserId === me
      ? 'You'
      : (names.get(t.assigneeUserId) ?? t.assigneeUserId)
    : `Anyone with ${t.assigneePermission}${t.city ? ` in ${t.city}` : ''}`;

/** Ops' record pages a task can link to. */
export function recordHref(type: string | null, id: string | null): string | null {
  if (!type || !id) return null;
  switch (type) {
    case 'crm_leads':
      return `/crm/${id}`;
    case 'support_tickets':
      return `/support/${id}`;
    case 'projects':
      return `/projects/${id}`;
    default:
      return null;
  }
}

/**
 * A refusal as a code for the page: a clash on a call is "still being tried", on a task "already
 * closed".
 */
export function automationError(error: unknown, on: 'call' | 'task' | 'other' = 'other'): string {
  const code = errorCode(error);
  if (code === 'INVALID_TRANSITION' && on === 'call') return 'call_pending';
  if (code === 'INVALID_TRANSITION' && on === 'task') return 'task_closed';
  return code;
}

const AUTOMATIONS_PATH =
  /^\/settings\/automations(\/(webhooks(\/[a-z][a-z0-9_-]{1,39})?|[a-z][a-z0-9_.-]{1,59}))?$/;

/** core-api's 422 problems, every one (a rule may have many). */
export function everyProblemOf(error: unknown): string[] {
  const problems = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details?.problems;
  return Array.isArray(problems)
    ? problems.filter((p): p is string => typeof p === 'string').slice(0, 100)
    : [];
}

/** Where the automations console's forms return: one of its own pages, never elsewhere. */
export function automationsPath(value: unknown): string {
  return typeof value === 'string' && AUTOMATIONS_PATH.test(value)
    ? value
    : '/settings/automations';
}
