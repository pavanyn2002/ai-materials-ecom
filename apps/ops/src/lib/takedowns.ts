// Takedown orders as Ops see them (docs/design/intermediary-takedowns.md §8): the kinds and states
// in words, the queue's rows with their deadline, the content typed as ids one per line, and the
// form read into what core-api takes. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istToIso } from './dispatch';
import { moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type TakedownDetail = Json<'/admin/takedowns/{id}'>;
export type TakedownOrder = TakedownDetail['order'];
export type TakedownTarget = TakedownDetail['targets'][number];
export type TakedownQueueRow = Json<'/admin/takedowns'>['orders'][number];
export type TakedownKind = TakedownOrder['kind'];
export type TargetKind = TakedownTarget['kind'];
type CreateBody = NonNullable<
  CoreApiPaths['/admin/takedowns']['post']['requestBody']
>['content']['application/json'];

export const TAKEDOWN_ID = /^tdo_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TARGET_ID = /^tdt_[0-9A-HJKMNP-TV-Z]{26}$/;

export const TAKEDOWN_KIND: Record<TakedownKind, { label: string; rule: string }> = {
  court_order: { label: 'Court order', rule: 'IT Rules 2021 r.3(1)(d): 36 hours' },
  government_order: {
    label: 'Government order',
    rule: 'IT Rules 2021 r.3(1)(d): 36 hours',
  },
  individual_complaint: {
    label: 'Complaint: intimate image or impersonation',
    rule: 'IT Rules 2021 r.3(2)(b): 24 hours',
  },
};

export const TAKEDOWN_STATUS: Record<TakedownOrder['status'], { label: string; tone: Tone }> = {
  open: { label: 'Content waiting', tone: 'warning' },
  actioned: { label: 'Removed, reply to send', tone: 'info' },
  closed: { label: 'Closed', tone: 'neutral' },
};

export const TARGET_KIND: Record<TargetKind, { label: string; prefix: string }> = {
  review: { label: 'Review', prefix: 'rev' },
  portfolio_photo: { label: 'Portfolio photo', prefix: 'pfi' },
  gallery: { label: 'Project gallery', prefix: 'prj' },
  listing: { label: 'Listing (offer)', prefix: 'cpi' },
  message: { label: 'Project message', prefix: 'cmg' },
};

export const TARGET_STATUS: Record<TakedownTarget['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Waiting', tone: 'warning' },
  removed: { label: 'Removed', tone: 'success' },
  not_found: { label: 'Not there', tone: 'neutral' },
};

export const OUTCOME_LABEL: Record<NonNullable<TakedownOrder['outcome']>, string> = {
  complied: 'Complied',
  declined: 'Declined',
};

export const TAKEDOWN_VIEWS = [
  { key: 'active', label: 'Active' },
  { key: 'closed', label: 'Closed' },
] as const;
export type TakedownView = (typeof TAKEDOWN_VIEWS)[number]['key'];
export const isTakedownView = (v: string): v is TakedownView => v === 'active' || v === 'closed';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const KINDS = Object.keys(TARGET_KIND) as TargetKind[];

/** The content's kind from its id's prefix; null for anything else. */
export function targetKindOf(ref: string): TargetKind | null {
  return KINDS.find((k) => new RegExp(`^${TARGET_KIND[k].prefix}_${ULID}$`).test(ref)) ?? null;
}

export type TargetLine = { kind: TargetKind; ref: string; locator?: string };

/**
 * Content typed one per line: an id, then optionally how the order names it (a URL or words).
 * Blank lines are skipped. The first bad line is an error.
 */
export function parseTargets(
  text: string,
): { ok: true; value: TargetLine[] } | { ok: false; error: string } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > 25) return { ok: false, error: 'takedown_targets' };
  const seen = new Set<string>();
  const value: TargetLine[] = [];
  for (const line of lines) {
    const [ref = '', ...rest] = line.split(/\s+/);
    const kind = targetKindOf(ref);
    if (!kind || seen.has(ref)) return { ok: false, error: 'takedown_targets' };
    seen.add(ref);
    const locator = rest.join(' ').slice(0, 500);
    value.push(locator ? { kind, ref, locator } : { kind, ref });
  }
  return { ok: true, value };
}

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The new-order form read into core-api's body; the first problem as a message code. */
export function parseNewTakedown(
  form: FormData,
): { ok: true; value: CreateBody } | { ok: false; error: string } {
  const kind = field(form, 'kind');
  if (!(kind in TAKEDOWN_KIND)) return { ok: false, error: 'takedown_kind' };
  const source = field(form, 'source');
  const reference = field(form, 'reference');
  if (source.length < 2 || source.length > 200 || reference.length < 2 || reference.length > 100)
    return { ok: false, error: 'takedown_source' };
  const receivedAt = istToIso(field(form, 'receivedAt'));
  if (!receivedAt) return { ok: false, error: 'takedown_received' };
  const name = field(form, 'requesterName');
  const contact = field(form, 'requesterContact');
  if (name.length < 2 || name.length > 200 || contact.length < 3 || contact.length > 300)
    return { ok: false, error: 'takedown_requester' };
  const details = field(form, 'details');
  if (details.length > 2000) return { ok: false, error: 'takedown_details' };
  const targets = parseTargets(String(form.get('targets') ?? ''));
  if (!targets.ok) return targets;
  return {
    ok: true,
    value: {
      kind: kind as TakedownKind,
      source,
      reference,
      receivedAt,
      requester: { name, contact },
      ...(details ? { details } : {}),
      targets: targets.value,
    },
  };
}

export interface TakedownRow {
  id: string;
  kind: string;
  source: string;
  received: string;
  due: string;
  /** Overdue now, or breached on record: shown before the state. */
  flag: { label: string; tone: Tone } | null;
  statusLabel: string;
  tone: Tone;
  waiting: string;
}

/** How late or how soon, in hours, from `now` (for the queue's "due" line). */
export function dueIn(dueAt: string, now: Date): string {
  const hours = Math.round((Date.parse(dueAt) - now.getTime()) / 360_000) / 10;
  if (hours >= 0) return `in ${hours} h`;
  return `${-hours} h late`;
}

export function takedownRow(o: TakedownQueueRow, now: Date): TakedownRow {
  const status = TAKEDOWN_STATUS[o.status];
  return {
    id: o.id,
    kind: TAKEDOWN_KIND[o.kind].label,
    source: `${o.source} · ${o.reference}`,
    received: moment(o.receivedAt),
    due: o.status === 'open' ? `${moment(o.dueAt)} (${dueIn(o.dueAt, now)})` : moment(o.dueAt),
    flag: o.overdue
      ? { label: 'Overdue', tone: 'danger' }
      : o.breachedAt
        ? { label: 'Was late', tone: 'warning' }
        : null,
    statusLabel: o.outcome ? `${status.label}: ${OUTCOME_LABEL[o.outcome]}` : status.label,
    tone: status.tone,
    waiting: `${o.pendingCount} of ${o.targetCount}`,
  };
}

/** What a trail step's action reads as. */
const ACTIONS: Record<string, string> = {
  'takedowns.order.recorded': 'Order recorded',
  'takedowns.targets.added': 'Content added',
  'takedowns.target.removed': 'Content removed',
  'takedowns.target.not_found': 'Content not there',
  'takedowns.order.actioned': 'Everything acted on',
  'takedowns.order.breached': 'Deadline missed',
  'takedowns.order.replied': 'Reply recorded',
  'takedowns.order.purged': 'Requester and evidence erased',
};
export const trailLabel = (action: string) => ACTIONS[action] ?? action;

export const canAct = (order: TakedownOrder) => order.status !== 'closed';
/** Complying needs nothing waiting; declining needs nothing removed (T5). */
export function replyOutcomes(targets: readonly TakedownTarget[]) {
  return {
    complied: !targets.some((t) => t.status === 'pending'),
    declined: !targets.some((t) => t.status === 'removed'),
  };
}
