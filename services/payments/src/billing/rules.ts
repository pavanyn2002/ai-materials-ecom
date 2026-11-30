// The Pro subscription's billing rules (docs/design/pro-subscription.md §2, §3, P3, P4): pure, so
// tested without a database. Amounts are integer paise; a rate is basis points.
import { Money, stateMachine } from '@platform/kernel';
import type { EntryInput } from '../ledger/journal';
import type { BillingPurpose, BillingStatus } from '../db/schema';

/** §3: Payments' subscription; an event that would move a final one changes nothing. */
export const BILLING_SUBSCRIPTION = stateMachine<BillingStatus>('subscription', {
  created: ['authenticated', 'active', 'halted', 'cancelled', 'completed'],
  authenticated: ['active', 'halted', 'cancelled', 'completed'],
  active: ['halted', 'cancelled', 'completed'],
  halted: ['active', 'cancelled', 'completed'],
  cancelled: [],
  completed: [],
});

/** Ten years of monthly charges: the aggregator needs a count; cancelling stops it sooner. */
export const TOTAL_CHARGES = 120;

/** GST on a taxable value at a rate, half-up to the paisa (Pricing's `pct`). */
export const taxAt = (taxablePaise: bigint, rateBps: number): bigint =>
  Money.percentage(Money.ofPaise(taxablePaise), BigInt(rateBps)).amountPaise;

export interface FrozenPrice {
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  totalPaise: bigint;
}

/**
 * A charge's taxable value and GST: the frozen split when the aggregator charged the frozen total,
 * else the GST taken back out of what was charged at the frozen rate, half-up (§7).
 */
export function splitCharge(
  amountPaise: bigint,
  price: FrozenPrice,
): { taxablePaise: bigint; gstPaise: bigint } {
  if (amountPaise === price.totalPaise) {
    return { taxablePaise: price.taxablePaise, gstPaise: price.gstPaise };
  }
  const rate = BigInt(price.gstRateBps);
  const base = 10_000n + rate;
  const gstPaise = (2n * amountPaise * rate + base) / (2n * base);
  return { taxablePaise: amountPaise - gstPaise, gstPaise };
}

const line = (account: string, amount: bigint, role: string, partyRef?: string) => ({
  account,
  amount: Money.ofPaise(amount),
  role,
  ...(partyRef ? { partyRef } : {}),
});

/**
 * P4: Dr own_funds_at_pa (what was charged) · Cr subscription_revenue[vendor] (taxable) · Cr
 * gst_output_fees_payable (GST). {Brand}'s own money from the start: no customer hold. Keyed by
 * the aggregator's payment, as a capture is.
 */
export function chargeEntry(input: {
  chargeId: string;
  /** Pro's plan or a project's fee (project-billing.md §2): the same accounts, its own words. */
  purpose?: BillingPurpose;
  partyRef: string;
  providerPaymentRef: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  createdBy: string;
}): EntryInput {
  return {
    idempotencyKey: `subscription_charge:${input.providerPaymentRef}`,
    kind: 'subscription_charge',
    source: { type: 'billing_charge', id: input.chargeId },
    description:
      input.purpose === 'project_fee'
        ? 'Project workspace fee charged to the vendor'
        : 'Pro subscription charged to the vendor',
    lines: [
      line('own_funds_at_pa', input.taxablePaise + input.gstPaise, 'charged'),
      line('subscription_revenue', -input.taxablePaise, 'revenue', input.partyRef),
      ...(input.gstPaise > 0n ? [line('gst_output_fees_payable', -input.gstPaise, 'gst')] : []),
    ],
    createdBy: input.createdBy,
  };
}

/**
 * project-billing.md B1: after a subscription's `count`th charge, whether it reached its most
 * charges (`complete`: no more are asked for) or went past them (`over`: a break for Finance).
 */
export function chargesAgainstCap(count: number, maxCharges: number): 'more' | 'complete' | 'over' {
  if (count > maxCharges) return 'over';
  return count === maxCharges ? 'complete' : 'more';
}

/** The IST month `YYYY-MM` as [start, end) instants. */
export function istMonth(month: string): { from: Date; to: Date } {
  const [year, m] = month.split('-').map(Number) as [number, number];
  const offset = 330 * 60_000;
  return {
    from: new Date(Date.UTC(year, m - 1, 1) - offset),
    to: new Date(Date.UTC(year, m, 1) - offset),
  };
}
