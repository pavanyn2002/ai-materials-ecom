// Checkout recovery, the pure part (docs/design/marketplace-orders.md §11; plan TD-07): what a
// payment that Commerce could not turn into a fulfillable order becomes, and when its recovery is
// tried again or handed to Ops.
import { stateMachine } from '@platform/kernel';

/**
 * `stock_short`: the payment's event came after the stock hold lapsed and the stock could not be
 * taken again; the seller order is cancelled by the system and refunded in full.
 * `payment_unmatched`: Payments says a hold is held that the order never asked for, or for an
 * order whose time to pay had lapsed; nothing is sold, and Ops look at it with Finance.
 */
export const RECOVERY_KINDS = ['stock_short', 'payment_unmatched'] as const;
export type RecoveryKind = (typeof RECOVERY_KINDS)[number];

/**
 * `open`: the system is recovering it. `recovered`: it did (the order is refunding or refunded).
 * `review`: the system gave up, or never could: Ops decide. `closed`: Ops closed it with a note.
 */
export const RECOVERY_STATUSES = ['open', 'recovered', 'review', 'closed'] as const;
export type RecoveryStatus = (typeof RECOVERY_STATUSES)[number];

export const RECOVERY = stateMachine<RecoveryStatus>('checkout_recovery', {
  open: ['recovered', 'review'],
  // A review the system's next look finds done (the order was refunded by hand) is recovered.
  review: ['recovered', 'closed'],
  recovered: [],
  // Another hold the order cannot take arrived after Ops closed its case: theirs to look at again.
  closed: ['review'],
});

/** The shipped defaults (settings `commerce.checkout.recovery.*`). */
export const RECOVERY_UNCONFIRMED_AFTER_MINUTES = 10;
export const RECOVERY_RETRY_MINUTES = 15;
export const RECOVERY_MAX_ATTEMPTS = 5;
export const RECOVERY_BATCH = 50;
export const CHECKOUT_CANCELS_PER_HOUR = 30;
/** The most further unmatched holds one case names; more still reopen it. */
export const MAX_OTHER_HOLDS = 20;
/** Ops' note on a case: 3 to 500 characters, counted as the database counts them. */
export const RECOVERY_NOTE_MIN = 3;
export const RECOVERY_NOTE_MAX = 500;

/** A note's length in characters (code points), as Postgres' `char_length` counts it. */
export const noteLength = (note: string): number => [...note].length;

/**
 * Failures that say nothing about the order: a dependency was down. They are tried again after
 * the wait and never use up the tries, so an outage hands nothing to Ops.
 */
const OUTAGES: readonly string[] = ['PAYMENTS_UNAVAILABLE', 'LOGISTICS_UNAVAILABLE'];
export const countsAsTry = (code: string): boolean => !OUTAGES.includes(code);

/** Paid orders whose refund is under way or done. */
export const REFUND_UNDER_WAY = ['refunding', 'refunded'] as const;
export const refundUnderWay = (status: string): boolean =>
  (REFUND_UNDER_WAY as readonly string[]).includes(status);

/** Where a case starts: only a short order is the system's to recover. */
export const openingStatus = (kind: RecoveryKind): RecoveryStatus =>
  kind === 'stock_short' ? 'open' : 'review';

/** After a failed try: open until the tries are used up, then Ops' (never fewer than one try). */
export const afterFailure = (attempts: number, maxAttempts: number): RecoveryStatus =>
  attempts >= Math.max(1, maxAttempts) ? 'review' : 'open';

/** What a failed try keeps: an error's code, never its text (it may carry personal data). */
export function recoveryFailureCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,60}$/.test(code) ? code : 'UNKNOWN';
}

/** The lines a short order could not supply, as kept on its case. */
export interface ShortLine {
  lineNo: number;
  quantity: number;
}

/** What a case records about its order: the short lines, or the unmatched hold and why. */
export interface RecoveryDetail {
  lines?: ShortLine[];
  holdId?: string;
  /**
   * `order_cancelled` (the time to pay had lapsed) · `other_hold` (not the order's hold) ·
   * `not_held` (the intent was captured, yet this order's hold holds nothing now).
   */
  why?: UnmatchedWhy;
  /** Further holds the order could not take, after the first (at most `MAX_OTHER_HOLDS`). */
  otherHolds?: { holdId: string; why?: UnmatchedWhy }[];
}

export type UnmatchedWhy = 'order_cancelled' | 'other_hold' | 'not_held';
export const UNMATCHED_WHYS = ['order_cancelled', 'other_hold', 'not_held'] as const;
