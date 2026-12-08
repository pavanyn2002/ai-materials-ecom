// The order exception workspace in Ops (docs/design/supplier-fulfilment.md F7 to F10, TD-09;
// docs/design/ops-order-operations.md, FS-01): every kind, next step and resolution in words, the
// queue's filters read from the URL, the steps a staff member may take, the deadline in force, the
// history in words, and the step forms read into core-api's bodies. core-api checks the state, the
// owner and the city again; these only choose words and refuse a malformed form. Pure:
// unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istToIso, textOf } from './dispatch';
import type { OrderExceptionView } from './order-exceptions';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ExceptionDetail = Ok<'/admin/order-exceptions/{id}'>;
export type ExceptionHistoryEntry = ExceptionDetail['actions'][number];
export type ExceptionKind = OrderExceptionView['kind'];
export type NextStep = OrderExceptionView['nextStep'];
export type Resolution = NonNullable<OrderExceptionView['resolution']>;
export type StaffResolution = Exclude<Resolution, 'cleared'>;

/** Every kind in words, in core-api's order (a new kind fails the type check until named). */
export const EXCEPTION_KIND_LABEL: Record<ExceptionKind, string> = {
  acceptance_due: 'Acceptance due',
  late: 'Late',
  delivery_failed: 'Delivery failed',
  proof_pending: 'Proof of delivery pending',
  pickup_unconfirmed: 'Pickup not confirmed',
  returned_to_seller: 'Returned to the seller',
  damage: 'Damage claimed',
  return_stuck: 'Return stuck',
  supplier_delay: 'Supplier delay',
  supplier_cancelled: 'Supplier cancelled',
  recipient_unavailable: 'Nobody to receive',
  shortage: 'Shortage at the site',
  quality_hold: 'Held for inspection',
  return_response: 'Return to decide',
  refund_failed: 'Refund failed',
  handover_disputed: 'Handover disputed',
  payment_mismatch: 'Payment mismatch',
  invoice_mismatch: 'Invoice mismatch',
  balance_overdue: 'Balance overdue',
};

export const NEXT_STEP_LABEL: Record<NextStep, string> = {
  call_seller: 'Call the seller',
  call_buyer: 'Call the buyer',
  confirm_new_date: 'Confirm a new date',
  arrange_redelivery: 'Arrange a redelivery',
  await_carrier: 'Wait for the carrier',
  help_buyer_reorder: 'Help the buyer order again',
  decide_claim: 'Decide the claim',
  chase_return: 'Chase the return',
  record_proof: 'Record the proof of delivery',
  confirm_pickup: 'Confirm the pickup',
  agree_shortfall: 'Agree the shortfall',
  await_inspection: 'Wait for the inspection',
  decide_return: 'Decide the return',
  fix_refund: 'Fix the refund',
  reconcile_payment: 'Reconcile the payment',
  match_invoice: 'Match the invoices',
  other: 'Something else (say in the note)',
};

/** How a person closes one: every resolution but the system's own `cleared`. */
export const RESOLUTION_LABEL: Record<StaffResolution, string> = {
  delivered: 'Delivered',
  redelivery_arranged: 'Redelivery arranged',
  date_agreed: 'A new date agreed',
  cancelled_refunded: 'Cancelled and refunded',
  buyer_reordered: 'The buyer ordered again',
  claim_decided: 'The claim decided',
  return_received: 'The return received',
  no_action_needed: 'No action needed',
  other: 'Something else (say in the evidence)',
};

const ACTION_LABEL: Record<ExceptionHistoryEntry['action'], string> = {
  opened: 'Opened',
  assigned: 'Taken on',
  reassigned: 'Changed hands',
  responded: 'Answered',
  escalated: 'Escalated',
  buyer_notified: 'The buyer was told',
  notice_failed: 'The buyer’s notice was not delivered',
  retried: 'Tried again',
  resolved: 'Resolved',
};

const ESCALATION_WORDS: Record<NonNullable<OrderExceptionView['escalationReason']>, string> = {
  unassigned: 'nobody took it in time',
  no_response: 'its owner did not answer in time',
  unresolved: 'it was not resolved in time',
};

/** A label map as a select's options, in its order. */
export const optionsOf = <K extends string>(labels: Record<K, string>) =>
  (Object.entries(labels) as [K, string][]).map(([value, label]) => ({ value, label }));

/** The queue's filters, as core-api takes them. */
export interface ExceptionQuery {
  status?: 'open' | 'resolved';
  owner?: 'mine' | 'unassigned';
  escalated?: 'true' | 'false';
  kind?: ExceptionKind;
}

type Query = Record<string, string | undefined>;

/**
 * The queue's filters from the URL: open ones unless `status=all` or `resolved`; anything
 * malformed is left out rather than sent.
 */
export function exceptionQuery(query: Query): ExceptionQuery {
  const out: ExceptionQuery = {};
  const status = query.status ?? 'open';
  if (status === 'open' || status === 'resolved') out.status = status;
  if (query.owner === 'mine' || query.owner === 'unassigned') out.owner = query.owner;
  if (query.escalated === 'true' || query.escalated === 'false') out.escalated = query.escalated;
  if (query.kind && Object.hasOwn(EXCEPTION_KIND_LABEL, query.kind)) {
    out.kind = query.kind as ExceptionKind;
  }
  return out;
}

/** Whether the URL narrows the queue beyond its default (open, everyone's, every kind). */
export const isFiltered = (query: Query) =>
  Boolean(
    query.owner || query.escalated || query.kind || (query.status && query.status !== 'open'),
  );

export type ExceptionStep = 'take' | 'assign' | 'respond' | 'resolve';

/**
 * F8, F9: what this staff member may do on an open exception: its owner answers, resolves or
 * hands it on; anyone else who manages takes it (with a reason when it has an owner) or gives it.
 */
export function exceptionSteps(
  e: Pick<OrderExceptionView, 'status' | 'ownerId'>,
  me: string,
  canManage: boolean,
): ExceptionStep[] {
  if (e.status !== 'open' || !canManage) return [];
  return e.ownerId === me ? ['respond', 'resolve', 'assign'] : ['take', 'assign'];
}

/** Who owns it, in words: "You", "Nobody yet", or the staff member's name or id. */
export function ownerWords(
  ownerId: string | null,
  me: string,
  names: ReadonlyMap<string, string> = new Map(),
): string {
  if (ownerId === null) return 'Nobody yet';
  if (ownerId === me) return 'You';
  return names.get(ownerId) ?? ownerId;
}

/** Within this long of a deadline, an exception is at risk. */
const AT_RISK_MS = 60 * 60_000;

export interface Deadline {
  what: 'answer' | 'resolve';
  due: string;
  state: 'on_track' | 'at_risk' | 'breached';
}

/** F8: the deadline in force (an answer until one is given, then the resolve) and how it stands. */
export function deadlineOf(
  e: Pick<OrderExceptionView, 'status' | 'respondedAt' | 'respondBy' | 'resolveBy'>,
  now: Date,
): Deadline | null {
  if (e.status !== 'open') return null;
  const what = e.respondedAt ? 'resolve' : 'answer';
  const due = what === 'answer' ? e.respondBy : e.resolveBy;
  const left = Date.parse(due) - now.getTime();
  const state = left < 0 ? 'breached' : left < AT_RISK_MS ? 'at_risk' : 'on_track';
  return { what, due, state };
}

/** How it closed, in words: a person's resolution, or the system's own when it cleared. */
export const resolutionWords = (resolution: Resolution) =>
  resolution === 'cleared' ? 'Cleared by itself' : RESOLUTION_LABEL[resolution];

/** Why it was escalated, in words; null when it was not. */
export const escalationWords = (
  e: Pick<OrderExceptionView, 'escalationLevel' | 'escalationReason'>,
) =>
  e.escalationLevel > 0 && e.escalationReason
    ? `Escalated (level ${e.escalationLevel}): ${ESCALATION_WORDS[e.escalationReason]}.`
    : null;

const detailText = (value: string | number | null | undefined) =>
  value === null || value === undefined ? null : String(value);

const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** One history entry in words: what happened and, where it says, the step or how it closed. */
export function historyWords(
  entry: ExceptionHistoryEntry,
  me: string,
  names: ReadonlyMap<string, string> = new Map(),
): string {
  const label = ACTION_LABEL[entry.action];
  const d = entry.detail;
  if (entry.action === 'assigned' || entry.action === 'reassigned') {
    const to = detailText(d.to);
    const reason = detailText(d.reason);
    const who = to ? ownerWords(to, me, names) : 'someone';
    return `${label}: now ${who === 'You' ? 'yours' : who}${reason ? `, because “${reason}”` : ''}.`;
  }
  if (entry.action === 'responded') {
    const step = detailText(d.nextStep);
    return step && Object.hasOwn(NEXT_STEP_LABEL, step)
      ? `${label}: next, ${lower(NEXT_STEP_LABEL[step as NextStep])}.`
      : `${label}.`;
  }
  if (entry.action === 'resolved') {
    const how = detailText(d.resolution);
    const words =
      how === 'cleared' || (how && Object.hasOwn(RESOLUTION_LABEL, how))
        ? resolutionWords(how as Resolution)
        : null;
    return words ? `${label}: ${lower(words)}.` : `${label}.`;
  }
  return `${label}.`;
}

/** Who acted, in words: the staff member by name where one is known, else by id. */
export const actorWords = (
  entry: Pick<ExceptionHistoryEntry, 'actorType' | 'actorId'>,
  me: string,
  names: ReadonlyMap<string, string> = new Map(),
) =>
  entry.actorType === 'system' || entry.actorType === 'service'
    ? 'The system'
    : entry.actorId === me
      ? 'You'
      : entry.actorId
        ? (names.get(entry.actorId) ?? entry.actorId)
        : 'Someone';

// ---- The step forms ----

const REASON_MAX = 500;
const NOTE_MAX = 500;
const EVIDENCE_MIN = 10;
const EVIDENCE_MAX = 1000;
const USER_ID = /^usr_[0-9A-Za-z]{1,40}$/;

type Form = { get(name: string): unknown };
const text = (form: Form, name: string) => String(form.get(name) ?? '').trim();
export type Read<T> = { ok: true; body: T } | { ok: false; error: string };

/** An optional reason: empty is none, else 3 to 500 characters. */
function optionalReason(form: Form): Read<{ reason?: string }> {
  const raw = text(form, 'reason');
  if (!raw) return { ok: true, body: {} };
  const reason = textOf(raw, 3, REASON_MAX);
  return reason ? { ok: true, body: { reason } } : { ok: false, error: 'reason' };
}

/** F8: taking it; core-api asks for the reason when someone owns it already. */
export const readTake = (form: Form): Read<{ reason?: string }> => optionalReason(form);

/** F8: giving it to a member of staff, by their user id. */
export function readAssign(form: Form): Read<{ ownerId: string; reason?: string }> {
  const ownerId = text(form, 'ownerId');
  if (!USER_ID.test(ownerId)) return { ok: false, error: 'exception_owner' };
  const reason = optionalReason(form);
  return reason.ok ? { ok: true, body: { ownerId, ...reason.body } } : reason;
}

/** F8: its owner's answer: the next step, a note, and when it falls due (IST, optional). */
export function readRespond(
  form: Form,
): Read<{ nextStep: NextStep; note: string; dueAt?: string }> {
  const step = text(form, 'nextStep');
  if (!Object.hasOwn(NEXT_STEP_LABEL, step)) return { ok: false, error: 'NEXT_STEP_INVALID' };
  const note = textOf(text(form, 'note'), 3, NOTE_MAX);
  if (!note) return { ok: false, error: 'NOTE_INVALID' };
  const due = text(form, 'dueAt');
  if (!due) return { ok: true, body: { nextStep: step as NextStep, note } };
  const dueAt = istToIso(due);
  if (!dueAt) return { ok: false, error: 'DUE_INVALID' };
  return { ok: true, body: { nextStep: step as NextStep, note, dueAt } };
}

/** F9: closed with how and the evidence in words (10 to 1,000 characters). */
export function readResolve(form: Form): Read<{ resolution: StaffResolution; evidence: string }> {
  const resolution = text(form, 'resolution');
  if (!Object.hasOwn(RESOLUTION_LABEL, resolution)) {
    return { ok: false, error: 'RESOLUTION_INVALID' };
  }
  const evidence = textOf(text(form, 'evidence'), EVIDENCE_MIN, EVIDENCE_MAX);
  if (!evidence) return { ok: false, error: 'EVIDENCE_REQUIRED' };
  return { ok: true, body: { resolution: resolution as StaffResolution, evidence } };
}

/** The workspace, and one exception in it. */
export const WORKSPACE = '/marketplace/exceptions';
export const exceptionHref = (id: string) => `${WORKSPACE}/${id}`;
