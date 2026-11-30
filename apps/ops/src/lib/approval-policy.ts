// The approval policy editor's rules (docs/design/adaptability.md §6.2, §6.2.1; R3-27): a
// policy's body as a form instead of JSON. Rules in order, the first whose conditions hold
// deciding; each either approves its band automatically or adds up to six stages after the coded
// approver, with who decides (holders of a permission, named staff, or any n of several), the
// constraints, the SLA and what happens past it. Amounts are typed in rupees and sent in paise.
// The checks mirror core-api's schema (approval-policy.ts) so a draft is refused here, in words,
// before it is sent; core-api checks it all again. Every change returns a new draft. Pure.
import { paiseFromRupees, rupeesInput } from './money';

export const APPROVAL_POLICY_KIND = 'approval_policy';

/** As core-api's approval-policy.ts takes them. */
export const MAX_RULES = 20;
export const MAX_STAGES = 6;
const MAX_APPROVERS = 10;
const MAX_STAFF_PER_APPROVER = 20;
const MAX_STAGE_STAFF = 40;
const MAX_NEED = 5;
const MAX_SLA_HOURS = 720;
const MAX_LABEL = 80;
const MAX_LIST = 50;
const MAX_CUSTOM = 10;
const USER_ID = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;
const CODE = /^[a-z][a-z0-9_-]{1,59}$/;
const FIELD = /^[a-z][a-z0-9_]{1,31}$/;

export type ApproverType = 'permission' | 'staff';

/** One approver as the form holds it; `staff` is the ids as typed, by commas or spaces. */
export interface ApproverDraft {
  type: ApproverType;
  permission: string;
  inRecordCity: boolean;
  staff: string;
}

export interface StageDraft {
  label: string;
  approvers: ApproverDraft[];
  /** How many different people approve (any n of the approvers), as typed. */
  need: string;
  notRequester: boolean;
  notPreviousApprover: boolean;
  slaHours: string;
  escalate: boolean;
  escalateTo: ApproverDraft;
}

export interface RuleDraft {
  label: string;
  /** Rupees as typed; empty: no bound. */
  amountFrom: string;
  amountBelow: string;
  /** Lists as typed, by commas. */
  cities: string;
  serviceCodes: string;
  trades: string;
  /** One `field = value` a line. */
  custom: string;
  /** The band goes through on the coded approver alone (no stage). */
  autoApprove: boolean;
  stages: StageDraft[];
}

export interface PolicyDraft {
  rules: RuleDraft[];
}

export const emptyApprover = (): ApproverDraft => ({
  type: 'permission',
  permission: '',
  inRecordCity: true,
  staff: '',
});

export const emptyStage = (): StageDraft => ({
  label: '',
  approvers: [emptyApprover()],
  need: '1',
  notRequester: true,
  notPreviousApprover: true,
  slaHours: '24',
  escalate: false,
  escalateTo: emptyApprover(),
});

export const emptyRule = (): RuleDraft => ({
  label: '',
  amountFrom: '',
  amountBelow: '',
  cities: '',
  serviceCodes: '',
  trades: '',
  custom: '',
  autoApprove: false,
  stages: [emptyStage()],
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').join(', ') : '';
const paiseText = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? rupeesInput(String(v)) : '';

function approverDraft(v: unknown): ApproverDraft {
  if (isRecord(v) && Array.isArray(v.staff)) {
    return { ...emptyApprover(), type: 'staff', staff: list(v.staff) };
  }
  if (isRecord(v)) {
    return {
      ...emptyApprover(),
      permission: str(v.permission),
      inRecordCity: v.inRecordCity !== false,
    };
  }
  return emptyApprover();
}

function stageDraft(v: unknown): StageDraft {
  if (!isRecord(v)) return emptyStage();
  const group = isRecord(v.approvers) && Array.isArray(v.approvers.of) ? v.approvers : null;
  const constraints = Array.isArray(v.constraints)
    ? v.constraints
    : ['not_requester', 'not_previous_approver'];
  return {
    label: str(v.label),
    approvers: group ? (group.of as unknown[]).map(approverDraft) : [approverDraft(v.approvers)],
    need: group && typeof group.anyOf === 'number' ? String(group.anyOf) : '1',
    notRequester: constraints.includes('not_requester'),
    notPreviousApprover: constraints.includes('not_previous_approver'),
    slaHours: typeof v.slaHours === 'number' ? String(v.slaHours) : '24',
    escalate: v.onBreach === 'escalate_to',
    escalateTo: v.escalateTo === undefined ? emptyApprover() : approverDraft(v.escalateTo),
  };
}

function customText(v: unknown): string {
  if (!Array.isArray(v)) return '';
  return v
    .filter(isRecord)
    .map((c) => {
      const value = typeof c.equals === 'string' ? JSON.stringify(c.equals) : String(c.equals);
      return `${str(c.field)} = ${value}`;
    })
    .join('\n');
}

function ruleDraft(v: unknown): RuleDraft {
  if (!isRecord(v)) return emptyRule();
  const when = isRecord(v.when) ? v.when : {};
  const stages = Array.isArray(v.stages) ? v.stages.map(stageDraft) : [];
  return {
    label: str(v.label),
    amountFrom: paiseText(when.amountAtLeastPaise),
    amountBelow: paiseText(when.amountBelowPaise),
    cities: list(when.cities),
    serviceCodes: list(when.serviceCodes),
    trades: list(when.trades),
    custom: customText(when.custom),
    autoApprove: stages.length === 0,
    stages: stages.length === 0 ? [emptyStage()] : stages,
  };
}

/** The form's draft from a body (the revision in force), or one rule to start from. */
export function draftFromBody(body: unknown): PolicyDraft {
  const rules = isRecord(body) && Array.isArray(body.rules) ? body.rules.map(ruleDraft) : [];
  return { rules: rules.length > 0 ? rules : [emptyRule()] };
}

const items = (text: string) =>
  text
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
const ids = (text: string) => text.split(/[\s,]+/).filter(Boolean);
const whole = (text: string) => (/^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : null);
const amount = (text: string) => {
  if (text.trim() === '') return undefined;
  const paise = paiseFromRupees(text);
  return paise === null ? null : Number(paise);
};

/** A custom condition's value: true, false, a number, a "quoted" text, or the text as typed. */
function customValue(raw: string): string | number | boolean {
  if (raw === 'true' || raw === 'false') return raw === 'true';
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  const quoted = /^"(.*)"$/.exec(raw);
  return quoted ? quoted[1]! : raw;
}

const customLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.indexOf('=');
      return at < 0
        ? { field: line, raw: '' }
        : { field: line.slice(0, at).trim(), raw: line.slice(at + 1).trim() };
    });

function approverBody(a: ApproverDraft) {
  return a.type === 'staff'
    ? { staff: ids(a.staff) }
    : { permission: a.permission.trim(), inRecordCity: a.inRecordCity };
}

function stageBody(s: StageDraft) {
  const need = whole(s.need) ?? 1;
  const approvers =
    s.approvers.length === 1 && need === 1
      ? approverBody(s.approvers[0]!)
      : { anyOf: need, of: s.approvers.map(approverBody) };
  return {
    ...(s.label.trim() ? { label: s.label.trim() } : {}),
    approvers,
    constraints: [
      ...(s.notRequester ? ['not_requester'] : []),
      ...(s.notPreviousApprover ? ['not_previous_approver'] : []),
    ],
    slaHours: whole(s.slaHours) ?? 0,
    onBreach: s.escalate ? 'escalate_to' : 'notify',
    ...(s.escalate ? { escalateTo: approverBody(s.escalateTo) } : {}),
  };
}

/** The body core-api takes: amounts as whole paise, empty conditions left out. */
export function bodyFromDraft(draft: PolicyDraft) {
  return {
    rules: draft.rules.map((r) => {
      const from = amount(r.amountFrom);
      const below = amount(r.amountBelow);
      const when = {
        ...(typeof from === 'number' ? { amountAtLeastPaise: from } : {}),
        ...(typeof below === 'number' ? { amountBelowPaise: below } : {}),
        ...(items(r.cities).length ? { cities: items(r.cities) } : {}),
        ...(items(r.serviceCodes).length ? { serviceCodes: items(r.serviceCodes) } : {}),
        ...(items(r.trades).length ? { trades: items(r.trades) } : {}),
        ...(customLines(r.custom).length
          ? {
              custom: customLines(r.custom).map((c) => ({
                field: c.field,
                equals: customValue(c.raw),
              })),
            }
          : {}),
      };
      return {
        ...(r.label.trim() ? { label: r.label.trim() } : {}),
        when,
        stages: r.autoApprove ? [] : r.stages.map(stageBody),
      };
    }),
  };
}

/** The facts a process gives (core-api's APPROVAL_FACTS), as the editor names the conditions. */
export const FACT_WORDS: Record<string, string> = {
  amount: 'Amount',
  service: 'Service',
  city: 'City',
  trade: 'Trade',
  custom: 'Custom field',
};

function approverProblems(a: ApproverDraft, at: string, permissions: readonly string[]): string[] {
  if (a.type === 'staff') {
    const named = ids(a.staff);
    if (named.length === 0) return [`${at}: name at least one staff member by user id (usr_…).`];
    if (named.length > MAX_STAFF_PER_APPROVER) {
      return [`${at}: at most ${MAX_STAFF_PER_APPROVER} staff in one approver.`];
    }
    const bad = named.filter((id) => !USER_ID.test(id));
    return bad.length ? [`${at}: not a staff user id: ${bad.join(', ')}.`] : [];
  }
  const permission = a.permission.trim();
  if (permission === '') return [`${at}: choose the permission whose holders decide.`];
  if (permissions.length > 0 && !permissions.includes(permission)) {
    return [`${at}: ${permission} is not a permission in this release.`];
  }
  return [];
}

function stageProblems(s: StageDraft, at: string, permissions: readonly string[]): string[] {
  const problems: string[] = [];
  if (s.label.trim().length > MAX_LABEL) problems.push(`${at}: a name of at most 80 characters.`);
  if (s.approvers.length === 0 || s.approvers.length > MAX_APPROVERS) {
    problems.push(`${at}: 1 to ${MAX_APPROVERS} approvers.`);
  }
  s.approvers.forEach((a, i) =>
    problems.push(...approverProblems(a, `${at}, approver ${i + 1}`, permissions)),
  );
  const need = whole(s.need);
  if (need === null || need < 1 || need > MAX_NEED) {
    problems.push(`${at}: 1 to ${MAX_NEED} people approve.`);
  }
  const sla = whole(s.slaHours);
  if (sla === null || sla < 1 || sla > MAX_SLA_HOURS) {
    problems.push(`${at}: an SLA of 1 to ${MAX_SLA_HOURS} hours.`);
  }
  if (s.escalate) {
    problems.push(...approverProblems(s.escalateTo, `${at}, escalation`, permissions));
  }
  const named = new Set(
    [...s.approvers, ...(s.escalate ? [s.escalateTo] : [])].flatMap((a) =>
      a.type === 'staff' ? ids(a.staff) : [],
    ),
  );
  if (named.size > MAX_STAGE_STAFF) {
    problems.push(`${at}: at most ${MAX_STAGE_STAFF} staff named, its escalation included.`);
  }
  return problems;
}

function conditionProblems(r: RuleDraft, at: string, facts: readonly string[]): string[] {
  const problems: string[] = [];
  const offered = (fact: string, given: boolean) => {
    if (given && !facts.includes(fact)) {
      problems.push(`${at}: this process gives no ${FACT_WORDS[fact]!.toLowerCase()} to read.`);
    }
  };
  const from = amount(r.amountFrom);
  const below = amount(r.amountBelow);
  if (from === null || below === null) {
    problems.push(`${at}: amounts in rupees, more than ₹0, with at most two decimals.`);
  } else if (typeof from === 'number' && typeof below === 'number' && from >= below) {
    problems.push(`${at}: “From” must be less than “Below”.`);
  }
  offered('amount', r.amountFrom.trim() !== '' || r.amountBelow.trim() !== '');
  const cities = items(r.cities);
  offered('city', cities.length > 0);
  if (cities.length > MAX_LIST || cities.some((c) => c.length < 2 || c.length > 60)) {
    problems.push(`${at}: up to ${MAX_LIST} cities of 2 to 60 characters.`);
  }
  for (const [fact, text, name] of [
    ['service', r.serviceCodes, 'service codes'],
    ['trade', r.trades, 'trades'],
  ] as const) {
    const codes = items(text);
    offered(fact, codes.length > 0);
    if (codes.length > MAX_LIST || codes.some((c) => !CODE.test(c))) {
      problems.push(`${at}: up to ${MAX_LIST} ${name}, lowercase codes.`);
    }
  }
  const custom = customLines(r.custom);
  offered('custom', custom.length > 0);
  if (custom.length > MAX_CUSTOM || custom.some((c) => !FIELD.test(c.field) || c.raw === '')) {
    problems.push(`${at}: up to ${MAX_CUSTOM} lines of field = value, a field in snake_case.`);
  }
  return problems;
}

/** Everything core-api would refuse, in words; `facts` are those the process gives. */
export function draftProblems(
  draft: PolicyDraft,
  facts: readonly string[],
  permissions: readonly string[] = [],
): string[] {
  const problems: string[] = [];
  if (draft.rules.length > MAX_RULES) problems.push(`At most ${MAX_RULES} rules.`);
  draft.rules.forEach((r, i) => {
    const at = `Rule ${i + 1}`;
    if (r.label.trim().length > MAX_LABEL) problems.push(`${at}: a name of at most 80 characters.`);
    problems.push(...conditionProblems(r, at, facts));
    if (r.autoApprove) return;
    if (r.stages.length === 0) {
      problems.push(`${at}: add a stage, or approve the band automatically.`);
    }
    if (r.stages.length > MAX_STAGES) problems.push(`${at}: at most ${MAX_STAGES} stages.`);
    r.stages.forEach((s, j) =>
      problems.push(...stageProblems(s, `${at}, stage ${j + 1}`, permissions)),
    );
  });
  return problems;
}

/** A rule's conditions in a line, as the history page and the replay name it. */
export function conditionText(r: RuleDraft): string {
  const parts = [
    r.amountFrom && `from ₹${r.amountFrom}`,
    r.amountBelow && `below ₹${r.amountBelow}`,
    r.cities && `in ${r.cities}`,
    r.serviceCodes && `services ${r.serviceCodes}`,
    r.trades && `trades ${r.trades}`,
    r.custom && `custom ${r.custom.split('\n').join('; ')}`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'every request';
}

const swap = <T>(xs: readonly T[], at: number, by: -1 | 1): T[] => {
  const to = at + by;
  if (to < 0 || to >= xs.length) return [...xs];
  const out = [...xs];
  [out[at], out[to]] = [out[to]!, out[at]!];
  return out;
};
const replace = <T>(xs: readonly T[], at: number, next: T): T[] =>
  xs.map((x, i) => (i === at ? next : x));

export const addRule = (d: PolicyDraft, after: number): PolicyDraft => ({
  rules: [...d.rules.slice(0, after + 1), emptyRule(), ...d.rules.slice(after + 1)],
});
export const removeRule = (d: PolicyDraft, at: number): PolicyDraft => ({
  rules: d.rules.filter((_, i) => i !== at),
});
export const moveRule = (d: PolicyDraft, at: number, by: -1 | 1): PolicyDraft => ({
  rules: swap(d.rules, at, by),
});
export const updateRule = (d: PolicyDraft, at: number, change: Partial<RuleDraft>) => ({
  rules: replace(d.rules, at, { ...d.rules[at]!, ...change }),
});

const withStages = (d: PolicyDraft, rule: number, stages: StageDraft[]) =>
  updateRule(d, rule, { stages });

export const addStage = (d: PolicyDraft, rule: number): PolicyDraft =>
  withStages(d, rule, [...d.rules[rule]!.stages, emptyStage()]);
export const removeStage = (d: PolicyDraft, rule: number, at: number): PolicyDraft =>
  withStages(
    d,
    rule,
    d.rules[rule]!.stages.filter((_, i) => i !== at),
  );
export const moveStage = (d: PolicyDraft, rule: number, at: number, by: -1 | 1) =>
  withStages(d, rule, swap(d.rules[rule]!.stages, at, by));
export const updateStage = (
  d: PolicyDraft,
  rule: number,
  at: number,
  change: Partial<StageDraft>,
): PolicyDraft =>
  withStages(
    d,
    rule,
    replace(d.rules[rule]!.stages, at, { ...d.rules[rule]!.stages[at]!, ...change }),
  );

export const addApprover = (d: PolicyDraft, rule: number, stage: number): PolicyDraft => {
  const s = d.rules[rule]!.stages[stage]!;
  return updateStage(d, rule, stage, { approvers: [...s.approvers, emptyApprover()] });
};
export const removeApprover = (d: PolicyDraft, rule: number, stage: number, at: number) => {
  const s = d.rules[rule]!.stages[stage]!;
  return updateStage(d, rule, stage, { approvers: s.approvers.filter((_, i) => i !== at) });
};
export const updateApprover = (
  d: PolicyDraft,
  rule: number,
  stage: number,
  at: number,
  change: Partial<ApproverDraft>,
): PolicyDraft => {
  const s = d.rules[rule]!.stages[stage]!;
  return updateStage(d, rule, stage, {
    approvers: replace(s.approvers, at, { ...s.approvers[at]!, ...change }),
  });
};

/**
 * The permissions an approver may name, read from the kind's JSON Schema (the `permission` enum
 * core-api publishes with it); empty when the schema does not say, and the field is typed.
 */
export function permissionsFromSchema(schema: unknown): string[] {
  const found = new Set<string>();
  const walk = (node: unknown, depth: number) => {
    if (depth > 30 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((n) => walk(n, depth + 1));
      return;
    }
    const record = node as Record<string, unknown>;
    const props = record.properties;
    if (isRecord(props) && isRecord(props.permission) && Array.isArray(props.permission.enum)) {
      for (const p of props.permission.enum) if (typeof p === 'string') found.add(p);
    }
    Object.values(record).forEach((v) => walk(v, depth + 1));
  };
  walk(schema, 0);
  return [...found].sort();
}
