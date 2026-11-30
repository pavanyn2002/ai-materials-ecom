// Seller Hub's manual stock correction path (offers.md §3.1, plan TD-08c): the "Adjust stock"
// form and the one-tap "Confirm this count", read into core-api's reasoned adjustment
// (`POST …/offers/:offerId/adjustments`), and its answer turned into the page's notice or error
// code. Pure: unit-tested.
//
// Two rules keep a manual correction from undoing what happened while the page was open:
// - every count carries the moment the page read the offer (`shownAt`, taken before the read), so a
//   sale, return or newer count recorded since makes it stale: kept on record, not applied;
// - a count is of units on hand, held ones included, so it never touches what checkouts hold, and
//   core-api refuses one below the held units (`STOCK_BELOW_RESERVED`).
// Each submission carries the Idempotency-Key the form was rendered with, so a double submit or a
// retried request moves stock once (ADR-0023).
import { MAX_STOCK, whole } from './offers';
import { LOCATION_ID } from './paths';

/** What a seller records by hand (core-api `ADJUSTMENT_KINDS`). */
export const ADJUST_KINDS = ['received', 'damaged', 'counted'] as const;
export type AdjustKind = (typeof ADJUST_KINDS)[number];

/** Each kind as the form names it. */
export const KIND_WORDS: Record<AdjustKind, string> = {
  received: 'Received',
  damaged: 'Damaged or lost',
  counted: 'Counted',
};

/** The reason a one-tap confirmation records (core-api requires one on every adjustment). */
export const CONFIRM_REASON = 'Confirmed as counted';

/** core-api's bounds on a reason (`REASON_MIN`, `REASON_MAX`). */
export const REASON_MIN = 3;
export const REASON_MAX = 500;

/** The adjustment's body as core-api takes it. `observedAt` goes with a count only. */
export interface AdjustmentBody {
  kind: AdjustKind;
  quantity: number;
  reason: string;
  observedAt?: string;
}

export type Read = { body: AdjustmentBody } | { error: string };

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Idempotency-Key a form was rendered with: a UUID, or not one of ours. */
export const isAdjustKey = (value: string) => KEY.test(value);

const isKind = (value: string): value is AdjustKind =>
  (ADJUST_KINDS as readonly string[]).includes(value);

/** When the page read the offer, as an ISO time; undefined when the form did not say. */
function shownAtOf(fields: Record<string, string>): string | undefined {
  const raw = (fields['shownAt'] ?? '').trim();
  const at = Date.parse(raw);
  return raw && !Number.isNaN(at) ? new Date(at).toISOString() : undefined;
}

/** Units received or damaged are 1 or more; a count is 0 or more. Undefined when not one. */
function quantityOf(raw: string, kind: AdjustKind): number | undefined {
  const n = whole(raw, MAX_STOCK);
  if (n === null || n === undefined) return undefined;
  return kind === 'counted' || n >= 1 ? n : undefined;
}

/**
 * The "Adjust stock" form read into the body, or the field that is wrong (an error code for the
 * URL). A count is observed when the page read the offer, so a sale since keeps it out.
 */
export function adjustmentBody(fields: Record<string, string>): Read {
  const kind = (fields['kind'] ?? '').trim();
  if (!isKind(kind)) return { error: 'adjust_kind' };
  const quantity = quantityOf(fields['quantity'] ?? '', kind);
  if (quantity === undefined) return { error: 'adjust_quantity' };
  const reason = (fields['reason'] ?? '').trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return { error: 'reason' };
  if (kind !== 'counted') return { body: { kind, quantity, reason } };
  const observedAt = shownAtOf(fields);
  if (!observedAt) return { error: 'form' };
  return { body: { kind, quantity, reason, observedAt } };
}

/**
 * "Confirm this count": a count of the units on hand the page showed, observed when it read
 * them, with the fixed reason. Never a guess: without both, nothing is sent.
 */
export function confirmBody(fields: Record<string, string>): Read {
  const quantity = whole(fields['onHand'] ?? '', MAX_STOCK);
  const observedAt = shownAtOf(fields);
  if (quantity === null || quantity === undefined || !observedAt) return { error: 'form' };
  return { body: { kind: 'counted', quantity, reason: CONFIRM_REASON, observedAt } };
}

/** What core-api did, as the page's code: a notice when applied, an error when kept out. */
export function adjustOutcome(
  kind: AdjustKind,
  outcome: 'applied' | 'stale_ignored',
  confirmed = false,
): { notice: string } | { error: string } {
  if (outcome === 'stale_ignored') return { error: 'count_stale' };
  if (confirmed) return { notice: 'stock_confirmed' };
  return { notice: `stock_${kind}` };
}

/** The offers list's narrowing a row's form carried, kept for the way back (seller-hub.md §4.2). */
export function listQuery(fields: Record<string, string>): Record<string, string | undefined> {
  const location = (fields['location'] ?? '').trim();
  return {
    location: LOCATION_ID.test(location) ? location : undefined,
    q: (fields['q'] ?? '').trim().slice(0, 60) || undefined,
    low: fields['low'] === '1' ? '1' : undefined,
    count: fields['count'] === '1' ? '1' : undefined,
  };
}
