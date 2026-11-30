// Pure rules for FG-12's money edges in Commerce (docs/design/money-edges.md M1, M4): what of an
// order's accepted goods may be released in a part, how that part is priced, and a line's share of
// a debit note's increase when part of it is refunded or released. Property-tested.
import { AppError } from '@platform/kernel';
import { partRefundLines, withDebitShares, type DebitedLine } from './return-rules';
import {
  priceOrderRelease,
  type ClaimLine,
  type OrderBreakdown,
  type OrderLine,
  type RefundLine,
  type ReleaseFee,
  type SellerTaxFacts,
} from './rules';
import type { TaxParams } from '../pricing';

export { shareUpTo, withDebitShares, type DebitedLine } from './return-rules';

const sumOf = (lines: readonly ClaimLine[], lineNo: number) =>
  lines.filter((l) => l.lineNo === lineNo).reduce((acc, l) => acc + l.quantity, 0);

/**
 * M1: per line, the accepted units not yet released in a part and not refunded by a return (or on
 * their way back); lines with none are left out. Never negative.
 */
export function releasableUnits(
  accepted: readonly ClaimLine[],
  returned: readonly ClaimLine[],
  released: readonly ClaimLine[],
): ClaimLine[] {
  return accepted
    .map((a) => ({
      lineNo: a.lineNo,
      quantity: a.quantity - sumOf(returned, a.lineNo) - sumOf(released, a.lineNo),
    }))
    .filter((l) => l.quantity > 0);
}

/**
 * The refunded lines that leave exactly `part` of each order line (and nothing of a line the part
 * does not name), with what debit notes added: the order's release pricing then prices the part.
 */
function complementOf(
  lines: readonly OrderLine[],
  part: readonly RefundLine[],
  debited: readonly DebitedLine[],
): RefundLine[] {
  return lines.map((line) => {
    const p = part.find((x) => x.lineNo === line.lineNo);
    const d = debited.find((x) => x.lineNo === line.lineNo);
    const taxable =
      BigInt(line.taxablePaise) + (d?.taxablePaise ?? 0n) - BigInt(p?.taxablePaise ?? '0');
    const gst = BigInt(line.gstPaise) + (d?.gstPaise ?? 0n) - BigInt(p?.gstPaise ?? '0');
    const levies = (line.levies ?? []).map((l) => ({
      code: l.code,
      amountPaise: String(
        BigInt(l.amountPaise) -
          BigInt(p?.levies?.find((x) => x.code === l.code)?.amountPaise ?? '0'),
      ),
    }));
    const levyPaise = levies.reduce((acc, l) => acc + BigInt(l.amountPaise), 0n);
    return {
      lineNo: line.lineNo,
      quantity: line.quantity - (p?.quantity ?? 0),
      taxablePaise: String(taxable),
      gstPaise: String(gst),
      totalPaise: String(taxable + gst + levyPaise),
      ...(levies.length ? { levies, levyPaise: String(levyPaise) } : {}),
    };
  });
}

export interface PricedPart {
  /** The part's lines as released: priced as the order priced them, with debit notes' shares. */
  lines: RefundLine[];
  /** What the part takes out of the hold: its goods, and the freight when it carries it. */
  releasedPaise: bigint;
  breakdown: OrderBreakdown;
}

/**
 * M1: the accepted part of an order, priced for its release. Its lines are priced as a return of
 * the same units would be (C6 in parts: counted on everything taken from each line before, so
 * parts and refunds of a line add up to it exactly), with their share of issued debit notes; the
 * breakdown is the order's own release pricing over those lines alone (commission per line, TCS
 * and TDS on the part's taxable value). The first part carries the order's freight, the
 * platform's fee for a delivery already made.
 */
export function pricePartRelease(input: {
  lines: readonly OrderLine[];
  asked: readonly ClaimLine[];
  /** Everything taken from each line before: refunds by returns and claims, earlier parts. */
  before: readonly ClaimLine[];
  interstate: boolean;
  debited: readonly DebitedLine[];
  commissionBps: ReadonlyMap<number, bigint>;
  seller: SellerTaxFacts;
  grossThisYearPaise: bigint;
  siteStateCode: string;
  fee?: ReleaseFee | undefined;
  tax: TaxParams;
}): PricedPart {
  if (input.asked.length === 0) {
    throw new AppError('PART_RELEASE_EMPTY', 409, 'No accepted goods are left to release.');
  }
  const priced = withDebitShares(
    partRefundLines(input.lines, input.asked, input.interstate, input.before),
    input.lines,
    input.debited,
    input.before,
  );
  const goods = priced.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
  const fee = input.fee && input.fee.feePaise > 0n ? input.fee : undefined;
  const releasedPaise = goods + (fee ? fee.feePaise + fee.feeGstPaise : 0n);
  const breakdown = priceOrderRelease({
    lines: input.lines,
    refunded: complementOf(input.lines, priced, input.debited),
    debited: input.debited,
    commissionBps: input.commissionBps,
    seller: input.seller,
    grossThisYearPaise: input.grossThisYearPaise,
    siteStateCode: input.siteStateCode,
    heldPaise: releasedPaise,
    fee,
    tax: input.tax,
  });
  return { lines: priced, releasedPaise, breakdown };
}
