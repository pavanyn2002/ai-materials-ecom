// The Support desk (docs/design/support.md §3, §4): which deadline applies to a ticket and how it is
// shown, the desk's rows and views, the forms' inputs as core-api takes them, and a macro's actions
// mapped to the desk's own forms and screens. Pure: unit-tested. core-api stays the authority.
import type { SlaState, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type StaffTicket = Ok<'/admin/support/tickets/{id}', 'get'>['ticket'];
export type StaffEntry = Ok<'/admin/support/tickets/{id}', 'get'>['entries'][number];
export type TicketKind = StaffTicket['kind'];
export type TicketStatus = StaffTicket['status'];
export type Team = StaffTicket['team'];
export type Channel = StaffTicket['channel'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const id = (prefix: string) => new RegExp(`^${prefix}_${ULID}$`);
export const TICKET_ID = id('tkt');
export const USER_ID = id('usr');
export const TEMPLATE_ID = id('tpl');

export const KINDS: Record<TicketKind, string> = {
  question: 'Question',
  complaint: 'Complaint',
  dispute: 'Dispute',
  grievance: 'Grievance',
};
export const STATUSES: Record<TicketStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'info' },
  waiting: { label: 'Waiting on customer', tone: 'warning' },
  resolved: { label: 'Resolved', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};
export const TEAMS: Record<Team, string> = { support: 'Support', ops: 'Ops', finance: 'Finance' };
export const CHANNELS: Record<Channel, string> = {
  phone: 'Phone call',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  email: 'Email',
  web: 'Web',
  staff: 'Staff',
  // consumer-protection-2026.md CP8: forwarded by NCH's convergence programme, with its docket.
  nch: 'National Consumer Helpline',
};

/** NCH's docket number, as core-api takes it (CP8). */
const DOCKET = /^[A-Za-z0-9][A-Za-z0-9/-]{0,39}$/;

const HOUR = 3_600_000;
/** Hours up to two days, then days: "5h", "47h", "3d". */
const span = (ms: number) => {
  const hours = Math.max(1, Math.round(ms / HOUR));
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
};

type Dated = Pick<
  StaffTicket,
  | 'status'
  | 'respondBy'
  | 'resolveBy'
  | 'firstResponseAt'
  | 'createdAt'
  | 'respondBreachedAt'
  | 'resolveBreachedAt'
>;

/** The deadline that applies (§3): respond until the first reply, then resolve; none once resolved. */
export function activeDeadline(ticket: Dated): { which: 'respond' | 'resolve'; at: string } | null {
  if (ticket.status === 'resolved' || ticket.status === 'closed') return null;
  return ticket.firstResponseAt
    ? { which: 'resolve', at: ticket.resolveBy }
    : { which: 'respond', at: ticket.respondBy };
}

export const isBreached = (ticket: Dated) =>
  ticket.respondBreachedAt !== null || ticket.resolveBreachedAt !== null;

/**
 * The deadline as a countdown with the queues' SLA state: "Reply in 5h", "Resolve in 3d", "Reply
 * 2h over". At risk in the last quarter of the time the deadline gave.
 */
export function deadlineLabel(ticket: Dated, now: Date): { state: SlaState; label: string } | null {
  const due = activeDeadline(ticket);
  if (!due) return null;
  const at = Date.parse(due.at);
  const left = at - now.getTime();
  const verb = due.which === 'respond' ? 'Reply' : 'Resolve';
  if (left < 0) return { state: 'breached', label: `${verb} ${span(-left)} over` };
  const window = Math.max(at - Date.parse(ticket.createdAt), HOUR);
  return { state: left < window / 4 ? 'at_risk' : 'on_track', label: `${verb} in ${span(left)}` };
}

export interface TicketRow {
  id: string;
  kind: TicketKind;
  status: TicketStatus;
  subject: string;
  team: Team;
  level: number;
  customerId: string | null;
  /** The customer's name where the viewer may read names (FI-15); the id shows without one. */
  customerName?: string | undefined;
  assigneeId: string | null;
  mine: boolean;
  breached: boolean;
  /** Milliseconds since the epoch of the deadline that applies; resolved ones sort last. */
  dueAt: number;
  sla: { state: SlaState; label: string } | null;
  channel: Channel;
  createdAt: string;
}

export function ticketRow(ticket: StaffTicket, now: Date, me: string): TicketRow {
  const due = activeDeadline(ticket);
  return {
    id: ticket.id,
    kind: ticket.kind,
    status: ticket.status,
    subject: ticket.subject,
    team: ticket.team,
    level: ticket.level,
    customerId: ticket.customerId,
    assigneeId: ticket.assigneeId,
    mine: ticket.assigneeId === me,
    breached: isBreached(ticket),
    dueAt: due ? Date.parse(due.at) : Number.MAX_SAFE_INTEGER,
    sla: deadlineLabel(ticket, now),
    channel: ticket.channel,
    createdAt: ticket.createdAt,
  };
}

/** Soonest deadline first (the desk's order); one list from the open and the resolved reads. */
export const byDeadline = (a: TicketRow, b: TicketRow) => a.dueAt - b.dueAt;

const active = (row: TicketRow) => row.status === 'open' || row.status === 'waiting';

export const DESK_VIEWS: { key: string; label: string; matches: (row: TicketRow) => boolean }[] = [
  { key: 'due', label: 'Due soon', matches: active },
  { key: 'breached', label: 'Breached', matches: (row) => active(row) && row.breached },
  {
    key: 'grievances',
    label: 'Grievances',
    matches: (row) => active(row) && row.kind === 'grievance',
  },
  { key: 'disputes', label: 'Disputes', matches: (row) => active(row) && row.kind === 'dispute' },
  { key: 'waiting', label: 'Waiting on customer', matches: (row) => row.status === 'waiting' },
  { key: 'resolved', label: 'Resolved', matches: (row) => row.status === 'resolved' },
  { key: 'mine', label: 'Mine', matches: (row) => active(row) && row.mine },
];

/** What a staff entry is, in the ticket's timeline; internal ones say so. */
export const ENTRY_LABEL: Record<StaffEntry['kind'], string> = {
  created: 'Opened',
  reply: 'Reply to the customer',
  customer_message: 'Customer wrote',
  note: 'Internal note',
  status: 'Status changed',
  assigned: 'Assigned',
  escalated: 'Escalated',
  linked: 'Linked',
  dispute: 'Dispute raised',
  resolved: 'Resolved',
  reopened: 'Reopened',
  csat: 'Customer rating',
  sla_breach: 'Deadline missed',
};

// ── Forms (as core-api takes them; checked before anything is sent) ──

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Trimmed text of `min` to `max` characters, or null. */
export function textOf(value: unknown, min: number, max: number): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

/** A reply, note, escalation note or resolution (2 to 4,000 characters). */
export const bodyOf = (value: unknown) => textOf(value, 2, 4000);
/** A dispute's issue, recorded on the milestone or job (10 to 2,000 characters). */
export const issueOf = (value: unknown) => textOf(value, 10, 2000);

export const isTeam = (value: unknown): value is Team =>
  typeof value === 'string' && Object.hasOwn(TEAMS, value);
const isKind = (value: unknown): value is TicketKind =>
  typeof value === 'string' && Object.hasOwn(KINDS, value);
const isChannel = (value: unknown): value is Channel =>
  typeof value === 'string' && Object.hasOwn(CHANNELS, value);
export const isStatus = (value: unknown): value is TicketStatus =>
  typeof value === 'string' && Object.hasOwn(STATUSES, value);

const REF = /^[A-Za-z0-9_-]{1,64}$/;
const LINK_SHAPES = {
  projectId: id('prj'),
  milestoneId: id('pms'),
  quickJobId: id('qjb'),
  orderId: id('mto'),
  holdId: REF,
  conversationId: REF,
} as const;
export type Links = Partial<Record<keyof typeof LINK_SHAPES, string>>;

/** The links typed into a form: each optional, each checked by its shape (`support_links`). */
export function parseLinks(form: FormData): Parsed<Links> {
  const links: Links = {};
  for (const [name, shape] of Object.entries(LINK_SHAPES) as [keyof Links, RegExp][]) {
    const value = text(form, name);
    if (!value) continue;
    if (!shape.test(value)) return { ok: false, error: 'support_links' };
    links[name] = value;
  }
  // A milestone belongs to its project (S2): name both or neither.
  if (links.milestoneId && !links.projectId) return { ok: false, error: 'support_links' };
  return { ok: true, value: links };
}

export type LogBody =
  CoreApiPaths['/admin/support/tickets']['post']['requestBody']['content']['application/json'];

/** A ticket logged from a call, conversation or email; the code of what is wrong otherwise. */
export function parseLogTicket(form: FormData): Parsed<LogBody> {
  const kind = form.get('kind');
  const channel = form.get('channel');
  const customerId = text(form, 'customerId');
  const subject = textOf(form.get('subject'), 3, 200);
  const message = bodyOf(form.get('message'));
  const externalRef = text(form, 'externalRef');
  if (!isKind(kind) || !isChannel(channel)) return { ok: false, error: 'form' };
  // CP8: a complaint NCH forwards is a grievance with its docket; no other ticket has one.
  if (channel === 'nch' && !DOCKET.test(externalRef)) return { ok: false, error: 'support_docket' };
  if (channel === 'nch' && kind !== 'grievance') return { ok: false, error: 'support_nch_kind' };
  if (channel !== 'nch' && externalRef) return { ok: false, error: 'support_docket_unexpected' };
  if (customerId && !USER_ID.test(customerId)) return { ok: false, error: 'support_customer' };
  if (!subject) return { ok: false, error: 'support_subject' };
  if (!message) return { ok: false, error: 'support_body' };
  const links = parseLinks(form);
  if (!links.ok) return links;
  return {
    ok: true,
    value: {
      kind,
      channel,
      customerId: customerId || null,
      subject,
      message,
      ...(channel === 'nch' ? { externalRef } : {}),
      ...(Object.keys(links.value).length > 0 ? { links: links.value } : {}),
    },
  };
}

/** core-api's refusals that need ticket words here rather than the shared ones. */
export function supportError(code: string): string {
  if (code === 'INVALID_TRANSITION') return 'ticket_state';
  if (code === 'EXTERNAL_REF_REQUIRED') return 'support_docket';
  if (code === 'NCH_IS_GRIEVANCE') return 'support_nch_kind';
  if (code === 'EXTERNAL_REF_NOT_EXPECTED') return 'support_docket_unexpected';
  if (code === 'EXTERNAL_REF_TAKEN') return 'support_docket_taken';
  if (code === 'MILESTONE_RELEASED' || code === 'JOB_RELEASED') return 'dispute_released';
  return code;
}

// ── Macros (templates.md §2) ──

export type MacroStep =
  | { kind: 'escalate'; team: Team; label: string }
  | { kind: 'resolve'; resolution: string; label: string }
  | { kind: 'link'; href: string | null; label: string };

/** The ticket's facts a macro's reply uses; the customer's name is not known here, so blank. */
export const macroVariables = (
  ticket: Pick<StaffTicket, 'id' | 'orderId' | 'quickJobId' | 'projectId'>,
) => ({
  customerName: '',
  orderRef: ticket.orderId ?? ticket.quickJobId ?? ticket.projectId ?? ticket.id,
});

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** One action of a rendered macro as a desk step; null for one it does not know. */
function stepOf(
  value: unknown,
  ticket: Pick<StaffTicket, 'holdId' | 'quickJobId'>,
): MacroStep | null {
  const action = record(value);
  switch (action?.kind) {
    case 'escalate': {
      // Templates name a second support line; the desk has one Support team (the level rises).
      const team = isTeam(action.team) ? action.team : 'support';
      return { kind: 'escalate', team, label: `Escalate to ${TEAMS[team]}` };
    }
    case 'close': {
      const resolution = bodyOf(action.resolution);
      return resolution ? { kind: 'resolve', resolution, label: 'Resolve with this' } : null;
    }
    case 'refund':
      return {
        kind: 'link',
        href: ticket.holdId ? `/finance/holds/${encodeURIComponent(ticket.holdId)}` : null,
        label: 'Refund on the hold',
      };
    case 'reschedule':
      return {
        kind: 'link',
        href: ticket.quickJobId ? '/queues/quick-jobs' : null,
        label: 'Reschedule on the dispatch board',
      };
    default:
      return null;
  }
}

/**
 * A rendered macro as the desk offers it: the reply for the box, and each action mapped to a
 * prefilled form (escalate, resolve) or to the screen that does it with its own checks (refund on
 * the hold, reschedule on the dispatch board). Null when the document is not a macro.
 */
export function macroSteps(
  document: unknown,
  ticket: Pick<StaffTicket, 'holdId' | 'quickJobId'>,
): { title: string; reply: string; steps: MacroStep[] } | null {
  const doc = record(document);
  if (!doc || typeof doc.title !== 'string' || typeof doc.reply !== 'string') return null;
  const actions = Array.isArray(doc.actions) ? doc.actions : [];
  const steps = actions
    .map((action) => stepOf(action, ticket))
    .filter((step): step is MacroStep => step !== null);
  return { title: doc.title, reply: doc.reply, steps };
}
