// A marketplace order's returns and credits as Ops work them (docs/design/returns.md R2, R3, R6,
// R7, TD-11; goods-receiving.md, TD-10; ops-order-operations.md, FS-01): each return's state in
// words, which decision it waits for, whether its refund may be asked again, and the decision and
// shortfall forms read into core-api's bodies. core-api checks the state again and refuses a
// stale step; these only choose words and refuse a malformed form. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { textOf } from './dispatch';
import { RETURN_REASON, RETURN_STATUS } from './marketplace';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type OrderReturns = Ok<'/admin/seller-orders/{id}/returns'>;
export type ReturnDetail = OrderReturns['returns'][number];
export type ReturnableLine = OrderReturns['returnable'][number];

export const RETURN_ID = /^ret_[0-9A-HJKMNP-TV-Z]{26}$/;

export const RETURN_KIND_LABEL: Record<ReturnDetail['kind'], string> = {
  return: 'Return',
  warranty: 'Warranty return',
  shortfall: 'Shortfall credit',
};

const AUTHORISED_AS: Record<NonNullable<ReturnDetail['authorisedAs']>, string> = {
  policy: 'by the platform’s policy',
  supplier: 'by the supplier',
  ops: 'by Ops',
  silence: 'because the supplier did not answer in time',
};

/** Refunds Payments refused because the supplier was already paid (returns.md R7). */
const PAID_OUT = 'PAID_OUT';

/** R3: still waiting for the supplier's answer or Ops' decision before any pickup or credit. */
const unauthorised = (r: ReturnDetail) =>
  r.status === 'requested' && r.authorisedAt === null && r.respondBy !== null;

export type DecisionDue = 'pickup' | 'objection';

/**
 * Which decision a return waits for from Ops: whether to authorise or reject one the supplier
 * refused or has not answered (R3), or whether to refund one whose goods the supplier objected
 * to (R6). Null when none.
 */
export function decisionDue(r: ReturnDetail): DecisionDue | null {
  if (unauthorised(r) && r.opsDecision === null) return 'pickup';
  if (r.status === 'received' && r.objection && r.objectionDecidedAt === null) return 'objection';
  return null;
}

/** R7: a refund the aggregator failed may be asked again, unless the supplier was already paid. */
export const refundRetryable = (r: ReturnDetail) =>
  r.status === 'received' &&
  r.outcome === 'refund' &&
  r.refundFailedAt !== null &&
  r.refundFailureCode !== PAID_OUT;

/** R7: the refund failed because the supplier was already paid: recover it from the supplier. */
export const paidOut = (r: ReturnDetail) =>
  r.refundFailedAt !== null && r.refundFailureCode === PAID_OUT;

/** A return's state in words, saying what it waits for rather than only its stored state. */
export function returnState(r: ReturnDetail): { label: string; tone: Tone } {
  if (unauthorised(r)) {
    if (r.supplierResponse === 'refuse') {
      return { label: 'Refused by the supplier: Ops decide', tone: 'danger' };
    }
    return { label: 'Waiting for the supplier’s answer', tone: 'warning' };
  }
  if (decisionDue(r) === 'objection') {
    return { label: 'The supplier objected: Ops decide', tone: 'danger' };
  }
  if (r.refundFailedAt !== null && r.status === 'received') {
    return { label: 'Refund failed', tone: 'danger' };
  }
  if (r.kind === 'shortfall' && r.status === 'requested') {
    return { label: 'Asked for', tone: 'warning' };
  }
  return RETURN_STATUS[r.status];
}

/** Who authorised it and when, in words; null while it is not. */
export const authorisedWords = (r: ReturnDetail) =>
  r.authorisedAs ? `Authorised ${AUTHORISED_AS[r.authorisedAs]}` : null;

export const reasonWords = (r: ReturnDetail) => RETURN_REASON[r.reason];

/** Lines that may still be credited without a pickup (R2): what never arrived, less credits. */
export const creditableLines = (lines: readonly ReturnableLine[]) =>
  lines.filter((l) => l.creditable > 0);

/**
 * R2: whether Ops may record a shortfall now: a delivered order (one being returned has its return
 * or credit open, R1) with units that never arrived and are not credited yet.
 */
export const mayCreditShortfall = (orderStatus: string, lines: readonly ReturnableLine[]) =>
  orderStatus === 'delivered' && creditableLines(lines).length > 0;

// ---- The forms ----

const NOTE_MAX = 500;
type Form = { get(name: string): unknown };
const text = (form: Form, name: string) => String(form.get(name) ?? '').trim();
type Read<T> = { ok: true; body: T } | { ok: false; error: string };

/** R3, R6: Ops' decision with its reason (3 to 500 characters). */
export function readReturnDecision(
  form: Form,
): Read<{ decision: 'authorise' | 'reject'; note: string }> {
  const decision = text(form, 'decision');
  if (decision !== 'authorise' && decision !== 'reject') return { ok: false, error: 'form' };
  const note = textOf(text(form, 'note'), 3, NOTE_MAX);
  if (!note) return { ok: false, error: 'reason' };
  return { ok: true, body: { decision, note } };
}

/** The field a line's credited quantity is typed in. */
export const shortfallField = (lineNo: number) => `qty-${lineNo}`;

/**
 * R2: Ops' shortfall credit: each line's units that never arrived (none to all of what may still
 * be credited), at least one unit, and why (3 to 500 characters).
 */
export function readShortfall(
  form: Form,
  lines: readonly Pick<ReturnableLine, 'lineNo' | 'creditable'>[],
): Read<{ lines: { lineNo: number; quantity: number }[]; note: string }> {
  const chosen: { lineNo: number; quantity: number }[] = [];
  for (const line of lines) {
    const raw = text(form, shortfallField(line.lineNo));
    if (!raw) continue;
    if (!/^\d{1,7}$/.test(raw)) return { ok: false, error: 'QUANTITY_INVALID' };
    const quantity = Number(raw);
    if (quantity > line.creditable) return { ok: false, error: 'QUANTITY_INVALID' };
    if (quantity > 0) chosen.push({ lineNo: line.lineNo, quantity });
  }
  if (chosen.length === 0) return { ok: false, error: 'shortfall_lines' };
  const note = textOf(text(form, 'note'), 3, NOTE_MAX);
  if (!note) return { ok: false, error: 'reason' };
  return { ok: true, body: { lines: chosen, note } };
}
