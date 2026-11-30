// A seller's money on one order (docs/design/seller-hub.md §9 Q9; invoices-and-tax.md): the
// release as lines a seller can check against its own books: the goods, what returns took back,
// the commission and its GST, TCS (s.52) and TDS, and what reaches the bank. Every figure is
// core-api's (Pricing's estimate, or what Payments released); nothing is worked out here. The TDS
// section is the register's (`tax.tds.ecommerce.section_label`, TC-02), never a copy kept here.
import { rupees } from './format';
import type { SellerOrder } from './orders';

type Release = NonNullable<SellerOrder['release']>;

export interface MoneyLine {
  label: string;
  /** Signed: what the seller is owed is positive, a deduction negative. */
  amountPaise: bigint;
  kind: 'gross' | 'deduction' | 'net';
}

const paise = (value: string | undefined) => BigInt(value ?? '0');

/** "TDS deducted (s.393(1) Table Sl. 8(v) (ex 194-O))", or plain "TDS deducted" without a section. */
export const tdsLine = (section: string | null) =>
  section ? `TDS deducted (${section})` : 'TDS deducted';

/**
 * The release as lines, ending in what reaches the seller's bank. `goodsPaise` is what the buyer
 * paid for the goods: when the release is smaller, the difference went back to the buyer (a
 * return or a claim, with its credit note). `tdsSection` is the section in force, or null.
 */
export function releaseLines(
  release: Release,
  goodsPaise: string,
  tdsSection: string | null = null,
): MoneyLine[] {
  const supply = paise(release.supplyPaise);
  const returned = paise(goodsPaise) - supply;
  const lines: MoneyLine[] = [
    { label: 'Goods with GST', amountPaise: paise(goodsPaise), kind: 'gross' },
  ];
  if (returned > 0n) {
    lines.push({
      label: 'Refunded to the buyer (returned or claimed)',
      amountPaise: -returned,
      kind: 'deduction',
    });
  }
  const deduct = (label: string, value: string | undefined) => {
    if (paise(value) > 0n) lines.push({ label, amountPaise: -paise(value), kind: 'deduction' });
  };
  deduct('Commission', release.commissionPaise);
  deduct('GST on the commission', release.commissionGstPaise);
  deduct('TCS collected, IGST (s.52)', release.tcsIgstPaise);
  deduct('TCS collected, CGST (s.52)', release.tcsCgstPaise);
  deduct('TCS collected, SGST (s.52)', release.tcsSgstPaise);
  deduct(tdsLine(tdsSection), release.tdsPaise);
  lines.push({
    label: 'To your bank',
    amountPaise: paise(release.netPaise),
    kind: 'net',
  });
  return lines;
}

/** Notes beside the lines: why no TDS, and the delivery charge the platform keeps. */
export function releaseNotes(release: Release, tdsSection: string | null = null): string[] {
  const notes: string[] = [];
  if (release.tdsExemptReason === 'below_5_lakh_individual') {
    notes.push(
      `No TDS: your sales through us this year are within the exemption${tdsSection ? ` (${tdsSection})` : ''}.`,
    );
  }
  const fee = paise(release.platformFeePaise) + paise(release.platformFeeGstPaise);
  if (fee > 0n) {
    notes.push(
      `The buyer also paid ${rupees(fee)} for delivery, released to us as our own charge, never taken from your money.`,
    );
  }
  return notes;
}

/** A payout's state in words. */
export const PAYOUT_STATUS: Record<string, string> = {
  pending: 'Waiting to be sent',
  instructed: 'Sent to your bank',
  settled: 'In your bank',
  failed: 'Failed; our finance team is retrying',
};

export const payoutText = (status: string) => PAYOUT_STATUS[status] ?? status;
