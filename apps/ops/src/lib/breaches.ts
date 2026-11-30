// The personal-data breach register as Ops see it (docs/design/dpdp-loose-ends.md §8): what a
// breach affected and its notices in words, the register's rows with the next deadline and the
// overdue flag, and the forms read into what core-api takes. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istToIso } from './dispatch';
import { moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;
type Body<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  post: { requestBody?: { content: { 'application/json': infer B } } };
}
  ? B
  : never;

export type BreachDetail = Json<'/admin/breaches/{id}'>;
export type Breach = BreachDetail['breach'];
export type BreachRow = Json<'/admin/breaches'>['breaches'][number];
export type BreachClock = Breach['clocks'][number];
export type BreachNotice = BreachDetail['notices'][number];
export type NoticeKind = BreachClock['kind'];
export type DataCategory = Breach['categories'][number];
export type PrincipalKind = Breach['principalKinds'][number];
export type StepKind = BreachDetail['steps'][number]['kind'];
type CreateBody = Body<'/admin/breaches'>;
type StepBody = Body<'/admin/breaches/{id}/steps'>;
type NoticeBody = Body<'/admin/breaches/{id}/notices'>;

export const BREACH_ID = /^pdb_[0-9A-HJKMNP-TV-Z]{26}$/;

export const BREACH_VIEWS = [
  { key: 'open', label: 'Open' },
  { key: 'closed', label: 'Closed' },
] as const;
export type BreachView = (typeof BREACH_VIEWS)[number]['key'];
export const isBreachView = (v: string): v is BreachView => v === 'open' || v === 'closed';

export const CATEGORY_LABEL: Record<DataCategory, string> = {
  contact: 'Phone numbers or emails',
  identity: 'Names and profiles',
  address: 'Addresses',
  financial: 'Payment or bank details',
  kyc: 'KYC, PAN or background checks',
  messages: 'Messages and tickets',
  photos: 'Photos and documents',
  location: 'Site locations or visit times',
  credentials: 'Sign-in codes or sessions',
  other: 'Other',
};

export const PRINCIPAL_LABEL: Record<PrincipalKind, string> = {
  customers: 'Customers',
  vendors: 'Vendors',
  sellers: 'Sellers',
  staff: 'Staff',
  leads: 'Leads',
};

export const STEP_LABEL: Record<StepKind, string> = {
  contain: 'Contained',
  evidence: 'Evidence kept',
  assess: 'Assessed',
  remediate: 'Fixed or prevented',
  notify_other: 'Told someone else (CERT-In, the payment provider)',
  other: 'Other',
};

/** Each notice: what it is, and the rule it answers to. */
export const NOTICE_LABEL: Record<NoticeKind, { label: string; rule: string }> = {
  board_intimation: {
    label: 'Intimation to the Data Protection Board',
    rule: 'DPDP Rules 2025 r.7(2)(a): without delay',
  },
  board_report: {
    label: 'Detailed report to the Board',
    rule: 'r.7(2)(b): within 72 hours, or longer if the Board allows',
  },
  principals: {
    label: 'Notice to each person affected',
    rule: 'Act s.8(6), r.7(1): without delay',
  },
};

export const CLOCK_STATE: Record<BreachClock['state'], { label: string; tone: Tone }> = {
  due: { label: 'Due', tone: 'warning' },
  overdue: { label: 'Overdue', tone: 'danger' },
  sent: { label: 'Sent', tone: 'success' },
  sent_late: { label: 'Sent late', tone: 'warning' },
  not_owed: { label: 'Not owed', tone: 'neutral' },
};

/** How late or how soon, in hours, from `now`. */
export function dueIn(dueAt: string, now: Date): string {
  const hours = Math.round((Date.parse(dueAt) - now.getTime()) / 360_000) / 10;
  return hours >= 0 ? `in ${hours} h` : `${-hours} h late`;
}

/** What the people affected come to, in words: the kinds, and the count once known. */
export function affectedText(b: Pick<Breach, 'principalKinds' | 'affectedCount'>): string {
  const kinds = b.principalKinds.map((k) => PRINCIPAL_LABEL[k]).join(', ');
  return b.affectedCount === null ? `${kinds}; not counted yet` : `${kinds}; ${b.affectedCount}`;
}

export interface BreachListRow {
  id: string;
  title: string;
  found: string;
  affected: string;
  next: string;
  flag: { label: string; tone: Tone } | null;
  notices: string;
}

export function breachRow(b: BreachRow, now: Date): BreachListRow {
  const recorded = b.clocks.filter((c) => c.state !== 'due' && c.state !== 'overdue').length;
  return {
    id: b.id,
    title: b.title,
    found: moment(b.awareAt),
    affected: affectedText(b),
    next:
      b.status === 'closed'
        ? `Closed ${b.closedAt ? moment(b.closedAt) : ''}`.trim()
        : b.nextDueAt
          ? `${moment(b.nextDueAt)} (${dueIn(b.nextDueAt, now)})`
          : 'Every notice recorded',
    flag: b.overdue ? { label: 'Overdue', tone: 'danger' } : null,
    notices: `${recorded} of ${b.clocks.length}`,
  };
}

/** What a trail step's action reads as. */
const ACTIONS: Record<string, string> = {
  'breaches.recorded': 'Breach recorded',
  'breaches.facts.updated': 'Facts updated',
  'breaches.step.recorded': 'Step recorded',
  'breaches.notice.recorded': 'Notice recorded',
  'breaches.report.extended': 'Report deadline extended by the Board',
  'breaches.clock.overdue': 'Notice overdue',
  'breaches.closed': 'Closed',
};
export const trailLabel = (action: string) => ACTIONS[action] ?? action;

/** The notices still to record, in the order they fall due. */
export const noticesToRecord = (breach: Breach): NoticeKind[] =>
  breach.clocks.filter((c) => c.state === 'due' || c.state === 'overdue').map((c) => c.kind);

/** Why it cannot close yet, in words; null when it can. */
export function closeBlocker(breach: Breach): string | null {
  if (breach.status === 'closed') return 'It is closed.';
  if (!breach.containedAt) return 'Record when it was contained first.';
  if (noticesToRecord(breach).length > 0) return 'Record every notice, sent or not owed, first.';
  return null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const within = (v: string, min: number, max: number) => v.length >= min && v.length <= max;
const oneLine = (v: string) => !/[\r\n]/.test(v);

/** An optional IST time: absent, or an instant; `false` when given but unreadable. */
function optionalTime(form: FormData, name: string): string | undefined | false {
  const raw = field(form, name);
  if (!raw) return undefined;
  return istToIso(raw) ?? false;
}

function optionalCount(form: FormData, name: string): number | undefined | false {
  const raw = field(form, name);
  if (!raw) return undefined;
  if (!/^\d{1,10}$/.test(raw)) return false;
  const n = Number(raw);
  return n <= 1_000_000_000 ? n : false;
}

/** The new-breach form read into core-api's body; the first problem as a message code. */
export function parseNewBreach(form: FormData): Parsed<CreateBody> {
  const title = field(form, 'title');
  if (!within(title, 2, 200) || !oneLine(title)) return { ok: false, error: 'breach_title' };
  const summary = field(form, 'summary');
  if (!within(summary, 10, 4000)) return { ok: false, error: 'breach_summary' };
  const awareAt = istToIso(field(form, 'awareAt'));
  if (!awareAt) return { ok: false, error: 'breach_aware' };
  const startedAt = optionalTime(form, 'startedAt');
  const containedAt = optionalTime(form, 'containedAt');
  if (startedAt === false || containedAt === false) return { ok: false, error: 'breach_times' };
  const categories = form
    .getAll('categories')
    .map(String)
    .filter((c): c is DataCategory => Object.hasOwn(CATEGORY_LABEL, c));
  if (categories.length === 0) return { ok: false, error: 'breach_categories' };
  const principalKinds = form
    .getAll('principalKinds')
    .map(String)
    .filter((k): k is PrincipalKind => Object.hasOwn(PRINCIPAL_LABEL, k));
  if (principalKinds.length === 0) return { ok: false, error: 'breach_principals' };
  const affectedCount = optionalCount(form, 'affectedCount');
  if (affectedCount === false) return { ok: false, error: 'breach_count' };
  return {
    ok: true,
    value: {
      title,
      summary,
      awareAt,
      ...(startedAt ? { startedAt } : {}),
      ...(containedAt ? { containedAt } : {}),
      categories: [...new Set(categories)],
      principalKinds: [...new Set(principalKinds)],
      ...(affectedCount === undefined ? {} : { affectedCount }),
    },
  };
}

/** The facts form (contained, counted): only what was filled in changes. */
export function parseFacts(
  form: FormData,
): Parsed<{ containedAt?: string; affectedCount?: number }> {
  const containedAt = optionalTime(form, 'containedAt');
  if (containedAt === false) return { ok: false, error: 'breach_times' };
  const affectedCount = optionalCount(form, 'affectedCount');
  if (affectedCount === false) return { ok: false, error: 'breach_count' };
  if (containedAt === undefined && affectedCount === undefined)
    return { ok: false, error: 'breach_facts' };
  return {
    ok: true,
    value: {
      ...(containedAt ? { containedAt } : {}),
      ...(affectedCount === undefined ? {} : { affectedCount }),
    },
  };
}

export function parseStep(form: FormData): Parsed<StepBody> {
  const kind = field(form, 'kind');
  if (!Object.hasOwn(STEP_LABEL, kind)) return { ok: false, error: 'breach_step' };
  const takenAt = istToIso(field(form, 'takenAt'));
  const note = field(form, 'note');
  if (!takenAt || !within(note, 3, 2000)) return { ok: false, error: 'breach_step' };
  return { ok: true, value: { kind: kind as StepKind, takenAt, note } };
}

/** A notice as given (or not owed), with its text. Sent needs how it went. */
export function parseNotice(form: FormData): Parsed<NoticeBody> {
  const kind = field(form, 'kind');
  if (!Object.hasOwn(NOTICE_LABEL, kind)) return { ok: false, error: 'breach_notice' };
  const outcome = field(form, 'outcome');
  if (outcome !== 'sent' && outcome !== 'not_owed') return { ok: false, error: 'breach_notice' };
  const sentAt = istToIso(field(form, 'sentAt'));
  if (!sentAt) return { ok: false, error: 'breach_notice_time' };
  const channel = field(form, 'channel');
  const reference = field(form, 'reference');
  if (outcome === 'sent' && (!within(channel, 2, 200) || !oneLine(channel)))
    return { ok: false, error: 'breach_notice_channel' };
  if (channel && (!within(channel, 2, 200) || !oneLine(channel)))
    return { ok: false, error: 'breach_notice_channel' };
  if (reference && (!within(reference, 2, 200) || !oneLine(reference)))
    return { ok: false, error: 'breach_notice_channel' };
  const recipients = optionalCount(form, 'recipients');
  if (recipients === false) return { ok: false, error: 'breach_count' };
  const body = field(form, 'body');
  if (!within(body, 20, 8000)) return { ok: false, error: 'breach_notice_body' };
  return {
    ok: true,
    value: {
      kind: kind as NoticeKind,
      outcome,
      sentAt,
      ...(channel ? { channel } : {}),
      ...(reference ? { reference } : {}),
      ...(kind === 'principals' && recipients !== undefined ? { recipients } : {}),
      body,
    },
  };
}

/**
 * The notice to the people affected, as the runbook drafts it (personal-data-breach.md §5), for
 * staff to complete and counsel to read before it goes. `{product}` is the brand's name.
 */
export const principalNoticeDraft = (product: string) =>
  [
    `About your ${product} account: a security incident`,
    '',
    'What happened: On <date> we found that <plain description>. It began on <date> and we stopped it on <date>.',
    'What data: <the categories>. <What was not affected>.',
    'What we did: <e.g. closed the gap, signed out every session, informed the authorities>.',
    `What you can do: <e.g. be careful with calls or messages claiming to be from ${product}. We never ask for your sign-in code>.`,
    'Questions: our Grievance Officer, <name>, <email>.',
  ].join('\n');
