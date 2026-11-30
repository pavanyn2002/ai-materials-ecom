// Delay terms' arithmetic (docs/design/delay-terms.md D3, D4, D6, D7): the days accepted hold-ups
// excuse, the due date they move the agreed date to, the whole weeks late and the credit with its
// bounds, the credit's parts over the handover's contract money, and the slip alert's step. Pure.
import { scaleParts, type HoldParts } from './split';
import { isRealDate, shiftDate } from './schedule-calendar';

const DAY_MS = 86_400_000;
/** D3: the longest single hold-up, in calendar days. */
export const HOLDUP_MAX_DAYS = 180;
export const HOLDUP_KINDS = ['customer', 'work_ban'] as const;
export type HoldupKind = (typeof HOLDUP_KINDS)[number];
export const HOLDUP_STATUSES = [
  'claimed',
  'accepted',
  'disputed',
  'upheld',
  'rejected',
  'withdrawn',
] as const;
export type HoldupStatus = (typeof HOLDUP_STATUSES)[number];
/** D3: only these move the due date. */
export const COUNTED: readonly HoldupStatus[] = ['accepted', 'upheld'];
export const TERM_STATUSES = ['proposed', 'agreed', 'declined', 'withdrawn'] as const;
export type TermStatus = (typeof TERM_STATUSES)[number];
export const CREDIT_STATUSES = [
  'none',
  'recorded',
  'refunding',
  'refunded',
  'refund_failed',
] as const;
export type CreditStatus = (typeof CREDIT_STATUSES)[number];

/** Calendar days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export interface DayRange {
  fromOn: string;
  toOn: string;
}

/** D3: a hold-up's own days are sound: real dates, in order, not past today, not too long. */
export function holdupProblem(range: DayRange, today: string): string | null {
  if (!isRealDate(range.fromOn) || !isRealDate(range.toOn)) return 'Use real calendar dates.';
  if (range.toOn < range.fromOn) return 'The last day comes before the first.';
  if (range.toOn > today) return 'Log a hold-up once its days have passed.';
  if (daysBetween(range.fromOn, range.toOn) + 1 > HOLDUP_MAX_DAYS) {
    return `One hold-up covers at most ${HOLDUP_MAX_DAYS} days; log a longer one in parts.`;
  }
  return null;
}

/** D4: the distinct calendar days of the ranges on or before `upTo`. */
export function excusedDays(ranges: readonly DayRange[], upTo: string): number {
  const clipped = ranges
    .map((r) => ({ fromOn: r.fromOn, toOn: r.toOn < upTo ? r.toOn : upTo }))
    .filter((r) => r.fromOn <= r.toOn)
    .sort((a, b) => (a.fromOn < b.fromOn ? -1 : a.fromOn > b.fromOn ? 1 : 0));
  let total = 0;
  let end: string | null = null; // the last day already counted
  for (const r of clipped) {
    const start = end !== null && r.fromOn <= end ? shiftDate(end, 1) : r.fromOn;
    if (start > r.toOn) continue;
    total += daysBetween(start, r.toOn) + 1;
    end = r.toOn;
  }
  return total;
}

export interface TermBounds {
  maxWeeklyBps: number;
  maxCapBps: number;
}

export interface TermInput {
  agreedOn: string;
  weeklyBps: number;
  capBps: number;
}

/** D2: a proposal within the deployment's bounds; the date today or later. */
export function termProblem(term: TermInput, bounds: TermBounds, today: string): string | null {
  if (!isRealDate(term.agreedOn)) return 'Use a real calendar date.';
  if (term.agreedOn < today) return 'The agreed completion date cannot be in the past.';
  if (!Number.isInteger(term.weeklyBps) || term.weeklyBps < 1) {
    return 'The credit a week must be more than nothing.';
  }
  if (term.weeklyBps > bounds.maxWeeklyBps) {
    return `The credit a week is at most ${bounds.maxWeeklyBps / 100}% of the contract.`;
  }
  if (!Number.isInteger(term.capBps) || term.capBps < term.weeklyBps) {
    return 'The cap must be at least one week’s credit.';
  }
  if (term.capBps > bounds.maxCapBps) {
    return `The cap is at most ${bounds.maxCapBps / 100}% of the contract.`;
  }
  return null;
}

export interface CreditInput extends TermInput {
  /** The handover's completion day (or the forecast finish, for "what it would earn"). */
  completedOn: string;
  excusedDays: number;
  /** The contract's value (taxable value and GST). */
  valuePaise: bigint;
  /** D4: the most the handover's hold can give back (its contract money less one paisa). */
  limitPaise: bigint;
}

export interface Credit {
  dueOn: string;
  lateDays: number;
  weeks: number;
  creditPaise: bigint;
}

const share = (value: bigint, bps: number) => (value * BigInt(bps)) / 10_000n;

/** D4: the due date, the days and whole weeks late, and the credit within its bounds. */
export function delayCredit(input: CreditInput): Credit {
  const dueOn = shiftDate(input.agreedOn, Math.max(0, input.excusedDays));
  const lateDays = Math.max(0, daysBetween(dueOn, input.completedOn));
  const weeks = Math.floor(lateDays / 7);
  let credit = BigInt(weeks) * share(input.valuePaise, input.weeklyBps);
  const cap = share(input.valuePaise, input.capBps);
  if (credit > cap) credit = cap;
  if (credit > input.limitPaise) credit = input.limitPaise;
  if (credit < 0n) credit = 0n;
  return { dueOn, lateDays, weeks, creditPaise: credit };
}

/** D4: what the handover's hold can give back: its contract money less a credit in it, less 1p. */
export function creditLimit(handover: {
  taxablePaise: bigint;
  gstPaise: bigint;
  creditPaise: bigint;
}): bigint {
  const limit = handover.taxablePaise + handover.gstPaise - handover.creditPaise - 1n;
  return limit > 0n ? limit : 0n;
}

/** D6: the credit's share of the handover's taxable value and GST; the fee stays whole. */
export function creditParts(parts: HoldParts, creditPaise: bigint): HoldParts {
  if (creditPaise <= 0n) return { taxablePaise: 0n, gstPaise: 0n, feePaise: 0n, feeGstPaise: 0n };
  return scaleParts(
    { taxablePaise: parts.taxablePaise, gstPaise: parts.gstPaise, feePaise: 0n, feeGstPaise: 0n },
    creditPaise,
  );
}

/** D5, D6: the parts a hold's release is priced on once the credit went back from it. */
export function lessCredit(parts: HoldParts, creditPaise: bigint): HoldParts {
  const credit = creditParts(parts, creditPaise);
  return {
    taxablePaise: parts.taxablePaise - credit.taxablePaise,
    gstPaise: parts.gstPaise - credit.gstPaise,
    feePaise: parts.feePaise,
    feeGstPaise: parts.feeGstPaise,
  };
}

/**
 * D7: whether this slip is alerted, and the step kept after it. Alerted at the threshold and at
 * each further threshold; below it, the step resets so a later slip is alerted again.
 */
export function slipAlert(
  alertedSlip: number,
  slipDays: number | null,
  threshold: number,
): { alert: boolean; alertedSlip: number } {
  if (slipDays === null || slipDays < threshold) return { alert: false, alertedSlip: 0 };
  const step = Math.floor(slipDays / threshold) * threshold;
  if (step > alertedSlip) return { alert: true, alertedSlip: step };
  return { alert: false, alertedSlip };
}
