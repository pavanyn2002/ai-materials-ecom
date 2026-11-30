// AMC plan rules (docs/design/amc-plans.md §3, §5): the plan's and the subscription's machines,
// each visit's share of the yearly price (A1), the visits' due dates and windows (A3), renewal,
// and what a plan's money comes to (A4). Dates are IST calendar dates as `YYYY-MM-DD`. Pure.
import { stateMachine } from '@platform/kernel';
import { pct, platformFee, type FeeRule } from '../pricing';
import type { QuickJobStatus } from '@platform/contracts/statuses';
import { addDays, warrantyEnd } from './rules';

export const PLAN_STATUSES = ['draft', 'active', 'archived'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const AMC_STATUSES = ['pending_payment', 'active', 'lapsed', 'cancelled', 'ended'] as const;
export type AmcStatus = (typeof AMC_STATUSES)[number];

export const CANCELLED_BY = ['customer', 'staff'] as const;
export type CancelledBy = (typeof CANCELLED_BY)[number];

/** §2: a draft is published once, and an active plan is archived (no new purchases). */
export const AMC_PLAN = stateMachine<PlanStatus>('amc_plan', {
  draft: ['active', 'archived'],
  active: ['archived'],
  archived: [],
});

/** §3, audited as `aftersales.amc.<state>`. */
export const AMC_SUBSCRIPTION = stateMachine<AmcStatus>('amc_subscription', {
  pending_payment: ['active', 'lapsed'],
  active: ['cancelled', 'ended'],
  lapsed: [],
  cancelled: [],
  ended: [],
});

/** §2: visits a year, 1–12; Payments' 20 shares a payment bound it from above. */
export const MIN_VISITS = 1;
export const MAX_VISITS = 12;
/** Q1: a plan runs 12 months from its first day ("visits a year"). */
export const PLAN_MONTHS = 12;
/** §2: every visit's taxable share is at least ₹1 (`taxable_paise` ≥ 100 × visits). */
export const MIN_VISIT_TAXABLE = 100n;
export const MAX_NAME = 80;
export const MAX_SUMMARY = 500;
/** The sweep's batch, as the warranty sweep's. */
export const AMC_SWEEP_BATCH = 100;

/** One visit's part of the plan's price: its hold (A2) and, at release, its invoice (Q8). */
export interface VisitShare {
  visitNo: number;
  taxablePaise: bigint;
  gstPaise: bigint;
  feePaise: bigint;
  feeGstPaise: bigint;
  /** What its hold takes: taxable, GST, the platform fee and the fee's GST. */
  sharePaise: bigint;
}

/**
 * §5 (A1): q = ⌊T / N⌋; visits 1 … N−1 take q, visit N takes T − (N−1)·q. Each visit's GST is
 * Pricing's half-up percentage of its own taxable value, and its platform fee is quick jobs'
 * rule on it (Q5) with the fee's GST; so the shares add up to what the customer pays.
 */
export function visitShares(
  taxablePaise: bigint,
  visits: number,
  sacRateBps: bigint,
  fee: FeeRule | undefined,
  feeGstBps: bigint,
): VisitShare[] {
  if (!Number.isInteger(visits) || visits < MIN_VISITS || visits > MAX_VISITS) {
    throw new Error(`visits out of range: ${visits}`);
  }
  if (taxablePaise < MIN_VISIT_TAXABLE * BigInt(visits)) {
    throw new Error(`taxable value below ₹1 a visit: ${taxablePaise}`);
  }
  const n = BigInt(visits);
  const q = taxablePaise / n;
  return Array.from({ length: visits }, (_, i) => {
    const taxable = i === visits - 1 ? taxablePaise - (n - 1n) * q : q;
    const gstPaise = pct(taxable, sacRateBps);
    const { feePaise, feeGstPaise } = platformFee(fee, taxable, feeGstBps);
    return {
      visitNo: i + 1,
      taxablePaise: taxable,
      gstPaise,
      feePaise,
      feeGstPaise,
      sharePaise: taxable + gstPaise + feePaise + feeGstPaise,
    };
  });
}

/** What the customer pays for the plan: the visits' shares together (A1). */
export const paidOf = (shares: readonly { sharePaise: bigint }[]): bigint =>
  shares.reduce((sum, s) => sum + s.sharePaise, 0n);

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `date` moved by whole months; a day the month lacks becomes its last day (31 Jan → 28 Feb). */
export function addMonths(date: string, months: number): string {
  const m = DATE.exec(date);
  if (!m) throw new Error(`not a date: ${date}`);
  const index = Number(m[1]) * 12 + (Number(m[2]) - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(Number(m[3]), last))}`;
}

/** §5: visit k is due `startsOn` + ⌊(k−1)·12 / N⌋ months; the first on the plan's first day. */
export function dueDates(startsOn: string, visits: number): string[] {
  return Array.from({ length: visits }, (_, i) =>
    addMonths(startsOn, Math.floor((i * PLAN_MONTHS) / visits)),
  );
}

/** A3: a visit may be given a time from Scheduling's horizon before it is due, never earlier
 * than the plan's first day. */
export const opensOn = (dueOn: string, startsOn: string, horizonDays: number): string => {
  const from = addDays(dueOn, -horizonDays);
  return from < startsOn ? startsOn : from;
};

/** Q1: the plan's last day, 12 months on less a day (the warranty's rule, W2). */
export const planEnd = (startsOn: string): string => warrantyEnd(startsOn, PLAN_MONTHS);

/** Q7: a plan is renewed from `days` before its last day to `days` after it. */
export const renewable = (endsOn: string, today: string, days: number): boolean =>
  addDays(endsOn, -days) <= today && today <= addDays(endsOn, days);

/** Q7: the renewal starts the day after the plan ends, or today when that has passed. */
export const renewalStart = (endsOn: string, today: string): string => {
  const next = addDays(endsOn, 1);
  return next < today ? today : next;
};

/**
 * Q7: how many renewal reminders are due by `today`: the first `firstDays` before the end, the
 * second `lastDays` before it (whichever lead is longer goes first).
 */
export function remindersDue(
  endsOn: string,
  today: string,
  firstDays: number,
  lastDays: number,
): 0 | 1 | 2 {
  const [early, late] = firstDays >= lastDays ? [firstDays, lastDays] : [lastDays, firstDays];
  if (addDays(endsOn, -late) <= today) return 2;
  if (addDays(endsOn, -early) <= today) return 1;
  return 0;
}

/** A visit's job as the plan reads its money: the share, and how its hold ended (A4). */
export interface VisitMoney {
  status: QuickJobStatus;
  amountPaise: bigint;
  feePaise: bigint;
  feeGstPaise: bigint;
  splitRefundPaise: bigint | null;
  splitRefundedAt: Date | null;
}

export const shareOf = (v: Pick<VisitMoney, 'amountPaise' | 'feePaise' | 'feeGstPaise'>) =>
  v.amountPaise + v.feePaise + v.feeGstPaise;

/**
 * A4: what left the plan's holds for vendors and what went back to source. A released visit
 * released its share less any split refund (dispute-settlement.md); a refunded one, its share.
 * Once every visit is settled, released + refunded = paid.
 */
export function moneyOf(visits: readonly VisitMoney[]): { released: bigint; refunded: bigint } {
  let released = 0n;
  let refunded = 0n;
  for (const v of visits) {
    if (v.status === 'released') {
      const split = v.splitRefundedAt ? (v.splitRefundPaise ?? 0n) : 0n;
      released += shareOf(v) - split;
      refunded += split;
    } else if (v.status === 'refunded') {
      refunded += shareOf(v);
    }
  }
  return { released, refunded };
}

/** A visit's job has ended: its hold was released or refunded, or never paid. */
export const SETTLED_VISIT = ['released', 'refunded', 'cancelled'] as const;
