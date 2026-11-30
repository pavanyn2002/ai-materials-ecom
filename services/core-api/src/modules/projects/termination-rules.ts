// A cancelled project's termination statement (milestones.md §3b, TP-07): per milestone, what its
// hold took in, released to the vendor, refunded to the customer, still has a refund on its way and
// still holds. Every figure is read from Payments' hold as its ledger has it; nothing here prices,
// decides or moves money. Pure: unit-tested.
import type { HoldLedger } from '../payments-client';
import type { MilestoneStatus } from './schema';

/** Who cancelled: the customer, one staff member, or two (an approved cancel request, §3a). */
export const TERMINATION_CAUSES = ['customer', 'staff', 'approved'] as const;
export type TerminationCause = (typeof TERMINATION_CAUSES)[number];

/** A milestone as the statement reads it from Projects. */
export interface StatementMilestone {
  id: string;
  position: number;
  title: string;
  kind: 'work' | 'handover';
  amountPaise: bigint;
  status: MilestoneStatus;
  holdId: string | null;
}

/** One milestone's money, in paise. `fundedPaise` = released + refunded + pending + held. */
export interface StatementLine {
  milestoneId: string;
  position: number;
  title: string;
  kind: 'work' | 'handover';
  /** What the contract set for the milestone. */
  amountPaise: bigint;
  status: MilestoneStatus;
  /** What its hold took in (with any platform fee on top, Q2); zero when it was never paid. */
  fundedPaise: bigint;
  releasedPaise: bigint;
  refundedPaise: bigint;
  /** Refunds asked for and not yet completed, and a cancel's refund not yet asked for. */
  refundPendingPaise: bigint;
  /** Still held: a release on its way, or money waiting for Finance. */
  heldPaise: bigint;
  /**
   * Of `fundedPaise`, {Brand}'s inspection credit (inspection-fees.md IF5): the customer paid in
   * the rest, and a refund returns this part to {Brand}, counted in the refund figures.
   */
  creditPaise: bigint;
  /** Money may still move on this line: the statement is not final while any line is open. */
  open: boolean;
}

export type StatementTotals = Pick<
  StatementLine,
  'fundedPaise' | 'releasedPaise' | 'refundedPaise' | 'refundPendingPaise' | 'heldPaise'
>;

/** Holds that took no money: an intent never paid, or one that lapsed. */
const UNPAID: readonly HoldLedger['status'][] = ['requested', 'void'];
/** Holds whose money went out to the vendor, or is going (Payments committed to it). */
const RELEASED: readonly HoldLedger['status'][] = ['releasing', 'released'];
/** Holds that can move no more money. */
const SETTLED: readonly HoldLedger['status'][] = ['released', 'refunded', 'void'];

/** A milestone's line from its hold as Payments reports it (null: it never had a hold). */
export function statementLine(m: StatementMilestone, hold: HoldLedger | null): StatementLine {
  const base = {
    milestoneId: m.id,
    position: m.position,
    title: m.title,
    kind: m.kind,
    amountPaise: m.amountPaise,
    status: m.status,
  };
  if (!hold || UNPAID.includes(hold.status)) {
    return {
      ...base,
      fundedPaise: 0n,
      releasedPaise: 0n,
      refundedPaise: 0n,
      refundPendingPaise: 0n,
      heldPaise: 0n,
      creditPaise: 0n,
      // An unpaid intent may still be paid until it lapses (Finance's then, as unmatched).
      open: hold?.status === 'requested',
    };
  }
  const fundedPaise = hold.amountPaise;
  // Payments reserves a refund on the hold when it is asked for; a release takes what is left.
  const releasedPaise = RELEASED.includes(hold.status) ? fundedPaise - hold.refundedPaise : 0n;
  const inFlight = hold.refundedPaise - hold.refundsCompletedPaise;
  const remaining = fundedPaise - hold.refundedPaise - releasedPaise;
  // A cancel marks the milestone `refunding` before Payments hears of it (SVC-23): what it still
  // holds then is a refund on its way, not money held.
  const refundComing = m.status === 'refunding';
  return {
    ...base,
    fundedPaise,
    releasedPaise,
    refundedPaise: hold.refundsCompletedPaise,
    refundPendingPaise: inFlight + (refundComing ? remaining : 0n),
    heldPaise: refundComing ? 0n : remaining,
    creditPaise: hold.contributionPaise,
    open: !SETTLED.includes(hold.status) || inFlight !== 0n,
  };
}

export function statementTotals(lines: readonly StatementLine[]): StatementTotals {
  const sum = (pick: (l: StatementLine) => bigint) => lines.reduce((s, l) => s + pick(l), 0n);
  return {
    fundedPaise: sum((l) => l.fundedPaise),
    releasedPaise: sum((l) => l.releasedPaise),
    refundedPaise: sum((l) => l.refundedPaise),
    refundPendingPaise: sum((l) => l.refundPendingPaise),
    heldPaise: sum((l) => l.heldPaise),
  };
}

/** Final once no line can move money: then the statement is kept and never computed again. */
export const isFinal = (lines: readonly StatementLine[]): boolean => lines.every((l) => !l.open);

/** A line as it is kept and served: amounts as paise strings. */
export interface StatementLineWire {
  milestoneId: string;
  position: number;
  title: string;
  kind: 'work' | 'handover';
  amountPaise: string;
  status: MilestoneStatus;
  fundedPaise: string;
  releasedPaise: string;
  refundedPaise: string;
  refundPendingPaise: string;
  heldPaise: string;
  /** {Brand}'s inspection credit in what was paid in (IF5); absent without one. */
  creditPaise?: string;
}

/**
 * The statement as it is kept (once final) and served: what the PDF is printed from, so a kept
 * statement prints the same whenever its PDF is asked for. Holds no free text of the customer's
 * (the cancel reason stays the project's, which erasure reaches).
 */
export interface StatementWire {
  format: 1;
  final: boolean;
  /** When it was read from Payments. */
  asOf: string;
  /** The brand in force when the contract ended (S4). */
  brand: string;
  contractId: string;
  contractVersion: number;
  contractValuePaise: string;
  parties: { customer: string; vendor: string; site: string };
  cause: TerminationCause;
  terminatedAt: string;
  lines: StatementLineWire[];
  totals: { [K in keyof StatementTotals]: string };
}

const wireLine = (l: StatementLine): StatementLineWire => ({
  milestoneId: l.milestoneId,
  position: l.position,
  title: l.title,
  kind: l.kind,
  amountPaise: String(l.amountPaise),
  status: l.status,
  fundedPaise: String(l.fundedPaise),
  releasedPaise: String(l.releasedPaise),
  refundedPaise: String(l.refundedPaise),
  refundPendingPaise: String(l.refundPendingPaise),
  heldPaise: String(l.heldPaise),
  ...(l.creditPaise > 0n ? { creditPaise: String(l.creditPaise) } : {}),
});

/** The statement in its kept and served form, from the lines read now. */
export function statementWire(
  head: Omit<StatementWire, 'format' | 'final' | 'lines' | 'totals'>,
  lines: readonly StatementLine[],
): StatementWire {
  const totals = statementTotals(lines);
  return {
    format: 1,
    ...head,
    final: isFinal(lines),
    lines: [...lines].sort((a, b) => a.position - b.position).map(wireLine),
    totals: {
      fundedPaise: String(totals.fundedPaise),
      releasedPaise: String(totals.releasedPaise),
      refundedPaise: String(totals.refundedPaise),
      refundPendingPaise: String(totals.refundPendingPaise),
      heldPaise: String(totals.heldPaise),
    },
  };
}
