// Per-project billing's rules (docs/design/project-billing.md §1, §3; TV-03): the level a workspace
// may take, its fee and terms (B2), the machine, pauses (B5), the cap (B1) and how Payments'
// events fold into a billing (B4). Pure: amounts are integer paise, rates basis points.
import { Money, stateMachine } from '@platform/kernel';
import type { WorkspaceSource } from './rules';

export const BILLING_LEVELS = ['standard', 'premium', 'directory'] as const;
export type BillingLevel = (typeof BILLING_LEVELS)[number];

export const BILLING_STATUSES = [
  'starting',
  'awaiting_mandate',
  'active',
  'halted',
  'paused',
  'closed',
] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

export const CLOSE_REASONS = ['completed', 'cancelled', 'capped'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

/** §3. A halted billing starts a new round; a paused one's next round is already asked for. */
export const PROJECT_BILLING = stateMachine<BillingStatus>('project billing', {
  starting: ['awaiting_mandate', 'closed'],
  awaiting_mandate: ['active', 'halted', 'paused', 'closed'],
  active: ['halted', 'paused', 'closed'],
  // A pause racing the bank's cancel of its own round: paused all the same.
  halted: ['starting', 'active', 'paused', 'closed'],
  paused: ['awaiting_mandate', 'active', 'halted', 'closed'],
  closed: [],
});

/** The settings a billing's terms are made from (§8), read at activation. */
export interface FeeSchedule {
  standardPaise: bigint;
  standardHighPaise: bigint;
  standardHighFromPaise: bigint;
  premiumPaise: bigint;
  directoryPaise: bigint;
  capMonths: number;
  pauseMaxDays: number;
  pauseMinDays: number;
  gstRateBps: number;
}

/** D3: a vendor's own client is standard or premium (its choice); a directory client, directory. */
export const levelsFor = (source: WorkspaceSource): BillingLevel[] =>
  source === 'directory' ? ['directory'] : ['standard', 'premium'];

const LAKH_PAISE = 10_000_000n;

/** D2: a budget band's floor, the contract's measure when no project quote was accepted. */
export const BUDGET_FLOOR_PAISE: Record<string, bigint> = {
  under_1l: 0n,
  '1l_3l': 1n * LAKH_PAISE,
  '3l_7l': 3n * LAKH_PAISE,
  '7l_15l': 7n * LAKH_PAISE,
  over_15l: 15n * LAKH_PAISE,
};

/** D2: the accepted quote's total, else the request's budget band's floor (never overcharging). */
export const contractValueOf = (acceptedTotalPaise: bigint | null, budgetBand: string): bigint =>
  acceptedTotalPaise ?? BUDGET_FLOOR_PAISE[budgetBand] ?? 0n;

/** §1: the monthly fee (taxable) of a level. */
export function feeOf(level: BillingLevel, contractPaise: bigint, s: FeeSchedule): bigint {
  if (level === 'directory') return s.directoryPaise;
  if (level === 'premium') return s.premiumPaise;
  return contractPaise >= s.standardHighFromPaise ? s.standardHighPaise : s.standardPaise;
}

/** GST on a taxable value at a rate, half-up to the paisa (as Payments checks it). */
export const gstOn = (taxablePaise: bigint, rateBps: number): bigint =>
  Money.percentage(Money.ofPaise(taxablePaise), BigInt(rateBps)).amountPaise;

/** B2: what the vendor accepts at activation, frozen on the billing. */
export interface Terms {
  level: BillingLevel;
  contractPaise: bigint;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  totalPaise: bigint;
  capMonths: number;
  /** B1: fee × cap months, taxable. */
  capPaise: bigint;
  pauseMaxDays: number;
  pauseMinDays: number;
}

export function termsOf(level: BillingLevel, contractPaise: bigint, s: FeeSchedule): Terms {
  const taxablePaise = feeOf(level, contractPaise, s);
  const gstPaise = gstOn(taxablePaise, s.gstRateBps);
  return {
    level,
    contractPaise,
    taxablePaise,
    gstRateBps: s.gstRateBps,
    gstPaise,
    totalPaise: taxablePaise + gstPaise,
    capMonths: s.capMonths,
    capPaise: taxablePaise * BigInt(s.capMonths),
    pauseMaxDays: s.pauseMaxDays,
    pauseMinDays: s.pauseMinDays,
  };
}

/** B2: the terms the vendor saw are the terms now; a code when they are not. */
export function termsProblem(
  offered: readonly Terms[],
  accepted: { level: string; expectedTotalPaise: bigint; expectedCapPaise: bigint },
): { code: 'BILLING_LEVEL_INVALID' | 'BILLING_TERMS_CHANGED' } | { terms: Terms } {
  const terms = offered.find((t) => t.level === accepted.level);
  if (!terms) return { code: 'BILLING_LEVEL_INVALID' };
  if (
    terms.totalPaise !== accepted.expectedTotalPaise ||
    terms.capPaise !== accepted.expectedCapPaise
  ) {
    return { code: 'BILLING_TERMS_CHANGED' };
  }
  return { terms };
}

/** B1: the charges left to ask the aggregator for. */
export const chargesLeft = (b: { capMonths: number; monthsCharged: number }): number =>
  Math.max(0, b.capMonths - b.monthsCharged);

/** B5: why a pause of `days` is refused now, or null. */
export function pauseProblem(
  b: { status: BillingStatus; pausedDays: number; pauseMaxDays: number; pauseMinDays: number },
  days: number,
): 'PAUSE_NOT_NOW' | 'PAUSE_TOO_SHORT' | 'PAUSE_ALLOWANCE_USED' | null {
  if (b.status !== 'active' && b.status !== 'awaiting_mandate') return 'PAUSE_NOT_NOW';
  if (!Number.isInteger(days) || days < b.pauseMinDays) return 'PAUSE_TOO_SHORT';
  if (b.pausedDays + days > b.pauseMaxDays) return 'PAUSE_ALLOWANCE_USED';
  return null;
}

/** The days of pause left. */
export const pauseLeft = (b: { pausedDays: number; pauseMaxDays: number }): number =>
  Math.max(0, b.pauseMaxDays - b.pausedDays);

const DAY_MS = 86_400_000;
export const pauseEnd = (now: Date, days: number): Date => new Date(now.getTime() + days * DAY_MS);

/** B4: Payments' idempotency key for a billing's round, a UUID (Payments takes UUID keys). */
export function roundKey(billingId: string, round: number, sha256Hex: (text: string) => string) {
  const hex = sha256Hex(`project-billing:${billingId}:${round}`);
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ---- How Payments' events fold into a billing (B1, B4) -----------------------------------------

/** What a billing's counts are, as the events leave them. */
export interface Ledgerish {
  status: BillingStatus;
  subscriptionId: string | null;
  capMonths: number;
  monthsCharged: number;
  chargedPaise: bigint;
  /** Payments' charge ids recorded. */
  charges: ReadonlySet<string>;
}

export type BillingEvent =
  | { type: 'authorised'; subscriptionId: string }
  | { type: 'charged'; subscriptionId: string; chargeId: string; amountPaise: bigint }
  | { type: 'halted'; subscriptionId: string }
  | { type: 'cancelled'; subscriptionId: string };

/**
 * One event's effect: a charge counts once whatever round it belongs to (the money arrived); the
 * round's own authorised, halted and cancelled move the state; another round's do nothing. The
 * cap's last charge closes it (`capped`).
 */
export function fold(b: Ledgerish, e: BillingEvent): Ledgerish & { closeReason?: CloseReason } {
  if (e.type === 'charged') {
    if (b.charges.has(e.chargeId)) return b;
    const monthsCharged = b.monthsCharged + 1;
    const next = {
      ...b,
      monthsCharged,
      chargedPaise: b.chargedPaise + e.amountPaise,
      charges: new Set([...b.charges, e.chargeId]),
    };
    if (b.status === 'closed') return next;
    if (monthsCharged >= b.capMonths) return { ...next, status: 'closed', closeReason: 'capped' };
    const own = e.subscriptionId === b.subscriptionId;
    return own && PROJECT_BILLING.can(b.status, 'active') ? { ...next, status: 'active' } : next;
  }
  if (e.subscriptionId !== b.subscriptionId || b.status === 'closed') return b;
  if (e.type === 'authorised') {
    // A paused billing's next round authorised: still paused until its first charge.
    if (b.status === 'paused') return b;
    return PROJECT_BILLING.can(b.status, 'active') ? { ...b, status: 'active' } : b;
  }
  // Halted, or cancelled by the bank (one asked for here is never the current round's, §3).
  return PROJECT_BILLING.can(b.status, 'halted') ? { ...b, status: 'halted' } : b;
}
