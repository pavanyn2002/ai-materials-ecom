// The supplier's account (docs/design/supplier-statements.md S1 to S7; plan TD-18): what
// {Brand} keeps for a supplier's marketplace orders, as dated entries each naming the record it
// comes from. Pure: the entries of one order from Payments' facts, a period's statement from
// entries, and what the closing balance is made of. The service reads and writes the rows.
import { AppError, istDate } from '@platform/kernel';
import type { HoldRefundFact, HoldStatus, PayoutFact } from './payment-status-rules';

/** S1: `sale` adds to what is kept for the supplier; every other kind takes from it. */
export const ENTRY_KINDS = [
  'sale',
  'refund',
  'freight',
  'commission',
  'tds',
  'tcs',
  'withholding',
  'payout',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** An entry before it is stored: signed, never zero. */
export interface DraftEntry {
  kind: EntryKind;
  amountPaise: bigint;
  occurredAt: Date;
  /** The record it comes from: a hold, a refund, a payout, or `<hold>:<head>`. */
  ref: string;
}

/** One order's money as Payments has it. */
/** One payment into a hold: a deposit order's balance arrives as a top-up (TD-16). */
export interface HoldPaymentFact {
  intentId: string;
  kind: 'first' | 'top_up';
  amountPaise: bigint;
  capturedAt: Date | null;
}

export interface AccountFacts {
  holdId: string;
  /** When Commerce heard the order was paid: the sale's date. */
  paidAt: Date | null;
  hold: {
    status: HoldStatus;
    amountPaise: bigint;
    refunds: readonly HoldRefundFact[];
    /**
     * The payments that funded the hold (partial-payments.md D11): the first and each top-up.
     * Absent where the reader does not say; the whole hold is then one sale.
     */
    payments?: readonly HoldPaymentFact[] | undefined;
  };
  /** What the hold was released with and its payouts; null while it is not released. */
  released: {
    breakdown: Readonly<Record<string, string>>;
    releasedAt: Date;
    payouts: readonly PayoutFact[];
  } | null;
}

const PAISE = /^(0|[1-9]\d{0,17})$/;
const paiseOf = (value: unknown): bigint =>
  typeof value === 'string' && PAISE.test(value) ? BigInt(value) : 0n;
const sum = (values: readonly bigint[]) => values.reduce((acc, v) => acc + v, 0n);

/** The heads TDS and TCS already are (Payments' ECOM_TDS and GST_TCS). */
const OWN_HEADS: readonly string[] = ['ECOM_TDS', 'GST_TCS'];

/** A breakdown's list kept as JSON text (its heads, its labour levies); [] when absent or broken. */
function listOf(text: string | undefined): Record<string, unknown>[] {
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
      : [];
  } catch {
    return [];
  }
}

/** What a release took from the hold before the supplier's payout, by kind (S1). */
export function releaseDeductions(
  holdId: string,
  breakdown: Readonly<Record<string, string>>,
): { kind: EntryKind; amountPaise: bigint; ref: string }[] {
  const b = breakdown;
  const out: { kind: EntryKind; amountPaise: bigint; ref: string }[] = [
    {
      kind: 'freight',
      amountPaise: paiseOf(b.platformFeePaise) + paiseOf(b.platformFeeGstPaise),
      ref: holdId,
    },
    {
      kind: 'commission',
      amountPaise: paiseOf(b.commissionPaise) + paiseOf(b.commissionGstPaise),
      ref: holdId,
    },
    { kind: 'tds', amountPaise: paiseOf(b.tdsPaise), ref: holdId },
    {
      kind: 'tcs',
      amountPaise: paiseOf(b.tcsCgstPaise) + paiseOf(b.tcsSgstPaise) + paiseOf(b.tcsIgstPaise),
      ref: holdId,
    },
  ];
  const heads = new Map<string, bigint>();
  for (const w of listOf(b.withholdings)) {
    const head = typeof w.head === 'string' ? w.head : '';
    if (!head || OWN_HEADS.includes(head)) continue;
    heads.set(head, (heads.get(head) ?? 0n) + paiseOf(w.amountPaise));
  }
  // A labour levy the supplier bears comes off its money; one the platform bears does not.
  for (const l of listOf(b.labourLevies)) {
    const head = typeof l.head === 'string' ? l.head : '';
    if (!head || l.bearer !== 'vendor') continue;
    heads.set(head, (heads.get(head) ?? 0n) + paiseOf(l.amountPaise));
  }
  for (const [head, amountPaise] of heads) {
    out.push({ kind: 'withholding', amountPaise, ref: `${holdId}:${head}`.slice(0, 200) });
  }
  return out.filter((d) => d.amountPaise > 0n);
}

/** A refund of the hold's own money that Payments completed (I3). */
const completed = (r: HoldRefundFact) =>
  r.kind === 'hold' && r.status === 'completed' && r.completedAt !== null;

/**
 * The sale, one entry per payment that funded the hold. A deposit order's hold grows when its
 * balance is paid, and a posted entry is never changed, so the first payment keeps the hold's key
 * with the hold less its top-ups, and each captured top-up is a sale of its own on its day.
 */
function salesOf(f: AccountFacts, paidAt: Date): DraftEntry[] {
  const topUps = (f.hold.payments ?? []).filter(
    (p) => p.kind === 'top_up' && p.capturedAt !== null && p.amountPaise > 0n,
  );
  const first = f.hold.amountPaise - sum(topUps.map((p) => p.amountPaise));
  // Top-ups that do not fit inside the hold cannot be told apart: the hold is one sale.
  if (first <= 0n) {
    return [{ kind: 'sale', amountPaise: f.hold.amountPaise, occurredAt: paidAt, ref: f.holdId }];
  }
  return [
    { kind: 'sale', amountPaise: first, occurredAt: paidAt, ref: f.holdId },
    ...topUps.map((p) => ({
      kind: 'sale' as const,
      amountPaise: p.amountPaise,
      occurredAt: p.capturedAt!,
      ref: p.intentId,
    })),
  ];
}

/** S1, I3: every final fact of the order as an entry. The same facts give the same entries. */
export function entriesOf(f: AccountFacts): DraftEntry[] {
  const captured = f.hold.status !== 'requested' && f.hold.status !== 'void';
  if (!captured || !f.paidAt || f.hold.amountPaise <= 0n) return [];
  const out: DraftEntry[] = salesOf(f, f.paidAt);
  for (const r of f.hold.refunds.filter(completed)) {
    const amount = r.amountPaise + r.contributionPaise;
    if (amount > 0n) {
      out.push({ kind: 'refund', amountPaise: -amount, occurredAt: r.completedAt!, ref: r.id });
    }
  }
  if (f.released) {
    for (const d of releaseDeductions(f.holdId, f.released.breakdown)) {
      out.push({
        kind: d.kind,
        amountPaise: -d.amountPaise,
        occurredAt: f.released.releasedAt,
        ref: d.ref,
      });
    }
    for (const p of f.released.payouts) {
      if (p.status !== 'settled' || !p.settledAt || p.amountPaise <= 0n) continue;
      out.push({ kind: 'payout', amountPaise: -p.amountPaise, occurredAt: p.settledAt, ref: p.id });
    }
  }
  return out;
}

export interface OrderPosting {
  entries: DraftEntry[];
  releasedAt: Date | null;
  /** Nothing more can happen: refunded whole or voided, or released with every payout settled. */
  closed: boolean;
  /**
   * S5: a release's payouts (whatever their state) less what its breakdown leaves the supplier:
   * 0 when they agree, or before release.
   */
  mismatchPaise: bigint;
}

/** S2: what posting an order writes, and whether it is done with. */
export function postingOf(f: AccountFacts): OrderPosting {
  const entries = entriesOf(f);
  const refunds = f.hold.refunds.filter((r) => r.kind === 'hold');
  const inFlight = refunds.some(
    (r) => r.status !== 'completed' && r.status !== 'failed' && r.status !== 'rejected',
  );
  if (!f.released) {
    const gone =
      f.hold.status === 'void' ||
      (f.hold.status === 'refunded' &&
        !inFlight &&
        entries.length > 0 &&
        sum(entries.map((e) => e.amountPaise)) === 0n);
    return { entries, releasedAt: null, closed: gone, mismatchPaise: 0n };
  }
  const refunded = sum(refunds.filter(completed).map((r) => r.amountPaise + r.contributionPaise));
  const deducted = sum(releaseDeductions(f.holdId, f.released.breakdown).map((d) => d.amountPaise));
  const due = f.hold.amountPaise - refunded - deducted;
  const paid = sum(f.released.payouts.map((p) => p.amountPaise));
  const settled =
    f.released.payouts.length > 0 && f.released.payouts.every((p) => p.status === 'settled');
  return {
    entries,
    releasedAt: f.released.releasedAt,
    // An order released with nothing left to pay is done too.
    closed: !inFlight && (settled || (f.released.payouts.length === 0 && due === 0n)),
    // Payments makes a release's payouts with it; none listed is nothing to compare.
    mismatchPaise: f.released.payouts.length === 0 ? 0n : paid - due,
  };
}

// ---------------------------------------------------------------------------------------------
// The period (S3)

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
const validDay = (day: string) =>
  DAY.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && istDate(istStart(day)) === day;

export interface StatementPeriod {
  /** The first and last IST day, both inside the period. */
  from: string;
  to: string;
  /** The instants it begins at and ends before. */
  start: Date;
  end: Date;
}

const invalid = (message: string) => new AppError('PERIOD_INVALID', 422, message);

/**
 * S3: an IST month, or whole IST days from `from` to `to` (at most `maxDays`); the current month
 * when nothing is given.
 */
export function statementPeriod(
  input: { month?: string | undefined; from?: string | undefined; to?: string | undefined },
  today: string,
  maxDays: number,
): StatementPeriod {
  if (input.month !== undefined && (input.from !== undefined || input.to !== undefined)) {
    throw invalid('Give a month, or the first and last day, not both.');
  }
  if (input.from !== undefined || input.to !== undefined) {
    const { from, to } = input;
    if (!from || !to || !validDay(from) || !validDay(to)) {
      throw invalid('Give the first and last day as YYYY-MM-DD.');
    }
    if (from > to) throw invalid('The period starts after it ends.');
    const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
    if (days > maxDays) throw invalid(`Choose at most ${maxDays} days.`);
    return { from, to, start: istStart(from), end: new Date(istStart(to).getTime() + DAY_MS) };
  }
  const month = input.month ?? today.slice(0, 7);
  if (!MONTH.test(month)) throw invalid('Give the month as YYYY-MM.');
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const from = `${month}-01`;
  const last = new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10);
  return {
    from,
    to: last,
    start: istStart(from),
    end: new Date(istStart(last).getTime() + DAY_MS),
  };
}

// ---------------------------------------------------------------------------------------------
// The statement (S3, S4)

export type KindTotals = Record<EntryKind, bigint>;

export const emptyTotals = (): KindTotals => ({
  sale: 0n,
  refund: 0n,
  freight: 0n,
  commission: 0n,
  tds: 0n,
  tcs: 0n,
  withholding: 0n,
  payout: 0n,
});

export interface Movement {
  kind: EntryKind;
  amountPaise: bigint;
}

export interface Reconciled {
  openingPaise: bigint;
  /** Each kind's signed total in the period. */
  totals: KindTotals;
  closingPaise: bigint;
}

/** I2: opening + the period's entries = closing. */
export function reconcile(openingPaise: bigint, movements: readonly Movement[]): Reconciled {
  const totals = emptyTotals();
  for (const m of movements) totals[m.kind] += m.amountPaise;
  return {
    openingPaise,
    totals,
    closingPaise: openingPaise + sum(Object.values(totals)),
  };
}

/** An order's balance at the period's end, and where it stood then. */
export interface OrderBalance {
  orderId: string;
  balancePaise: bigint;
  releasedAt: Date | null;
  closedAt: Date | null;
}

export interface ClosingParts {
  heldPaise: bigint;
  awaitingPayoutPaise: bigint;
  unexplainedPaise: bigint;
  /** The orders whose balance nothing explains (S5 `unexplained_balance`). */
  unexplained: { orderId: string; amountPaise: bigint }[];
}

/**
 * S4: the closing balance by what each order's money was doing at the end: held (not released by
 * then), waiting for a payout (released by then), or unexplained (closed by then with a balance).
 * The three add up to the closing balance (I2).
 */
export function closingParts(balances: readonly OrderBalance[], end: Date): ClosingParts {
  const parts: ClosingParts = {
    heldPaise: 0n,
    awaitingPayoutPaise: 0n,
    unexplainedPaise: 0n,
    unexplained: [],
  };
  for (const b of balances) {
    if (b.balancePaise === 0n) continue;
    if (b.closedAt && b.closedAt < end) {
      parts.unexplainedPaise += b.balancePaise;
      parts.unexplained.push({ orderId: b.orderId, amountPaise: b.balancePaise });
    } else if (b.releasedAt && b.releasedAt < end) {
      parts.awaitingPayoutPaise += b.balancePaise;
    } else {
      parts.heldPaise += b.balancePaise;
    }
  }
  return parts;
}

// ---------------------------------------------------------------------------------------------
// Totals across refunds (S6)

export interface RefundTotalsFacts {
  orderStatus: string;
  /** The hold's amount: what a cancelled order refunded whole returns. */
  holdPaise: bigint;
  /** Finished returns' and claims' refunds, each with {Brand}'s share returned with it. */
  finished: readonly { refundPaise: bigint; contributionPaise: bigint }[];
  /** A return is being refunded, or waits to be asked again. */
  returnInFlight: boolean;
  refunds: readonly HoldRefundFact[];
}

/**
 * S6: what Commerce counts as refunded against what Payments completed, on one basis (the buyer's
 * money and {Brand}'s share); null while anything is in flight, when nothing is compared.
 */
export function refundTotals(
  f: RefundTotalsFacts,
): { commercePaise: bigint; paymentsPaise: bigint } | null {
  const own = f.refunds.filter((r) => r.kind === 'hold');
  const inFlight = own.some(
    (r) => r.status !== 'completed' && r.status !== 'failed' && r.status !== 'rejected',
  );
  // A cancelled order's money is the checkout's own business (a lapse, a late transfer returned).
  if (f.orderStatus === 'cancelled' || f.orderStatus === 'pending_payment') return null;
  if (inFlight || f.returnInFlight || f.orderStatus === 'refunding') return null;
  const paymentsPaise = sum(own.filter(completed).map((r) => r.amountPaise + r.contributionPaise));
  const commercePaise =
    f.orderStatus === 'refunded'
      ? f.holdPaise
      : sum(f.finished.map((x) => x.refundPaise + x.contributionPaise));
  return { commercePaise, paymentsPaise };
}

// ---------------------------------------------------------------------------------------------
// What the supplier owes back (S7)

export interface RecoveryFact {
  amountPaise: bigint;
  status: 'open' | 'recovered' | 'waived';
  openedAt: Date;
  decidedAt: Date | null;
}

export interface OwedBack {
  openingPaise: bigint;
  raisedPaise: bigint;
  recoveredPaise: bigint;
  waivedPaise: bigint;
  closingPaise: bigint;
}

/** S7: recoveries open at the start, raised and decided in the period, and open at its end. */
export function owedBack(rows: readonly RecoveryFact[], start: Date, end: Date): OwedBack {
  const out: OwedBack = {
    openingPaise: 0n,
    raisedPaise: 0n,
    recoveredPaise: 0n,
    waivedPaise: 0n,
    closingPaise: 0n,
  };
  for (const r of rows) {
    if (r.openedAt >= end) continue;
    const decidedBeforeStart = r.decidedAt !== null && r.decidedAt < start;
    const decidedInside = r.decidedAt !== null && r.decidedAt >= start && r.decidedAt < end;
    if (r.openedAt < start) {
      if (!decidedBeforeStart) out.openingPaise += r.amountPaise;
    } else out.raisedPaise += r.amountPaise;
    if (decidedInside) {
      if (r.status === 'recovered') out.recoveredPaise += r.amountPaise;
      else if (r.status === 'waived') out.waivedPaise += r.amountPaise;
    }
  }
  out.closingPaise = out.openingPaise + out.raisedPaise - out.recoveredPaise - out.waivedPaise;
  return out;
}
