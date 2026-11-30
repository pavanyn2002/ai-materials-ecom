// The lead inbox (docs/design/crm.md §3, §5, §11): the pipeline's stages and moves, the
// first-response deadline as the queues show it, the inbox's views, and a lead's facts and
// timeline in words. Pure: unit-tested. core-api stays the authority on every move.
import type { SlaState, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { withQuery } from './messages';
import { moment } from './orders';
import { personLabel } from './people';
import { serviceName } from './projects';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type StaffLead = Ok<'/admin/crm/leads/{id}'>['lead'];
export type LeadActivity = Ok<'/admin/crm/leads/{id}'>['activities'][number];
export type LeadStatus = StaffLead['status'];
export type LeadSource = StaffLead['source'];
export type Qualification = NonNullable<StaffLead['qualification']>;
export type BudgetBand = NonNullable<Qualification['budgetBand']>;
export type StartTimeline = NonNullable<Qualification['timeline']>;
export type PropertyType = NonNullable<Qualification['propertyType']>;
export type Agent = Ok<'/admin/crm/agents'>['agents'][number];
export type Snippet = Ok<'/admin/crm/snippets'>['snippets'][number];
export type SnippetKind = Snippet['kind'];
export type LeadQuery = NonNullable<CoreApiPaths['/admin/crm/leads']['get']['parameters']['query']>;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const id = (prefix: string) => new RegExp(`^${prefix}_${ULID}$`);
export const LEAD_ID = id('led');
export const USER_ID = id('usr');
export const SNIPPET_ID = id('snp');
export const RESOURCE_ID = id('rsc');
export const ADDRESS_ID = id('adr');

/** The leads in one page of a view (crm service.ts `PAGE`); `nextCursor` reads the next. */
export const INBOX_PAGE = 50;

export const STAGES: Record<LeadStatus, { label: string; tone: Tone }> = {
  // Amber means "waiting for you" (ui-direction.md §4): a new lead waits for its first answer.
  new: { label: 'New', tone: 'warning' },
  contacted: { label: 'Contacted', tone: 'info' },
  qualified: { label: 'Qualified', tone: 'info' },
  consult_booked: { label: 'Consultation booked', tone: 'info' },
  inspection_booked: { label: 'Site visit booked', tone: 'info' },
  quoted: { label: 'Quoted', tone: 'info' },
  won: { label: 'Won', tone: 'success' },
  lost: { label: 'Lost', tone: 'neutral' },
  junk: { label: 'Junk', tone: 'neutral' },
};
export const ALL_STAGES = Object.keys(STAGES) as LeadStatus[];
/** L1: a number has at most one lead in these stages. */
export const OPEN_STAGES: readonly LeadStatus[] = [
  'new',
  'contacted',
  'qualified',
  'consult_booked',
  'inspection_booked',
  'quoted',
];
/** L7: these stages need a qualification on record, and only they can be booked. */
const QUALIFIED_STAGES: readonly LeadStatus[] = [
  'qualified',
  'consult_booked',
  'inspection_booked',
  'quoted',
];
export const CLOSING = ['lost', 'junk'] as const satisfies readonly LeadStatus[];

export const isStage = (value: unknown): value is LeadStatus =>
  typeof value === 'string' && Object.hasOwn(STAGES, value);
export const isOpenStage = (status: LeadStatus) => OPEN_STAGES.includes(status);
export const isClosing = (status: LeadStatus) => (CLOSING as readonly string[]).includes(status);

/** §3 as core-api's `LEAD` machine has it (crm/rules.ts): forward, close from open, reopen. */
const MOVES: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ['contacted', 'qualified', ...CLOSING],
  contacted: ['qualified', 'consult_booked', 'inspection_booked', ...CLOSING],
  qualified: ['consult_booked', 'inspection_booked', 'quoted', ...CLOSING],
  consult_booked: ['inspection_booked', 'quoted', ...CLOSING],
  inspection_booked: ['quoted', ...CLOSING],
  quoted: ['won', ...CLOSING],
  won: [],
  lost: ['new'],
  junk: ['new'],
};

export const isMove = (from: LeadStatus, to: LeadStatus) => MOVES[from].includes(to);
/** The stages a lead moves on to; closing and reopening are steps of their own. */
export const nextStages = (status: LeadStatus) =>
  isOpenStage(status) ? MOVES[status].filter((to) => !isClosing(to)) : [];
export const canReopen = (status: LeadStatus) => isClosing(status);
/** A booking needs a qualified lead with its qualification on record (L7). */
export const canBook = (lead: Pick<StaffLead, 'status' | 'qualification'>) =>
  lead.qualification !== null && QUALIFIED_STAGES.includes(lead.status);

export const SOURCES: Record<LeadSource, string> = {
  web_form: 'Web form',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  call: 'Call',
  ad_form: 'Ad lead form',
  referral: 'Referral',
  walk_in: 'Walk-in',
};

export const BUDGETS: Record<BudgetBand, string> = {
  under_1l: 'Under ₹1 lakh',
  '1l_3l': '₹1–3 lakh',
  '3l_7l': '₹3–7 lakh',
  '7l_15l': '₹7–15 lakh',
  over_15l: 'Over ₹15 lakh',
};
export const TIMELINES: Record<StartTimeline, string> = {
  now: 'Now',
  within_1m: 'Within a month',
  within_3m: 'Within 3 months',
  later: 'Later',
};
export const PROPERTY_TYPES: Record<PropertyType, string> = {
  apartment: 'Apartment',
  independent_house: 'Independent house',
  villa: 'Villa',
  commercial: 'Commercial',
};
export const SNIPPET_KINDS: Record<SnippetKind, string> = {
  script: 'Call script',
  quick_reply: 'Quick reply',
};

/** Choices for a select, in the order the record lists them. */
export const optionsOf = <K extends string>(labels: Record<K, string>) =>
  (Object.keys(labels) as K[]).map((value) => ({ value, label: labels[value] }));

/** The lead's name, else the number as core-api shows it to this person (masked or full, L2). */
export const leadTitle = (lead: Pick<StaffLead, 'name' | 'phone'>) => lead.name ?? lead.phone;

export const serviceLabel = (code: string | null) => (code ? serviceName(code) : null);

// ── First response (L3, L4) ──

/** At risk in the last five minutes before the deadline. */
export const AT_RISK_MS = 5 * 60_000;
const MINUTE = 60_000;

/** "4 min", "13h", "3d". */
function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export type FirstResponse =
  | { kind: 'answered'; at: string; late: boolean }
  | { kind: 'due'; state: SlaState; label: string }
  | { kind: 'closed' };

type Timed = Pick<
  StaffLead,
  'status' | 'firstResponseDueAt' | 'firstRespondedAt' | 'slaBreachedAt'
>;

/**
 * Where the first-response deadline stands: answered (late when it breached first), or a
 * countdown on track, at risk within five minutes, or breached. A closed lead with no answer
 * has nothing due.
 */
export function firstResponse(lead: Timed, now: Date): FirstResponse {
  const due = Date.parse(lead.firstResponseDueAt);
  if (lead.firstRespondedAt) {
    const late = lead.slaBreachedAt !== null || Date.parse(lead.firstRespondedAt) > due;
    return { kind: 'answered', at: lead.firstRespondedAt, late };
  }
  if (!isOpenStage(lead.status)) return { kind: 'closed' };
  const left = due - now.getTime();
  if (lead.slaBreachedAt !== null || left <= 0) {
    return { kind: 'due', state: 'breached', label: `${span(-left)} over` };
  }
  return {
    kind: 'due',
    state: left <= AT_RISK_MS ? 'at_risk' : 'on_track',
    label: `Respond in ${span(left)}`,
  };
}

/** The follow-up has come (§11): the inbox's "Follow-up due". */
export const followUpDue = (lead: Pick<StaffLead, 'nextFollowUpAt'>, now: Date) =>
  lead.nextFollowUpAt !== null && Date.parse(lead.nextFollowUpAt) <= now.getTime();

// ── The inbox's views (§5) ──

export const INBOX_VIEWS = [
  { key: 'open', label: 'All open' },
  { key: 'mine', label: 'Mine' },
  { key: 'overdue', label: 'Overdue first response' },
  { key: 'follow_up', label: 'Follow-up due' },
] as const;
export type InboxView = (typeof INBOX_VIEWS)[number]['key'];

export interface InboxFilter {
  view: InboxView;
  status: LeadStatus | undefined;
  /** Where the page starts: core-api's `nextCursor` of the page before. */
  cursor?: string | undefined;
}

const CURSOR = /^[1-9]\d{0,5}$/;

/** The view and stage from the URL; anything else falls back to all open leads. */
export function parseInbox(query: {
  view?: string | undefined;
  status?: string | undefined;
  cursor?: string | undefined;
}): InboxFilter {
  const view = INBOX_VIEWS.find((v) => v.key === query.view)?.key ?? 'open';
  return {
    view,
    status: isStage(query.status) ? query.status : undefined,
    ...(query.cursor && CURSOR.test(query.cursor) ? { cursor: query.cursor } : {}),
  };
}

/** The filter as core-api's inbox takes it; `me` is the signed-in staff member. */
export function inboxQuery(filter: InboxFilter, me: string): LeadQuery {
  const view: LeadQuery =
    filter.view === 'mine'
      ? { assignedTo: me }
      : filter.view === 'overdue'
        ? { overdue: 'true' }
        : filter.view === 'follow_up'
          ? { followUpDue: 'true' }
          : {};
  return {
    ...view,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.cursor ? { cursor: filter.cursor } : {}),
  };
}

export const inboxHref = (filter: Partial<InboxFilter>) =>
  withQuery('/crm', {
    view: filter.view === 'open' ? undefined : filter.view,
    status: filter.status,
    cursor: filter.cursor,
  });

/** What an empty view says, with where to look next. */
export function emptyInbox(filter: InboxFilter): { title: string; body: string } {
  if (filter.status) {
    return {
      title: `No leads at ${STAGES[filter.status].label} in this view`,
      body: 'Choose another stage, or show every stage.',
    };
  }
  switch (filter.view) {
    case 'mine':
      return {
        title: 'No open leads assigned to you',
        body: 'New leads go to active presales agents by city. See All open for the rest.',
      };
    case 'overdue':
      return {
        title: 'No first response is overdue',
        body: 'Every open lead was answered in time or still has time left.',
      };
    case 'follow_up':
      return {
        title: 'No follow-ups due',
        body: 'Follow-ups set on a lead show here once their time comes.',
      };
    default:
      return {
        title: 'No open leads',
        body: 'Leads arrive from the web form, WhatsApp, SMS and ad forms; calls, referrals and walk-ins are logged here.',
      };
  }
}

/** A count from one page of the inbox: "50+" when another page follows. */
export const countLabel = (n: number, more = n >= INBOX_PAGE) => (more ? `${n}+` : String(n));

// ── The pipeline (§3) ──

export interface PipelineRow {
  status: LeadStatus;
  label: string;
  count: number;
  /** Whole percent of the open leads. */
  share: number;
}

/** Open leads per stage, in pipeline order, from core-api's counts (absent stages hold none). */
export function pipelineRows(stages: Record<string, number>): {
  rows: PipelineRow[];
  total: number;
} {
  const counts = OPEN_STAGES.map((status) => ({ status, count: stages[status] ?? 0 }));
  const total = counts.reduce((sum, row) => sum + row.count, 0);
  return {
    total,
    rows: counts.map(({ status, count }) => ({
      status,
      label: STAGES[status].label,
      count,
      share: total === 0 ? 0 : Math.round((count / total) * 100),
    })),
  };
}

// ── A lead's facts and timeline ──

export const agentNames = (agents: readonly Pick<Agent, 'userId' | 'name'>[]) =>
  new Map(agents.map((agent) => [agent.userId, agent.name]));

/**
 * Who acted: the customer, the system, or a staff member by name when known, else a short label
 * ("Staff · ending 1111") rather than their raw id.
 */
export const actorLabel = (actor: string, names: ReadonlyMap<string, string>) =>
  actor === 'customer' ? 'Customer' : actor === 'system' ? 'System' : personLabel(actor, names);

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const tag = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** "monsoon-kitchens (google / cpc)": a touch's campaign and where it came from. */
function touchLabel(value: unknown): string | null {
  const touch = record(value);
  const source = tag(touch?.source);
  if (!touch || !source) return null;
  const medium = tag(touch.medium);
  const from = medium ? `${source} / ${medium}` : source;
  const campaign = tag(touch.campaign);
  return campaign ? `${campaign} (${from})` : from;
}

/** The campaign the lead came with (content.md §4): its last touch, and the first when it differs. */
export function campaignOf(attribution: StaffLead['attribution']): {
  last: string | null;
  first: string | null;
} {
  const last = touchLabel(attribution?.last);
  const first = touchLabel(attribution?.first);
  return { last, first: first === last ? null : first };
}

/** The first contact on record: the earliest activity. */
export const firstContactAt = (activities: readonly LeadActivity[]) =>
  activities.map((a) => a.at).sort()[0] ?? null;

export const newestFirst = (activities: readonly LeadActivity[]) =>
  [...activities].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));

const KIND_LABEL: Record<string, string> = {
  form: 'Form',
  inbound_message: 'Message received',
  reply: 'Reply in the Comms inbox',
  call: 'Call',
  note: 'Note',
  status: 'Stage changed',
  assignment: 'Assigned',
  follow_up: 'Follow-up',
  qualification: 'Qualification saved',
  booking: 'Booked',
  sla_breach: 'First response missed',
  project: 'Project',
};

/**
 * What an activity is, with its channel where that says more: "WhatsApp message received". A
 * referral or walk-in arrives as a note with its channel; an agent's own note has none.
 */
export function activityLabel(activity: Pick<LeadActivity, 'kind' | 'channel'>): string {
  const channel = isSource(activity.channel) ? SOURCES[activity.channel] : null;
  if ((activity.kind === 'form' || activity.kind === 'note') && channel) return channel;
  if (activity.kind === 'inbound_message' && channel) return `${channel} message received`;
  return KIND_LABEL[activity.kind] ?? activity.kind;
}

const isSource = (value: unknown): value is LeadSource =>
  typeof value === 'string' && Object.hasOwn(SOURCES, value);
const stageLabel = (value: string) => (isStage(value) ? STAGES[value].label : value);
const labelOf = (labels: Record<string, string>, value: string) => labels[value] ?? value;
const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const when = (value: string) => (ISO.test(value) ? moment(value) : value);

/**
 * An activity's summary in words: core-api writes stages, qualification and times as codes
 * ("new → contacted", "consult at 2026-10-20T04:30:00.000Z"); anything else reads as written.
 */
export function activitySummary(
  activity: Pick<LeadActivity, 'kind' | 'summary'>,
  names: ReadonlyMap<string, string>,
): string | null {
  const summary = activity.summary;
  if (!summary) return null;
  switch (activity.kind) {
    case 'status': {
      const move = /^(\w+) → (\w+)(?:: ([\s\S]*))?$/.exec(summary);
      if (!move) return summary;
      const reason = move[3] ? `: ${move[3]}` : '';
      return `${stageLabel(move[1]!)} → ${stageLabel(move[2]!)}${reason}`;
    }
    case 'assignment':
      return summary === 'unassigned' ? 'Unassigned' : `To ${actorLabel(summary, names)}`;
    case 'follow_up': {
      if (summary === 'cleared') return 'Cleared';
      const set = /^(\S+?)(?:: ([\s\S]*))?$/.exec(summary);
      return set ? `For ${when(set[1]!)}${set[2] ? `: ${set[2]}` : ''}` : summary;
    }
    case 'qualification': {
      const [budget, timeline, property] = summary.split(', ');
      if (!budget || !timeline || !property) return summary;
      return [
        labelOf(BUDGETS, budget),
        labelOf(TIMELINES, timeline),
        labelOf(PROPERTY_TYPES, property),
      ].join(' · ');
    }
    case 'booking': {
      const booked = /^(consult|site_visit) at (\S+)$/.exec(summary);
      if (!booked) return summary;
      return `${booked[1] === 'consult' ? 'Consultation' : 'Site visit'} at ${when(booked[2]!)}`;
    }
    case 'sla_breach': {
      const missed = /^No first response by (\S+)$/.exec(summary);
      return missed ? `No first response by ${when(missed[1]!)}` : summary;
    }
    default:
      return summary;
  }
}

/** core-api's refusals that need lead words here rather than the shared ones. */
export function crmError(code: string): string {
  if (code === 'INVALID_TRANSITION') return 'lead_state';
  if (code === 'FEATURE_DISABLED') return 'booking_unavailable';
  return code;
}
