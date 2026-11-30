// Payment recoveries as Ops read them (marketplace-orders.md §11, plan TD-07): a paid order
// whose stock had gone when its payment arrived (the system refunds it; Ops see it when it could
// not) and a payment an order cannot take (Ops look at it with Finance). In words, with what Ops
// may do. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { MARKETPLACE_STATUS } from './marketplace';
import { rupees } from './money';
import { age, moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type Recovery = Json<'/admin/seller-orders/recoveries'>['recoveries'][number];
export type RecoveryStatus = Recovery['status'];

export const RECOVERY_STATUS: Record<RecoveryStatus, { label: string; tone: Tone }> = {
  review: { label: 'Needs a person', tone: 'danger' },
  open: { label: 'System is refunding', tone: 'warning' },
  recovered: { label: 'Refund under way', tone: 'success' },
  closed: { label: 'Closed by Ops', tone: 'neutral' },
};

export const RECOVERY_STATUSES = Object.keys(RECOVERY_STATUS) as RecoveryStatus[];

export const isRecoveryStatus = (value: string): value is RecoveryStatus =>
  Object.hasOwn(RECOVERY_STATUS, value);

const WHY: Record<NonNullable<Recovery['why']>, string> = {
  order_cancelled: 'The order’s time to pay had lapsed, yet Payments reports its hold as held.',
  other_hold: 'Payments reports a hold as held that this order never asked for.',
  not_held: 'The payment was captured, yet this order’s hold holds nothing now.',
};

/** What happened, in a sentence. */
export function whatHappened(r: Recovery): string {
  if (r.kind === 'stock_short') {
    const lines = r.shortLines.map((l) => `line ${l.lineNo} (${l.quantity})`).join(', ');
    return `Paid after its stock hold lapsed, and the stock had gone${lines ? `: ${lines}` : ''}. The seller is not asked to accept it.`;
  }
  return r.why ? WHY[r.why] : 'Payments reports a hold this order cannot take.';
}

/** What Ops do about it now; null when there is nothing to do. */
export function nextStep(r: Recovery): string | null {
  if (r.status === 'open') {
    return 'Nothing yet: the system cancels the order and refunds it in full, and tries again if Payments is down.';
  }
  if (r.status !== 'review') return null;
  return r.kind === 'stock_short'
    ? 'The system could not cancel it. Cancel the order from its page (the customer is refunded in full); this closes by itself once the refund is under way. It cannot be closed by hand, and the seller cannot accept the order.'
    : 'Check the hold with Finance (a late or duplicate payment is refunded by Payments), then close this with what was done.';
}

/**
 * Only an unmatched payment in review is closed by hand, with a note. A short order's case is
 * never closed here: cancelling the order refunds its customer, and the case then closes itself
 * (core-api refuses to close one whose order is still paid).
 */
export const canClose = (r: Pick<Recovery, 'status' | 'kind'>): boolean =>
  r.status === 'review' && r.kind === 'payment_unmatched';

export interface RecoveryRow {
  orderId: string;
  kind: Recovery['kind'];
  seller: string;
  what: string;
  next: string | null;
  status: { label: string; tone: Tone };
  orderStatus: string;
  amount: string;
  tries: string;
  waiting: string;
  opened: string;
  hold: string | null;
  /** Further holds the order could not take, after the first. */
  otherHolds: string[];
  note: string | null;
  closable: boolean;
}

export function recoveryRow(r: Recovery, now: Date): RecoveryRow {
  return {
    orderId: r.orderId,
    kind: r.kind,
    seller: r.sellerName,
    what: whatHappened(r),
    next: nextStep(r),
    status: RECOVERY_STATUS[r.status],
    orderStatus: MARKETPLACE_STATUS[r.orderStatus].label,
    amount: rupees(r.amountPaise),
    tries:
      r.attempts === 0
        ? 'Not tried yet'
        : `${r.attempts} ${r.attempts === 1 ? 'try' : 'tries'}${r.lastError ? `, last: ${r.lastError}` : ''}`,
    waiting: r.resolvedAt ? '' : age(r.openedAt, now),
    opened: moment(r.openedAt),
    hold: r.holdId,
    otherHolds: r.otherHolds.map((h) => h.holdId),
    note: r.note,
    closable: canClose(r),
  };
}
