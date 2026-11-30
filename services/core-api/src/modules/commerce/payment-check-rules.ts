// The reconciliation check of one seller order (docs/design/payment-visibility.md Y4, Y5, Y7;
// plan TD-12): what Commerce says of the order's money against what Payments' hold, refunds
// and payouts say, each disagreement with the time it began. Pure: unit-tested.
import { balanceMismatch, type BalanceStatus } from './deposit-rules';
import type { HoldFact, PayoutFact } from './payment-status-rules';

export const FINDING_CODES = [
  'capture_missing',
  'release_missed',
  'release_overdue',
  'payout_failed',
  'payout_waiting',
  'refund_failed',
  'refund_overdue',
  'refund_missed',
  'dispute_missing',
  'dispute_stale',
  // material-bank-transfer.md T12 (TD-13): a payment Payments returned (a transfer's excess, a
  // short, late or second payment) whose refund the aggregator failed: the money sits with {Brand}.
  'payment_return_failed',
  // partial-payments.md D6 (TD-16): Payments' hold and Commerce's balance disagree: a balance
  // paid at Payments still shown as owed, one shown as paid the hold lacks, or a hold above the
  // order's price.
  'balance_unapplied',
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

/** A disagreement: its code, when it began (or was first seen), and the record it is about. */
export interface Finding {
  code: FindingCode;
  since: Date;
  ref: string | null;
}

/**
 * As kept on the order's check (JSON): ISO times. `since` is when the disagreement began (shown
 * with its age); `firstSeen` when a check first found it, which the grace counts from (Y5).
 */
export interface StoredFinding {
  code: FindingCode;
  since: string;
  firstSeen: string;
  ref: string | null;
}

/** A return or credit as the check reads it. */
export interface CheckReturn {
  id: string;
  kind: string;
  status: string;
  refundPaise: bigint;
  refundFailureCode: string | null;
  /** Payments' refund of its current attempt (TD-12 review); null for a return before 0186. */
  refundId: string | null;
}

export interface CheckFacts {
  now: Date;
  order: {
    id: string;
    status: string;
    releaseAt: Date | null;
  };
  /** The checkout was paid (Commerce heard the capture). */
  paid: boolean;
  /** A claim holds the money (the order is `claimed`). */
  claimLive: boolean;
  returns: readonly CheckReturn[];
  hold: HoldFact;
  payouts: readonly PayoutFact[];
  waits: { releaseHours: number; payoutHours: number; refundDays: number };
  /** partial-payments.md (TD-16): the order's balance, when it was placed with a deposit. */
  balance?:
    | {
        status: BalanceStatus;
        /** Still owed: nothing is released meanwhile, by design (P-I3). */
        owed: boolean;
        /** The order's hold when fully paid. */
        fullPaise: bigint;
        balancePaise: bigint;
      }
    | undefined;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Asked and not settled at the aggregator. */
const REFUND_ASKED = ['awaiting_approval', 'requested', 'instructed'];
/** A return or credit whose money must wait under its dispute (before its refund is asked). */
const RETURN_DISPUTING = ['requested', 'picked_up', 'received'];
/** Every state in which a customer's return or credit is live (receiving.ts's RETURN_HOLDING). */
const RETURN_LIVE = ['requested', 'picked_up', 'received', 'refunding', 'replacing'];
const isReturn = (r: CheckReturn) => r.kind === 'return' || r.kind === 'shortfall';

/** The latest refund of the hold's own money, by when it was asked. */
function latestHoldRefund(hold: HoldFact) {
  return [...hold.refunds]
    .filter((r) => r.kind === 'hold')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
}

/**
 * The refund of a return's current attempt: by its id, recorded when it was asked; for a return
 * asked before 0186 (no id), the latest refund of the hold for its amount.
 */
export function attemptRefund(ret: CheckReturn, hold: HoldFact) {
  if (ret.refundId) return hold.refunds.find((r) => r.id === ret.refundId);
  const latest = latestHoldRefund(hold);
  return latest && latest.amountPaise === ret.refundPaise ? latest : undefined;
}

/**
 * Y7: a return Commerce still has `refunding` whose current attempt's refund Payments failed:
 * TD-11's failure handling, as the lost event would have done, for that refund only.
 */
export function stuckRefund(
  returns: readonly CheckReturn[],
  hold: HoldFact,
): { ret: CheckReturn; refundId: string; failureCode: string } | null {
  for (const ret of returns) {
    if (!isReturn(ret) || ret.status !== 'refunding') continue;
    const refund = attemptRefund(ret, hold);
    if (refund?.status === 'failed') {
      return { ret, refundId: refund.id, failureCode: refund.failureCode ?? 'FAILED' };
    }
  }
  return null;
}

/** Y4: every disagreement found now. `since` is when it began, or now when that is unknown. */
export function findingsOf(f: CheckFacts): Finding[] {
  const { now, order, hold } = f;
  const out: Finding[] = [];
  const add = (code: FindingCode, since: Date | null, ref: string | null) =>
    out.push({ code, since: since ?? now, ref });

  if (f.paid && (hold.status === 'requested' || hold.status === 'void')) {
    add('capture_missing', null, hold.id);
  }
  const released = hold.status === 'releasing' || hold.status === 'released';
  // A paid-out return (TD-11 R7): the release is known and the order waits as it is; Y8's
  // recovery and TD-11's `refund_failed` exception have it (review 3).
  const paidOut = f.returns.some((r) => r.refundFailureCode === 'PAID_OUT');
  if (released && order.status !== 'released' && !paidOut) {
    add('release_missed', hold.releasedAt, hold.id);
  }

  const returnLive = f.returns.some((r) => isReturn(r) && RETURN_LIVE.includes(r.status));
  if (
    order.status === 'delivered' &&
    order.releaseAt &&
    now.getTime() > order.releaseAt.getTime() + f.waits.releaseHours * HOUR_MS &&
    hold.status === 'held' &&
    hold.disputes.length === 0 &&
    !f.claimLive &&
    !returnLive &&
    // TD-16: a release waits for the order's balance (P-I3); Ops hear of it as `balance_overdue`.
    !f.balance?.owed
  ) {
    add('release_overdue', order.releaseAt, hold.id);
  }
  if (f.balance && balanceMismatch({ ...f.balance, hold }) !== null) {
    add('balance_unapplied', null, hold.id);
  }

  for (const p of f.payouts) {
    if (p.status === 'failed') add('payout_failed', p.instructedAt ?? p.createdAt, p.id);
    else if (
      p.status !== 'settled' &&
      p.createdAt &&
      now.getTime() > p.createdAt.getTime() + f.waits.payoutHours * HOUR_MS
    ) {
      add('payout_waiting', p.createdAt, p.id);
    }
  }

  const latest = latestHoldRefund(hold);
  const refunding = f.returns.filter((r) => isReturn(r) && r.status === 'refunding');
  for (const ret of refunding) {
    const refund = attemptRefund(ret, hold);
    if (refund?.status === 'failed') add('refund_failed', refund.createdAt, refund.id);
    if (refund?.status === 'completed') add('refund_missed', refund.completedAt, ret.id);
  }
  if (order.status === 'refunding' && latest?.status === 'failed') {
    add('refund_failed', latest.createdAt, latest.id);
  }
  for (const r of hold.refunds) {
    if (
      REFUND_ASKED.includes(r.status) &&
      now.getTime() > r.createdAt.getTime() + f.waits.refundDays * DAY_MS
    ) {
      add('refund_overdue', r.createdAt, r.id);
    }
  }
  if (order.status === 'refunding' && hold.status === 'refunded') {
    add('refund_missed', latest?.completedAt ?? null, order.id);
  }
  for (const r of hold.refunds) {
    if (r.kind === 'excess_payment' && r.status === 'failed') {
      add('payment_return_failed', r.createdAt, r.id);
    }
  }

  const disputing =
    f.claimLive || f.returns.some((r) => isReturn(r) && RETURN_DISPUTING.includes(r.status));
  // A paid-out return cannot dispute a released hold: TD-11's own exception has it (R7).
  if (hold.status === 'held' && hold.disputes.length === 0 && disputing && !paidOut) {
    add('dispute_missing', null, order.id);
  }
  const own = hold.disputes.find((d) => d.ref === order.id);
  if (own && order.status === 'delivered' && !f.claimLive && !returnLive) {
    add('dispute_stale', own.openedAt, order.id);
  }
  return out;
}

const keyOf = (f: { code: string; ref: string | null }) => `${f.code}|${f.ref ?? ''}`;

/**
 * Y5: what was found now, each keeping from the order's last check the earliest time it began
 * and when it was first seen (`at` for one found now for the first time); one gone is dropped,
 * so found again later it is seen afresh.
 */
export function carryForward(
  previous: readonly StoredFinding[],
  now: readonly Finding[],
  at: Date,
) {
  const before = new Map(previous.map((p) => [keyOf(p), p]));
  return now.map((f): StoredFinding => {
    const known = before.get(keyOf(f));
    const began =
      known && Date.parse(known.since) < f.since.getTime() ? new Date(known.since) : f.since;
    return {
      code: f.code,
      since: began.toISOString(),
      firstSeen: known?.firstSeen ?? at.toISOString(),
      ref: f.ref,
    };
  });
}

/**
 * Y5: the findings seen for longer than the grace (from when a check first found them, never
 * from when they began, which may be days earlier): Ops' exception opens for them.
 */
export function matured(findings: readonly StoredFinding[], now: Date, graceMinutes: number) {
  return findings.filter((f) => now.getTime() - Date.parse(f.firstSeen) >= graceMinutes * 60_000);
}

/** When the counted findings were first seen: the exception's `since`, so one seen anew recurs. */
export const firstSeenOf = (findings: readonly StoredFinding[]) =>
  new Date(Math.min(...findings.map((f) => Date.parse(f.firstSeen))));

/** The exception's note: the codes and the records they name, no person's data. */
export function findingsNote(findings: readonly StoredFinding[]): string {
  const parts = findings.map((f) => (f.ref ? `${f.code} (${f.ref})` : f.code));
  return `Payments and the order disagree: ${parts.join(', ')}.`.slice(0, 500);
}
