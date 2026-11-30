// The Pro subscription's pure rules (docs/design/pro-subscription.md §1–§3): when a business is Pro
// (P1), the price with its GST (P3), when a subscription starts, the machine and what each plan
// entitles. No clock or database here: the Clock's now is an argument.
import { Money, stateMachine } from '@platform/kernel';
import { TEAM_CAP } from './pro-settings';

export { TEAM_CAP };

const DAY_MS = 86_400_000;

/** §3: a business's subscription, audited as `network.pro.<state>`. */
export type ProStatus = 'trialing' | 'pending' | 'authorised' | 'active' | 'halted' | 'cancelled';

export const PRO_SUBSCRIPTION = stateMachine<ProStatus>('Pro subscription', {
  trialing: ['pending', 'cancelled'],
  pending: ['authorised', 'active', 'halted', 'cancelled'],
  authorised: ['active', 'halted', 'cancelled'],
  active: ['halted', 'cancelled'],
  halted: ['active', 'pending', 'cancelled'],
  cancelled: ['pending'],
});

/** The states a subscription is subscribed in: another is refused (`ALREADY_SUBSCRIBED`). */
export const SUBSCRIBED: readonly ProStatus[] = ['pending', 'authorised', 'active'];

export interface ProTimes {
  status: ProStatus;
  trialEndsAt: Date | null;
  paidThrough: Date | null;
}

/** Why a business is Pro now: its trial, what it paid, or the grace after either. */
export type ProBasis = 'trial' | 'paid' | 'grace';

/**
 * P1: Pro while the trial has not ended, or what was paid has not ended, or (a mandate that stands:
 * `authorised` or `active`) within `graceDays` after the later of them while the aggregator
 * retries. Compared with the Clock at every read.
 */
export function proBasis(row: ProTimes | null, now: Date, graceDays: number): ProBasis | null {
  if (!row) return null;
  const t = now.getTime();
  if (row.trialEndsAt && row.trialEndsAt.getTime() > t) return 'trial';
  if (row.paidThrough && row.paidThrough.getTime() > t) return 'paid';
  if (row.status !== 'authorised' && row.status !== 'active') return null;
  const last = Math.max(row.trialEndsAt?.getTime() ?? 0, row.paidThrough?.getTime() ?? 0);
  return last > 0 && last + graceDays * DAY_MS > t ? 'grace' : null;
}

export interface Price {
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

/** P3: the taxable monthly price and its GST half-up to the paisa; null while not on sale (0). */
export function priceOf(taxablePaise: bigint, gstRateBps: bigint): Price | null {
  if (taxablePaise <= 0n) return null;
  const gstPaise = Money.percentage(Money.ofPaise(taxablePaise), gstRateBps).amountPaise;
  return { taxablePaise, gstPaise, totalPaise: taxablePaise + gstPaise };
}

export const trialEndOf = (now: Date, days: number): Date =>
  new Date(now.getTime() + days * DAY_MS);

/** §3: a new subscription's first charge: the latest of now, the trial's end and what was paid. */
export function startAtOf(row: ProTimes | null, now: Date): Date {
  const times = [now.getTime(), row?.trialEndsAt?.getTime() ?? 0, row?.paidThrough?.getTime() ?? 0];
  return new Date(Math.max(...times));
}

/** A charge's period moves what was paid forward, never back (an older charge arriving late). */
export const paidThroughAfter = (current: Date | null, periodEnd: Date): Date =>
  current && current.getTime() > periodEnd.getTime() ? current : periodEnd;

export interface Entitlements {
  plan: 'free' | 'pro';
  /** Active members and live invitations together (pro-team.md T2). */
  seats: number;
  advancedTemplates: boolean;
  priority: boolean;
  bulkInvoicing: boolean;
}

/** D33: what each plan gives; seats between one and the team cap whatever the settings say. */
export function entitlementsOf(
  pro: boolean,
  seats: { freeSeats: number; proSeats: number },
): Entitlements {
  const count = Math.min(TEAM_CAP, Math.max(1, pro ? seats.proSeats : seats.freeSeats));
  return {
    plan: pro ? 'pro' : 'free',
    seats: count,
    advancedTemplates: pro,
    priority: pro,
    bulkInvoicing: pro,
  };
}
