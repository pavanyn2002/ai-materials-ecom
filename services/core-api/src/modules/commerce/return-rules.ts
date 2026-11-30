// Returns in parts, shortfall credits and the supplier's answer (docs/design/returns.md; plan
// TD-11). Pure rules: what of each order line may still be returned or credited, a part's refund
// priced on the quantity refunded so far (so a line refunded in parts adds up to exactly what was
// paid for it), and refunds of several returns merged per line for the release and the GST
// credit. Nothing here reads or writes.
import { AppError } from '@platform/kernel';
import { keepsNothing } from './checkout-rules';
import type { LineReceived } from './receiving-rules';
import {
  contributionOf,
  refundLines,
  type ClaimLine,
  type OrderLine,
  type RefundLine,
} from './rules';

/** Who authorised a return's pickup: the platform's policy, the supplier, Ops, or the deadline. */
export const RETURN_AUTHORISED_AS = ['policy', 'supplier', 'ops', 'silence'] as const;
export type ReturnAuthorisedAs = (typeof RETURN_AUTHORISED_AS)[number];

/** The supplier's answer to a return it was asked to authorise. */
export const SUPPLIER_RETURN_RESPONSES = ['accept', 'refuse'] as const;
export type SupplierReturnResponse = (typeof SUPPLIER_RETURN_RESPONSES)[number];

/** The closed rest's credit the sweep opens by itself (R2): its marker in `authorised_by`. */
export const CLOSED_REST_CREDIT = 'system:closed_rest';

/** Ops' decision on a return the supplier refused or did not answer. */
export const OPS_RETURN_DECISIONS = ['authorise', 'reject'] as const;
export type OpsReturnDecision = (typeof OPS_RETURN_DECISIONS)[number];

/** A line of the supplier's inspection of goods come back: what can be sold again. */
export interface InspectedLine {
  lineNo: number;
  /** Fit to sell again; restocked only when the supplier says so. */
  resaleable: number;
  /** Damaged or not resaleable: never restocked. */
  damaged: number;
}

/** A return of the order as the rules weigh it (any kind, any state). */
export interface ReturnHistory {
  kind: string;
  status: string;
  outcome: string;
  lines: readonly ClaimLine[];
}

/** What of one order line may still come back or be credited (R1, R2). */
export interface ReturnableLine {
  lineNo: number;
  ordered: number;
  /** At the site: counted at receipt less held for inspection, or all delivered without one. */
  atSite: number;
  /** Never arrived: closed unsent by the seller, or short at receipt. */
  missing: number;
  /** In customers' returns not withdrawn (a replacement settled no longer counts). */
  returned: number;
  /** In shortfall credits not withdrawn. */
  credited: number;
  /** In the order's claim (open or decided for a refund). */
  claimed: number;
  /** Refunded or being refunded by returns, credits and the claim: the pricing's `before`. */
  refunded: number;
  /** May still be returned with a pickup. */
  returnable: number;
  /** May still be credited without one. */
  creditable: number;
}

const sum = (rows: readonly { lineNo: number; quantity: number }[], lineNo: number) =>
  rows.filter((r) => r.lineNo === lineNo).reduce((acc, r) => acc + r.quantity, 0);

const live = (r: ReturnHistory) => r.status !== 'withdrawn';
/** A replacement that arrived took nothing away: the goods are back at the site. */
const holdsGoods = (r: ReturnHistory) =>
  live(r) && !(r.outcome === 'replace' && ['replaced', 'settled'].includes(r.status));
const refunds = (r: ReturnHistory) => live(r) && r.outcome === 'refund';

/**
 * R1, R2: per line, what is at the site and what never came, less what returns, credits and the
 * claim already took. Without a receipt for a line (an order received the old way) everything not
 * closed counts as delivered; with one, what was counted less what is held. Samples never return.
 */
export function returnableLines(
  lines: readonly OrderLine[],
  totals: readonly LineReceived[] | undefined,
  history: readonly ReturnHistory[],
  claimed: readonly ClaimLine[] = [],
): ReturnableLine[] {
  const customers = history.filter((r) => r.kind === 'return');
  const credits = history.filter((r) => r.kind === 'shortfall');
  return lines.map((line) => {
    const t = totals?.find((x) => x.lineNo === line.lineNo);
    const notShipped = Math.min(line.quantity, Math.max(0, t?.notShipped ?? 0));
    const recorded = t !== undefined && (t.counted > 0 || t.short > 0);
    const atSite = line.sample
      ? 0
      : Math.min(
          line.quantity - notShipped,
          recorded ? Math.max(0, t.counted - t.held) : line.quantity - notShipped,
        );
    const missing = line.sample
      ? 0
      : Math.min(line.quantity, notShipped + (recorded ? Math.max(0, t.short) : 0));
    const returned = customers
      .filter(holdsGoods)
      .reduce((acc, r) => acc + sum(r.lines, line.lineNo), 0);
    const credited = credits.filter(live).reduce((acc, r) => acc + sum(r.lines, line.lineNo), 0);
    const inClaim = sum(claimed, line.lineNo);
    const refunded =
      history
        .filter((r) => r.kind !== 'warranty' && refunds(r))
        .reduce((acc, r) => acc + sum(r.lines, line.lineNo), 0) + inClaim;
    const left = Math.max(0, line.quantity - refunded);
    return {
      lineNo: line.lineNo,
      ordered: line.quantity,
      atSite,
      missing,
      returned,
      credited,
      claimed: inClaim,
      refunded,
      returnable: Math.max(0, Math.min(atSite - returned - inClaim, left)),
      creditable: Math.max(0, Math.min(missing - credited, left)),
    };
  });
}

/**
 * R2 (review M2): credits close the order's shortage only when every unit that never arrived was
 * credited and nothing at the site came damaged, was rejected or is still held: TD-10 opens the
 * same shortage for those, and a credit of other lines must not free the money owed for them.
 */
export function shortageCredited(
  lines: readonly ReturnableLine[],
  totals: readonly LineReceived[] | undefined,
): boolean {
  return (
    lines.every((l) => l.credited >= l.missing) &&
    (totals ?? []).every((t) => t.damaged <= 0 && t.rejected <= 0 && t.held <= 0)
  );
}

/**
 * R2, R8 (review L2): of a line's credited units, those of the units closed unsent. The closed
 * rest's credit (the sweep's) is of closed units; any other credit (the buyer's or Ops') is of
 * units short at receipt first, then of closed ones; never more than were closed.
 */
export function closedCredited(units: {
  notShipped: number;
  short: number;
  credited: number;
  closedRestCredited: number;
}): number {
  const closedRest = Math.max(0, units.closedRestCredited);
  const other = Math.max(0, units.credited - closedRest);
  const closed = closedRest + Math.max(0, other - Math.max(0, units.short));
  return Math.min(Math.max(0, units.notShipped), closed);
}

/**
 * R1, R2: each asked line within what may still come back (`return`) or be credited
 * (`shortfall`); one entry per line, whole units. Refused with 422 `RETURN_QUANTITY_INVALID`.
 */
export function assertReturnable(
  kind: 'return' | 'shortfall',
  asked: readonly ClaimLine[],
  returnable: readonly ReturnableLine[],
): void {
  const seen = new Set<number>();
  if (asked.length === 0) {
    throw new AppError('RETURN_QUANTITY_INVALID', 422, 'Name at least one line and quantity.');
  }
  for (const line of asked) {
    const found = returnable.find((r) => r.lineNo === line.lineNo);
    const room = found ? (kind === 'return' ? found.returnable : found.creditable) : 0;
    if (
      !found ||
      seen.has(line.lineNo) ||
      !Number.isInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > room
    ) {
      throw new AppError(
        'RETURN_QUANTITY_INVALID',
        422,
        room > 0
          ? `Line ${line.lineNo}: ${kind === 'return' ? 'return' : 'credit'} 1 to ${room}.`
          : `Nothing of line ${line.lineNo} can be ${kind === 'return' ? 'returned' : 'credited'} now.`,
      );
    }
    seen.add(line.lineNo);
  }
}

/** A line's refund value from nothing up to `n` units, as the order priced it; null for none. */
function upTo(line: OrderLine, n: number, interstate: boolean): RefundLine | null {
  if (n <= 0) return null;
  return refundLines([line], [{ lineNo: line.lineNo, quantity: n }], interstate)[0]!;
}

const minus = (a: string | undefined, b: string | undefined) => BigInt(a ?? '0') - BigInt(b ?? '0');

/** `upper` less `lower`, field by field: the part between two cumulative quantities. */
function between(upper: RefundLine, lower: RefundLine | null): RefundLine {
  if (!lower) return upper;
  const part: RefundLine = {
    lineNo: upper.lineNo,
    quantity: upper.quantity - lower.quantity,
    taxablePaise: String(minus(upper.taxablePaise, lower.taxablePaise)),
    gstPaise: String(minus(upper.gstPaise, lower.gstPaise)),
    totalPaise: String(minus(upper.totalPaise, lower.totalPaise)),
  };
  if (upper.levies?.length) {
    part.levies = upper.levies.map((l) => ({
      code: l.code,
      amountPaise: String(
        minus(l.amountPaise, lower.levies?.find((x) => x.code === l.code)?.amountPaise),
      ),
    }));
    part.levyPaise = String(minus(upper.levyPaise, lower.levyPaise));
  }
  const discount = minus(upper.discountPaise, lower.discountPaise);
  if (discount > 0n) {
    part.discountPaise = String(discount);
    if (upper.promotionShares) {
      const shares = Object.entries(upper.promotionShares)
        .map(([id, v]) => [id, minus(v, lower.promotionShares?.[id])] as const)
        .filter(([, v]) => v > 0n);
      if (shares.length > 0) {
        part.promotionShares = Object.fromEntries(shares.map(([id, v]) => [id, String(v)]));
      }
    }
  }
  return part;
}

/**
 * C6 in parts: each asked line priced as the value of everything refunded so far with it, less
 * the value of what was refunded before it. A line refunded in any number of parts so adds up to
 * exactly its paid value (taxable, GST, levies, {Brand}'s share), never a paisa more; with
 * nothing before, it is the existing price of the part (`refundLines`).
 */
export function partRefundLines(
  lines: readonly OrderLine[],
  asked: readonly ClaimLine[],
  interstate: boolean,
  before: readonly ClaimLine[] = [],
): RefundLine[] {
  const seen = new Set<number>();
  return asked.map((claim) => {
    const line = lines.find((l) => l.lineNo === claim.lineNo);
    if (!line || seen.has(claim.lineNo)) {
      throw new AppError('CLAIM_LINES_INVALID', 422, `No line ${claim.lineNo} to refund.`);
    }
    seen.add(claim.lineNo);
    const earlier = sum(before, line.lineNo);
    const left = line.quantity - earlier;
    if (!Number.isInteger(claim.quantity) || claim.quantity < 1 || claim.quantity > left) {
      throw new AppError(
        'CLAIM_LINES_INVALID',
        422,
        `Line ${claim.lineNo} has ${left}; claim 1 to ${left}.`,
      );
    }
    return between(
      upTo(line, earlier + claim.quantity, interstate)!,
      upTo(line, earlier, interstate),
    );
  });
}

/** Several refunds' lines as one per order line, summed: what the release and credit notes see. */
export function mergeRefundLines(lists: readonly (readonly RefundLine[])[]): RefundLine[] {
  const byLine = new Map<number, RefundLine>();
  for (const line of lists.flat()) {
    const seen = byLine.get(line.lineNo);
    if (!seen) {
      byLine.set(line.lineNo, {
        ...line,
        ...(line.levies ? { levies: line.levies.map((l) => ({ ...l })) } : {}),
        ...(line.promotionShares ? { promotionShares: { ...line.promotionShares } } : {}),
      });
      continue;
    }
    const add = (a: string | undefined, b: string | undefined) =>
      String(BigInt(a ?? '0') + BigInt(b ?? '0'));
    const merged: RefundLine = {
      ...seen,
      quantity: seen.quantity + line.quantity,
      taxablePaise: add(seen.taxablePaise, line.taxablePaise),
      gstPaise: add(seen.gstPaise, line.gstPaise),
      totalPaise: add(seen.totalPaise, line.totalPaise),
    };
    if (seen.levies || line.levies) {
      const codes = new Set([...(seen.levies ?? []), ...(line.levies ?? [])].map((l) => l.code));
      merged.levies = [...codes].map((code) => ({
        code,
        amountPaise: add(
          seen.levies?.find((l) => l.code === code)?.amountPaise,
          line.levies?.find((l) => l.code === code)?.amountPaise,
        ),
      }));
      merged.levyPaise = add(seen.levyPaise, line.levyPaise);
    }
    if (seen.discountPaise || line.discountPaise) {
      merged.discountPaise = add(seen.discountPaise, line.discountPaise);
    }
    if (seen.promotionShares || line.promotionShares) {
      const ids = new Set([
        ...Object.keys(seen.promotionShares ?? {}),
        ...Object.keys(line.promotionShares ?? {}),
      ]);
      merged.promotionShares = Object.fromEntries(
        [...ids].map((id) => [id, add(seen.promotionShares?.[id], line.promotionShares?.[id])]),
      );
    }
    byLine.set(line.lineNo, merged);
  }
  return [...byLine.values()].sort((a, b) => a.lineNo - b.lineNo);
}

/** What issued debit notes added to a line (gst-documents.md D2). */
export interface DebitedLine {
  lineNo: number;
  taxablePaise: bigint;
  gstPaise: bigint;
}

/** The increase's share of the first `n` of a line's `of` units: whole paise, all of it at `of`. */
export const shareUpTo = (added: bigint, n: number, of: number): bigint =>
  of <= 0 || n <= 0 ? 0n : n >= of ? added : (added * BigInt(n)) / BigInt(of);

/**
 * M4 (FG-05's leftover): parts of lines priced at the order's price, each with its share of what
 * debit notes added to its line, pro rata to the units and counted on the units taken so far, so
 * a line taken in any number of parts carries exactly the whole increase and never a paisa more.
 */
export function withDebitShares(
  parts: readonly RefundLine[],
  lines: readonly OrderLine[],
  debited: readonly DebitedLine[],
  before: readonly ClaimLine[] = [],
): RefundLine[] {
  return parts.map((part) => {
    const added = debited.find((d) => d.lineNo === part.lineNo);
    const line = lines.find((l) => l.lineNo === part.lineNo);
    if (!added || !line) return part;
    const earlier = sum(before, part.lineNo);
    const taxable =
      shareUpTo(added.taxablePaise, earlier + part.quantity, line.quantity) -
      shareUpTo(added.taxablePaise, earlier, line.quantity);
    const gst =
      shareUpTo(added.gstPaise, earlier + part.quantity, line.quantity) -
      shareUpTo(added.gstPaise, earlier, line.quantity);
    if (taxable === 0n && gst === 0n) return part;
    return {
      ...part,
      taxablePaise: String(BigInt(part.taxablePaise) + taxable),
      gstPaise: String(BigInt(part.gstPaise) + gst),
      totalPaise: String(BigInt(part.totalPaise) + taxable + gst),
    };
  });
}

/**
 * M8, Q6 in parts: a return's (or credit's) refund priced after what was refunded before: the
 * lines in parts, plus the freight with its GST only when, with this one, nothing of the order is
 * kept; {Brand}'s share back to it, the rest to the customer.
 */
export function returnRefundAfter(
  order: {
    lines: readonly OrderLine[];
    interstate: boolean;
    freightPaise: bigint;
    freightGstPaise: bigint;
  },
  returned: readonly ClaimLine[],
  before: readonly ClaimLine[] = [],
  /**
   * FG-12 (money-edges.md M4): what issued debit notes added to each line; the returned units
   * carry their share of it, so a return after an increase refunds the price the buyer paid.
   */
  debited: readonly DebitedLine[] = [],
) {
  const lines = withDebitShares(
    partRefundLines(order.lines, returned, order.interstate, before),
    order.lines,
    debited,
    before,
  );
  const goodsPaise = lines.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
  const taken = order.lines.map((l) => ({
    lineNo: l.lineNo,
    quantity: sum(before, l.lineNo) + sum(returned, l.lineNo),
  }));
  const nothingKept = keepsNothing(order.lines, taken);
  const freightPaise = nothingKept ? order.freightPaise + order.freightGstPaise : 0n;
  const contributionPaise = contributionOf(lines);
  return {
    lines,
    goodsPaise,
    freightPaise,
    refundPaise: goodsPaise + freightPaise - contributionPaise,
    contributionPaise,
    keepsNothing: nothingKept,
  };
}

/** What returns and credits refunded or are refunding, per line: the pricing's `before`. */
export function refundedBefore(
  history: readonly ReturnHistory[],
  claimed: readonly ClaimLine[] = [],
): ClaimLine[] {
  const out = new Map<number, number>();
  const add = (l: ClaimLine) => out.set(l.lineNo, (out.get(l.lineNo) ?? 0) + l.quantity);
  for (const r of history) if (r.kind !== 'warranty' && refunds(r)) r.lines.forEach(add);
  claimed.forEach(add);
  return [...out].map(([lineNo, quantity]) => ({ lineNo, quantity }));
}

/**
 * R6: an inspection names each returned line once, its resaleable and damaged units adding up to
 * what came back. Refused with 422 `INSPECTION_INVALID`.
 */
export function assertInspection(
  returned: readonly ClaimLine[],
  inspected: readonly InspectedLine[],
): void {
  const ok =
    inspected.length === returned.length &&
    new Set(inspected.map((l) => l.lineNo)).size === inspected.length &&
    inspected.every((l) => {
      const back = returned.find((r) => r.lineNo === l.lineNo);
      return (
        back !== undefined &&
        Number.isInteger(l.resaleable) &&
        Number.isInteger(l.damaged) &&
        l.resaleable >= 0 &&
        l.damaged >= 0 &&
        l.resaleable + l.damaged === back.quantity
      );
    });
  if (!ok) {
    throw new AppError(
      'INSPECTION_INVALID',
      422,
      'State each returned line once: resaleable and damaged units adding up to what came back.',
    );
  }
}

/** R3: when the supplier must answer a return asked at `at`. */
export const respondByOf = (at: Date, hours: number): Date =>
  new Date(at.getTime() + hours * 3_600_000);
