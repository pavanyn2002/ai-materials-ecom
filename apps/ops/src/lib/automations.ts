// The automations console's rules (docs/design/adaptability.md §6.3, R3-29): a rule as a form
// (trigger, condition rows, actions, budget) and back, what core-api's `automation` kind would
// refuse said before anything is sent (a mirror of kinds.ts and expression.ts: core-api checks it
// all again and its problems are shown too), and a rule in words. Runs, calls, the dry run,
// webhook endpoints and Ops' tasks are automation-log.ts's. Pure: unit-tested.
import { z } from 'zod';

// ---- What core-api takes (services/core-api/src/modules/automations) -------------------------

export const RULE_KEY = /^[a-z][a-z0-9_.-]{1,59}$/;
/** Keys the console's own pages take (/settings/automations/new, …/webhooks). */
const RESERVED_KEYS: readonly string[] = ['new', 'webhooks'];
/** A key a new rule may take. */
export const ruleKeyOk = (key: string) => RULE_KEY.test(key) && !RESERVED_KEYS.includes(key);
export const ENDPOINT_KEY = /^[a-z][a-z0-9_-]{1,39}$/;
export const USER_ID = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;
export const CALL_ID = /^awd_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TASK_ID = /^otk_[0-9A-HJKMNP-TV-Z]{26}$/;
const TEMPLATE_KEY = /^[a-z][a-z0-9_.-]{1,99}$/;
const PERMISSION = /^[a-z][a-z_]*(:[a-z][a-z_]*)+$/;
const FIELD_KEY = /^[a-z][a-z0-9_]{1,39}\.[a-z][a-z0-9_]{1,31}$/;
const VARIABLE = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const EVENT_TYPE = /^[a-z][a-z-]*(\.[a-z][a-z_]*){2,}\.v[1-9]\d*$/;
/** A path into the trigger's facts: `data.*`, `event.*` or `record.*`, one to six names. */
export const PATH = /^(data|event|record)(\.[A-Za-z_][A-Za-z0-9_]{0,63}){1,6}$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const WHOLE = /^\d{1,4}$/;

export const MAX_ACTIONS = 10;
export const MAX_OPERATORS = 20;
const MAX_LIST = 50;
const MAX_TEXT = 200;
const MAX_STAFF = 20;
const MAX_RULE_RUNS = 1_000;
const MAX_HOURS = 720;
const MAX_NOTE = 500;
/** The one core field a rule sets (kinds.ts CORE_FIELDS). */
export const FOLLOW_UP_FIELD = 'core:lead_follow_up_hours';

export const COMPARISONS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'contains',
  'exists',
] as const;
export type Comparison = (typeof COMPARISONS)[number];

export const COMPARISON_WORDS: Record<Comparison, string> = {
  eq: 'is',
  ne: 'is not',
  gt: 'is more than',
  gte: 'is at least',
  lt: 'is less than',
  lte: 'is at most',
  in: 'is one of',
  contains: 'contains',
  exists: 'is set',
};

/** Paths offered beside the field box; any path of the grammar may be typed. */
export const PATH_SUGGESTIONS = [
  'record.state',
  'record.city',
  'record.serviceCode',
  'record.custom.',
  'data.stageCode',
  'data.assignedTo',
  'data.status',
  'event.hourIst',
  'event.weekdayIst',
] as const;

export const STAFF_LISTS = ['finance', 'support', 'presales'] as const;
export type StaffList = (typeof STAFF_LISTS)[number];
export const TICKET_TEAMS = ['support', 'ops', 'finance'] as const;
export type TicketTeam = (typeof TICKET_TEAMS)[number];
export const ACTION_TYPES = [
  'assign',
  'create_task',
  'notify',
  'set_field',
  'call_webhook',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const ACTION_LABEL: Record<ActionType, string> = {
  assign: 'Assign the lead or ticket',
  create_task: 'Make a task in Ops',
  notify: 'Send a message',
  set_field: 'Set a field',
  call_webhook: 'Call a webhook endpoint',
};

export const STRATEGY_WORDS = {
  named: 'to one person',
  round_robin: 'round robin',
  least_open: 'to whoever has the fewest open',
} as const;
export type Strategy = keyof typeof STRATEGY_WORDS;

// ---- The form's draft -------------------------------------------------------------------------

export interface ConditionRow {
  path: string;
  op: Comparison;
  value: string;
}

export interface Recipients {
  customer: boolean;
  vendor: boolean;
  assignee: boolean;
  list: '' | StaffList;
  staff: string[];
}

export type ActionDraft =
  | { type: 'notify'; template: string; recipients: Recipients; variables: string }
  | {
      type: 'assign';
      target: 'lead' | 'ticket';
      strategy: Strategy;
      staff: string[];
      team: '' | TicketTeam;
    }
  | {
      type: 'create_task';
      title: string;
      assignee: 'staff' | 'permission';
      userId: string;
      permission: string;
      /** A city's name, `record` for the record's own, or empty. */
      city: string;
      dueInHours: string;
    }
  | {
      type: 'set_field';
      field: string;
      valueKind: 'text' | 'number' | 'boolean' | 'list' | 'empty';
      value: string;
    }
  | { type: 'call_webhook'; endpoint: string };

export interface RuleDraft {
  name: string;
  description: string;
  when: 'event' | 'schedule';
  event: string;
  cron: string;
  match: 'all' | 'any';
  conditions: ConditionRow[];
  /** A condition the rows cannot show (nested), from the revision before: kept as it is. */
  advancedIf: unknown;
  actions: ActionDraft[];
  maxRunsPerHour: string;
}

const text = (most: number) => z.string().max(most);
const Ids = z.array(text(40)).max(MAX_STAFF + 5);

/** The draft's shape as a server action takes it from the form (its rules: draftProblems). */
export const RuleDraftShape = z.object({
  name: text(200),
  description: text(1000),
  when: z.enum(['event', 'schedule']),
  event: text(120),
  cron: text(120),
  match: z.enum(['all', 'any']),
  conditions: z
    .array(z.object({ path: text(400), op: z.enum(COMPARISONS), value: text(4000) }))
    .max(MAX_OPERATORS + 5),
  advancedIf: z.unknown(),
  actions: z
    .array(
      z.discriminatedUnion('type', [
        z.object({
          type: z.literal('notify'),
          template: text(120),
          recipients: z.object({
            customer: z.boolean(),
            vendor: z.boolean(),
            assignee: z.boolean(),
            list: z.union([z.literal(''), z.enum(STAFF_LISTS)]),
            staff: Ids,
          }),
          variables: text(6000),
        }),
        z.object({
          type: z.literal('assign'),
          target: z.enum(['lead', 'ticket']),
          strategy: z.enum(['named', 'round_robin', 'least_open']),
          staff: Ids,
          team: z.union([z.literal(''), z.enum(TICKET_TEAMS)]),
        }),
        z.object({
          type: z.literal('create_task'),
          title: text(200),
          assignee: z.enum(['staff', 'permission']),
          userId: text(40),
          permission: text(80),
          city: text(100),
          dueInHours: text(10),
        }),
        z.object({
          type: z.literal('set_field'),
          field: text(100),
          valueKind: z.enum(['text', 'number', 'boolean', 'list', 'empty']),
          value: text(4096),
        }),
        z.object({ type: z.literal('call_webhook'), endpoint: text(60) }),
      ]),
    )
    .max(MAX_ACTIONS + 5),
  maxRunsPerHour: text(10),
});

export const emptyRecipients = (): Recipients => ({
  customer: false,
  vendor: false,
  assignee: false,
  list: '',
  staff: [],
});

/** A new action of a type, with what it needs blank. */
export function newAction(type: ActionType): ActionDraft {
  switch (type) {
    case 'notify':
      return { type, template: '', recipients: emptyRecipients(), variables: '' };
    case 'assign':
      return { type, target: 'lead', strategy: 'round_robin', staff: [], team: '' };
    case 'create_task':
      return {
        type,
        title: '',
        assignee: 'permission',
        userId: '',
        permission: '',
        city: '',
        dueInHours: '24',
      };
    case 'set_field':
      return { type, field: '', valueKind: 'text', value: '' };
    case 'call_webhook':
      return { type, endpoint: '' };
  }
}

export const emptyDraft = (): RuleDraft => ({
  name: '',
  description: '',
  when: 'event',
  event: '',
  cron: '',
  match: 'all',
  conditions: [],
  advancedIf: null,
  actions: [newAction('assign')],
  maxRunsPerHour: '',
});

/** A key from a rule's name, while its author has not typed one. */
export function keyFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 60);
  return slug.length >= 2 ? slug : '';
}

// ---- Draft → body ----------------------------------------------------------------------------

export type Scalar = string | number | boolean | null;

/** A typed value: numbers and true/false as such, text in quotes kept as text. */
export function scalarOf(raw: string): Scalar {
  const value = raw.trim();
  if (NUMBER.test(value)) return Number(value);
  if (value === 'true' || value === 'false') return value === 'true';
  const quoted = /^"(.*)"$/.exec(value);
  return quoted ? quoted[1]! : value;
}

const listOf = (raw: string) =>
  raw
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');

function comparisonOf(row: ConditionRow): Record<string, unknown> {
  const path = row.path.trim();
  if (row.op === 'exists') return { op: row.op, path };
  if (row.op === 'in') return { op: row.op, path, value: listOf(row.value).map(scalarOf) };
  return { op: row.op, path, value: scalarOf(row.value) };
}

/** `name = data.x` reads a fact; `name = text` (or a number, true, false) is a literal. */
export function variablesOf(raw: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const line of raw.split('\n')) {
    const at = line.indexOf('=');
    if (at < 0) continue;
    const name = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    if (name === '') continue;
    out[name] = PATH.test(value) ? { path: value } : scalarOf(value);
  }
  return out;
}

function recipientsOf(r: Recipients): Record<string, unknown>[] {
  return [
    ...(r.customer ? [{ kind: 'customer' }] : []),
    ...(r.vendor ? [{ kind: 'vendor' }] : []),
    ...(r.assignee ? [{ kind: 'assignee' }] : []),
    ...(r.list ? [{ kind: 'list', list: r.list }] : []),
    ...(r.staff.length > 0 ? [{ kind: 'staff', userIds: r.staff }] : []),
  ];
}

function fieldValueOf(a: Extract<ActionDraft, { type: 'set_field' }>): unknown {
  if (a.field.trim() === FOLLOW_UP_FIELD) return Number(a.value.trim());
  switch (a.valueKind) {
    case 'number':
      return Number(a.value.trim());
    case 'boolean':
      return a.value === 'true';
    case 'list':
      return listOf(a.value);
    case 'empty':
      return null;
    default:
      return a.value;
  }
}

function actionBody(a: ActionDraft): Record<string, unknown> {
  switch (a.type) {
    case 'notify':
      return {
        type: a.type,
        template: a.template.trim(),
        to: recipientsOf(a.recipients),
        variables: variablesOf(a.variables),
      };
    case 'assign':
      return {
        type: a.type,
        target: a.target,
        strategy: a.strategy,
        staff: a.staff,
        ...(a.target === 'ticket' && a.team ? { team: a.team } : {}),
      };
    case 'create_task': {
      const city = a.city.trim();
      return {
        type: a.type,
        title: a.title.trim(),
        assignee:
          a.assignee === 'staff'
            ? { kind: 'staff', userId: a.userId.trim() }
            : {
                kind: 'permission',
                permission: a.permission.trim(),
                ...(city ? { city } : {}),
              },
        dueInHours: Number(a.dueInHours.trim()),
      };
    }
    case 'set_field':
      return { type: a.type, field: a.field.trim(), value: fieldValueOf(a) };
    case 'call_webhook':
      return { type: a.type, endpoint: a.endpoint.trim() };
  }
}

/** The condition: the rows (one, or all/any of them), or the one kept from before. */
export function conditionOf(draft: RuleDraft): unknown {
  if (draft.advancedIf !== null && draft.advancedIf !== undefined) return draft.advancedIf;
  if (draft.conditions.length === 0) return undefined;
  if (draft.conditions.length === 1) return comparisonOf(draft.conditions[0]!);
  return { [draft.match]: draft.conditions.map(comparisonOf) };
}

/** The `automation` body core-api takes (kinds.ts AutomationBody). */
export function bodyFromDraft(draft: RuleDraft): Record<string, unknown> {
  const condition = conditionOf(draft);
  const description = draft.description.trim();
  const budget = draft.maxRunsPerHour.trim();
  return {
    name: draft.name.trim(),
    ...(description ? { description } : {}),
    when:
      draft.when === 'event'
        ? { kind: 'event', event: draft.event.trim() }
        : { kind: 'schedule', cron: draft.cron.trim() },
    ...(condition === undefined ? {} : { if: condition }),
    then: draft.actions.map(actionBody),
    ...(budget ? { maxRunsPerHour: Number(budget) } : {}),
  };
}

// ---- Body → draft (a new revision starts from the one in force) -------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const shown = (v: unknown) =>
  typeof v === 'string' && (NUMBER.test(v) || v === 'true' || v === 'false')
    ? `"${v}"`
    : v === null || v === undefined
      ? ''
      : String(v);

function rowOf(c: unknown): ConditionRow | null {
  if (!isRecord(c) || typeof c.op !== 'string' || typeof c.path !== 'string') return null;
  if (!(COMPARISONS as readonly string[]).includes(c.op)) return null;
  const value = Array.isArray(c.value) ? c.value.map(shown).join(', ') : shown(c.value);
  return { path: c.path, op: c.op as Comparison, value };
}

function conditionsFrom(expr: unknown): Pick<RuleDraft, 'match' | 'conditions' | 'advancedIf'> {
  const none = { match: 'all' as const, conditions: [], advancedIf: null };
  if (expr === undefined || expr === null) return none;
  const one = rowOf(expr);
  if (one) return { ...none, conditions: [one] };
  if (isRecord(expr)) {
    const match = Array.isArray(expr.all) ? 'all' : Array.isArray(expr.any) ? 'any' : null;
    const rows = match ? (expr[match] as unknown[]).map(rowOf) : [];
    if (match && rows.every((r): r is ConditionRow => r !== null)) {
      return { match, conditions: rows, advancedIf: null };
    }
  }
  return { ...none, advancedIf: expr };
}

function actionFrom(a: unknown): ActionDraft | null {
  if (!isRecord(a)) return null;
  switch (a.type) {
    case 'notify': {
      const to = Array.isArray(a.to) ? a.to.filter(isRecord) : [];
      const kinds = new Set(to.map((r) => r.kind));
      const list = to.find((r) => r.kind === 'list')?.list;
      const staff = to.find((r) => r.kind === 'staff')?.userIds;
      const variables = isRecord(a.variables)
        ? Object.entries(a.variables)
            .map(([k, v]) => `${k} = ${isRecord(v) ? str(v.path) : shown(v)}`)
            .join('\n')
        : '';
      return {
        type: 'notify',
        template: str(a.template),
        recipients: {
          customer: kinds.has('customer'),
          vendor: kinds.has('vendor'),
          assignee: kinds.has('assignee'),
          list: (STAFF_LISTS as readonly unknown[]).includes(list) ? (list as StaffList) : '',
          staff: Array.isArray(staff) ? staff.map(str) : [],
        },
        variables,
      };
    }
    case 'assign': {
      const strategy = Object.hasOwn(STRATEGY_WORDS, str(a.strategy))
        ? (a.strategy as Strategy)
        : 'round_robin';
      const team = (TICKET_TEAMS as readonly unknown[]).includes(a.team)
        ? (a.team as TicketTeam)
        : '';
      return {
        type: 'assign',
        target: a.target === 'ticket' ? 'ticket' : 'lead',
        strategy,
        staff: Array.isArray(a.staff) ? a.staff.map(str) : [],
        team,
      };
    }
    case 'create_task': {
      const who: Record<string, unknown> = isRecord(a.assignee) ? a.assignee : {};
      return {
        type: 'create_task',
        title: str(a.title),
        assignee: who.kind === 'staff' ? 'staff' : 'permission',
        userId: str(who.userId),
        permission: str(who.permission),
        city: str(who.city),
        dueInHours: typeof a.dueInHours === 'number' ? String(a.dueInHours) : '24',
      };
    }
    case 'set_field': {
      const v = a.value;
      const valueKind = Array.isArray(v)
        ? 'list'
        : v === null
          ? 'empty'
          : typeof v === 'number'
            ? 'number'
            : typeof v === 'boolean'
              ? 'boolean'
              : 'text';
      return {
        type: 'set_field',
        field: str(a.field),
        valueKind,
        value: Array.isArray(v) ? v.map(str).join(', ') : v === null ? '' : String(v),
      };
    }
    case 'call_webhook':
      return { type: 'call_webhook', endpoint: str(a.endpoint) };
    default:
      return null;
  }
}

/** The form's start: the body in force, or an empty rule. */
export function draftFromBody(body: unknown): RuleDraft {
  if (!isRecord(body)) return emptyDraft();
  const when = isRecord(body.when) ? body.when : {};
  return {
    name: str(body.name),
    description: str(body.description),
    when: when.kind === 'schedule' ? 'schedule' : 'event',
    event: str(when.event),
    cron: str(when.cron),
    ...conditionsFrom(body.if),
    actions: (Array.isArray(body.then) ? body.then : [])
      .map(actionFrom)
      .filter((a): a is ActionDraft => a !== null),
    maxRunsPerHour: typeof body.maxRunsPerHour === 'number' ? String(body.maxRunsPerHour) : '',
  };
}

// ---- What core-api would refuse ----------------------------------------------------------------

const wholeIn = (raw: string, min: number, max: number) =>
  WHOLE.test(raw.trim()) && Number(raw) >= min && Number(raw) <= max;

/** The minute is one number (at most hourly), then four fields (schedule.ts parseCron). */
function cronProblem(cron: string): string | null {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return 'a schedule has five fields: minute hour day month weekday';
  if (!/^\d{1,2}$/.test(parts[0]!) || Number(parts[0]) > 59) {
    return 'the minute is one number from 0 to 59 (a rule runs at most once an hour)';
  }
  const field = /^(\*|\*\/\d{1,2}|\d{1,2}(-\d{1,2})?)(,(\*\/\d{1,2}|\d{1,2}(-\d{1,2})?))*$/;
  return parts.slice(1).every((p) => field.test(p))
    ? null
    : 'hour, day, month and weekday take *, numbers, lists, ranges and */steps';
}

function conditionProblems(draft: RuleDraft): string[] {
  const problems: string[] = [];
  draft.conditions.forEach((row, i) => {
    const at = `Condition ${i + 1}`;
    if (!PATH.test(row.path.trim())) {
      problems.push(`${at}: a field such as record.state or data.stageCode`);
    }
    if (row.op === 'exists') return;
    if (row.op === 'in') {
      const values = listOf(row.value);
      if (values.length === 0 || values.length > MAX_LIST) {
        problems.push(`${at}: 1 to ${MAX_LIST} values, separated by commas`);
      }
      if (values.some((v) => v.length > MAX_TEXT)) problems.push(`${at}: each value up to 200`);
    } else if (row.value.trim() === '' || row.value.length > MAX_TEXT) {
      problems.push(`${at}: a value of up to ${MAX_TEXT} characters`);
    }
  });
  const operators = draft.conditions.length + (draft.conditions.length > 1 ? 1 : 0);
  if (operators > MAX_OPERATORS) {
    problems.push(`at most ${MAX_OPERATORS} operators in the condition; this has ${operators}`);
  }
  if (
    draft.when === 'schedule' &&
    draft.advancedIf === null &&
    draft.conditions.some((c) => !c.path.trim().startsWith('event.'))
  ) {
    problems.push('a scheduled rule reads only event.* (the slot’s time)');
  }
  return problems;
}

const staffProblems = (ids: readonly string[], at: string) =>
  ids.length > MAX_STAFF || ids.some((id) => !USER_ID.test(id))
    ? [`${at}: up to ${MAX_STAFF} people, each a staff user id (usr_…)`]
    : [];

/** Whether an action works on the trigger's record (a schedule has none; kinds.ts needsRecord). */
export function actionNeedsRecord(a: ActionDraft): boolean {
  return (
    a.type === 'assign' ||
    a.type === 'set_field' ||
    (a.type === 'notify' &&
      (a.recipients.customer || a.recipients.vendor || a.recipients.assignee)) ||
    (a.type === 'create_task' && a.assignee === 'permission' && a.city.trim() === 'record')
  );
}

function actionProblems(a: ActionDraft, at: string): string[] {
  switch (a.type) {
    case 'notify': {
      const p: string[] = [];
      if (!TEMPLATE_KEY.test(a.template.trim())) p.push(`${at}: a message template’s key`);
      const to = recipientsOf(a.recipients).length;
      if (to === 0) p.push(`${at}: choose who it goes to`);
      if (a.recipients.staff.length > 0) p.push(...staffProblems(a.recipients.staff, at));
      const names = Object.keys(variablesOf(a.variables));
      if (names.length > 20 || names.some((n) => !VARIABLE.test(n))) {
        p.push(`${at}: up to 20 variables, one a line as name = data.field or text`);
      }
      return p;
    }
    case 'assign': {
      const p = [...staffProblems(a.staff, at)];
      if (a.staff.length === 0) p.push(`${at}: choose who it goes to`);
      if (a.strategy === 'named' && a.staff.length !== 1) {
        p.push(`${at}: a named assignment names one person`);
      }
      if (a.target === 'ticket' && !a.team) p.push(`${at}: a ticket’s assignment names its team`);
      return p;
    }
    case 'create_task': {
      const p: string[] = [];
      const title = a.title.trim();
      if (title.length < 3 || title.length > 120) p.push(`${at}: a title of 3 to 120 characters`);
      if (a.assignee === 'staff' && !USER_ID.test(a.userId.trim())) {
        p.push(`${at}: the person’s staff user id (usr_…)`);
      }
      if (a.assignee === 'permission' && !PERMISSION.test(a.permission.trim())) {
        p.push(`${at}: a permission such as crm:manage`);
      }
      if (a.city.trim().length > 80) p.push(`${at}: a city of up to 80 characters`);
      if (!wholeIn(a.dueInHours, 1, MAX_HOURS)) p.push(`${at}: due in 1 to 720 whole hours`);
      return p;
    }
    case 'set_field': {
      const field = a.field.trim();
      if (field === FOLLOW_UP_FIELD) {
        return wholeIn(a.value, 1, MAX_HOURS) ? [] : [`${at}: the follow-up in 1 to 720 hours`];
      }
      const p: string[] = [];
      if (!FIELD_KEY.test(field)) p.push(`${at}: a custom field’s key, as crm_leads.priority`);
      if (a.valueKind === 'number' && !NUMBER.test(a.value.trim())) p.push(`${at}: a number`);
      if (a.valueKind === 'text' && a.value.length > 4096) p.push(`${at}: up to 4096 characters`);
      return p;
    }
    case 'call_webhook':
      return ENDPOINT_KEY.test(a.endpoint.trim()) ? [] : [`${at}: choose a webhook endpoint`];
  }
}

/** Everything the `automation` kind would refuse in this draft, in words; empty when none. */
export function draftProblems(draft: RuleDraft): string[] {
  const problems: string[] = [];
  const name = draft.name.trim();
  if (name.length < 1 || name.length > 80) problems.push('Give the rule a name of 1 to 80');
  if (draft.description.trim().length > 500) problems.push('Keep the description to 500');
  if (draft.when === 'event' && !EVENT_TYPE.test(draft.event.trim())) {
    problems.push('Choose the event the rule starts on');
  }
  if (draft.when === 'schedule') {
    const cron = cronProblem(draft.cron);
    if (cron) problems.push(`Schedule: ${cron}`);
  }
  problems.push(...conditionProblems(draft));
  if (draft.actions.length < 1 || draft.actions.length > MAX_ACTIONS) {
    problems.push(`A rule does 1 to ${MAX_ACTIONS} actions`);
  }
  draft.actions.forEach((a, i) => {
    const at = `Action ${i + 1}`;
    problems.push(...actionProblems(a, at));
    if (draft.when === 'schedule' && actionNeedsRecord(a)) {
      problems.push(`${at}: needs a record; a schedule has none`);
    }
  });
  if (draft.maxRunsPerHour.trim() && !wholeIn(draft.maxRunsPerHour, 1, MAX_RULE_RUNS)) {
    problems.push(`Budget: 1 to ${MAX_RULE_RUNS} runs an hour, or empty for the setting’s`);
  }
  return problems;
}

/** D-ADAPT-3 (kinds.ts automationNeedsTwo): webhooks, fields, customers' or vendors' messages. */
export function needsSecondPerson(draft: Pick<RuleDraft, 'actions'>): boolean {
  return draft.actions.some(
    (a) =>
      a.type === 'call_webhook' ||
      a.type === 'set_field' ||
      (a.type === 'notify' && (a.recipients.customer || a.recipients.vendor)),
  );
}

export type DraftRead =
  | { ok: true; key: string; body: Record<string, unknown>; note?: string }
  | { ok: false; error: 'rule_key' | 'rule_form' | 'item_note'; problems: string[] };

/** A server action's read of the builder's form: the key, the draft (as JSON) and a note. */
export function ruleDraftFrom(form: FormData): DraftRead {
  const key = String(form.get('key') ?? '').trim();
  const note = String(form.get('note') ?? '').trim();
  if (!ruleKeyOk(key)) return { ok: false, error: 'rule_key', problems: [] };
  if (note.length > MAX_NOTE) return { ok: false, error: 'item_note', problems: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get('draft') ?? ''));
  } catch {
    return { ok: false, error: 'rule_form', problems: [] };
  }
  const parsed = RuleDraftShape.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'rule_form', problems: [] };
  const draft: RuleDraft = { ...parsed.data, advancedIf: parsed.data.advancedIf ?? null };
  const problems = draftProblems(draft);
  if (problems.length > 0) return { ok: false, error: 'rule_form', problems };
  return { ok: true, key, body: bodyFromDraft(draft), ...(note ? { note } : {}) };
}

// ---- A rule in words -------------------------------------------------------------------------

const listWords = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

const valueWords = (v: unknown): string => {
  if (Array.isArray(v)) return v.map(valueWords).join(', ');
  return typeof v === 'string' ? `“${v}”` : String(v);
};

/** A condition in words, nested in brackets. */
export function conditionWords(expr: unknown): string {
  if (!isRecord(expr)) return '';
  const group = (items: unknown, joiner: string) =>
    (Array.isArray(items) ? items : [])
      .map((e) => {
        const words = conditionWords(e);
        return isRecord(e) && !('op' in e) ? `(${words})` : words;
      })
      .join(joiner);
  if ('all' in expr) return group(expr.all, ' and ');
  if ('any' in expr) return group(expr.any, ' or ');
  if ('not' in expr) return `not (${conditionWords(expr.not)})`;
  const op = COMPARISON_WORDS[expr.op as Comparison] ?? String(expr.op);
  return expr.op === 'exists'
    ? `${str(expr.path)} ${op}`
    : `${str(expr.path)} ${op} ${valueWords(expr.value)}`;
}

/** One action in words; `who` names a staff id. */
export function actionWords(action: unknown, who: (id: string) => string = (id) => id): string {
  const a = actionFrom(action);
  if (!a) return 'An action this console does not know';
  switch (a.type) {
    case 'notify': {
      const r = a.recipients;
      const to = [
        ...(r.customer ? ['the customer'] : []),
        ...(r.vendor ? ['the vendor'] : []),
        ...(r.assignee ? ['the assignee'] : []),
        ...(r.list ? [`the ${r.list} list`] : []),
        ...r.staff.map(who),
      ];
      return `Send the message ${a.template} to ${listWords(to)}`;
    }
    case 'assign': {
      const what = a.target === 'lead' ? 'lead' : `ticket (team ${a.team || 'support'})`;
      return a.strategy === 'named'
        ? `Assign the ${what} to ${who(a.staff[0] ?? '')}`
        : `Assign the ${what} ${STRATEGY_WORDS[a.strategy]} among ${listWords(a.staff.map(who))}`;
    }
    case 'create_task': {
      const where =
        a.city === '' ? '' : a.city === 'record' ? ' in the record’s city' : ` in ${a.city}`;
      const forWhom = a.assignee === 'staff' ? who(a.userId) : `holders of ${a.permission}${where}`;
      return `Make the task “${a.title}” for ${forWhom}, due in ${a.dueInHours} hours`;
    }
    case 'set_field': {
      if (a.field === FOLLOW_UP_FIELD) {
        return `Set the lead’s next follow-up ${a.value} hours from the run`;
      }
      const value = a.valueKind === 'empty' ? 'nothing' : valueWords(fieldValueOf(a));
      return `Set ${a.field} to ${value}`;
    }
    case 'call_webhook':
      return `Call the webhook endpoint ${a.endpoint}`;
  }
}

/** When a rule starts, in words; `events` are core-api's labels by type. */
export function triggerWords(body: unknown, events: ReadonlyMap<string, string>): string {
  const when = isRecord(body) && isRecord(body.when) ? body.when : {};
  if (when.kind === 'schedule') return `On the schedule ${str(when.cron)} (India time)`;
  const type = str(when.event);
  return `When ${(events.get(type) ?? type).replace(/^A /, 'a ')}`;
}
