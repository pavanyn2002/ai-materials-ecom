// The POS's pure rules (docs/design/seller-pos.md): the seller's numbers and their financial
// years (P1, P2), the bill's GST by Pricing's goods-line formula, intra-state at the shop (P6),
// tenders (P7), customers, and returns that never credit more than was sold (P8).
import { AppError, stateMachine } from '@platform/kernel';
import { priceGoodsLine } from '../pricing';

export const DEVICE_STATUSES = ['active', 'retired'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];
export const DEVICE = stateMachine<DeviceStatus>('pos_device', {
  active: ['retired'],
  retired: [],
});

export const BLOCK_STATUSES = ['open', 'closed'] as const;
export type BlockStatus = (typeof BLOCK_STATUSES)[number];
export const BLOCK = stateMachine<BlockStatus>('pos_number_block', {
  open: ['closed'],
  closed: [],
});
export const BLOCK_CLOSE_REASONS = ['used', 'retired', 'closed'] as const;
export type BlockCloseReason = (typeof BLOCK_CLOSE_REASONS)[number];

export const RETURN_STATUSES = ['none', 'part', 'full'] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];
export const BILL_RETURN = stateMachine<ReturnStatus>('pos_bill_return', {
  none: ['part', 'full'],
  part: ['part', 'full'],
  full: [],
});

export const CREDIT_STATUSES = ['none', 'open', 'settled'] as const;
export type CreditStatus = (typeof CREDIT_STATUSES)[number];
export const BILL_CREDIT = stateMachine<CreditStatus>('pos_bill_credit', {
  none: [],
  open: ['open', 'settled'],
  settled: [],
});

export const TENDER_METHODS = ['cash', 'upi', 'card', 'credit'] as const;
export type TenderMethod = (typeof TENDER_METHODS)[number];
export const SETTLE_METHODS = ['cash', 'upi', 'card'] as const;
export type SettleMethod = (typeof SETTLE_METHODS)[number];
export const SERIES_KINDS = ['bill', 'credit_note'] as const;
export type SeriesKind = (typeof SERIES_KINDS)[number];
export const BILL_FLAGS = ['stock_short', 'rate_differs'] as const;
export type BillFlag = (typeof BILL_FLAGS)[number];

/** Q2: the seller's own prefix, 1–3 characters starting with a letter. */
export const PREFIX = /^[A-Z][A-Z0-9]{0,2}$/;
export const DEFAULT_PREFIX = 'POS';
/** Q3: numbers per block, and how many open blocks a device may hold. */
export const DEFAULT_BLOCK_SIZE = 50;
export const MIN_BLOCK_SIZE = 10;
export const MAX_BLOCK_SIZE = 500;
export const MAX_OPEN_BLOCKS = 2;
/** Six digits: the last number of a series in a year. */
export const MAX_SEQ = 999_999;
/** A bill's lines: the default of `pos.bills.max_lines`. */
export const MAX_BILL_LINES = 100;
/** The setting's and the database's hard bound on a bill's lines (adaptability.md §7). */
export const BILL_LINES_CEILING = 500;
export const MAX_LINE_QUANTITY = 100_000;
export const MAX_SYNC_BILLS = 50;
/**
 * How far a tablet's clock may be off and its bills still be taken as printed: a day. A bill is
 * never refused for a few minutes' drift (that would leave its number a gap); only a clock gone
 * wrong by more is.
 */
export const CLOCK_SKEW_MS = 24 * 3_600_000;
export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PHONE = /^[6-9]\d{9}$/;

const IST_MS = 330 * 60_000;

/** The IST date of a moment, `YYYY-MM-DD`. */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);

/** The IST month of a moment, `YYYY-MM`. */
export const istMonth = (at: Date): string => istDay(at).slice(0, 7);

/** The moment an IST day starts. */
export const istStart = (day: string): Date =>
  new Date(new Date(`${day}T00:00:00Z`).getTime() - IST_MS);

/** The financial year (April to March, IST) of a moment: `2026-27`. */
export function financialYear(at: Date): string {
  const [y, m] = istDay(at).split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** `2026-27` as the number's four digits, `2627`. */
const yearDigits = (fy: string) => `${fy.slice(2, 4)}${fy.slice(5, 7)}`;

/** A bill's number (P1): `POS/2627/000001`, at most 15 characters. */
export const billNumber = (prefix: string, fy: string, seq: number): string =>
  `${prefix}/${yearDigits(fy)}/${String(seq).padStart(6, '0')}`;

/** A credit note's number: the bill prefix and `R`, `POSR/2627/000001`, at most 16 characters. */
export const creditNoteNumber = (prefix: string, fy: string, seq: number): string =>
  `${prefix}R/${yearDigits(fy)}/${String(seq).padStart(6, '0')}`;

const BILL_NUMBER = /^([A-Z][A-Z0-9]{0,2})\/(\d{2})(\d{2})\/(\d{6})$/;

/** A bill number's parts, or null when it is not one of the POS's numbers. */
export function parseBillNumber(
  number: string,
): { prefix: string; financialYear: string; seq: number } | null {
  const match = BILL_NUMBER.exec(number);
  if (!match) return null;
  const [, prefix, from, to, digits] = match as unknown as [string, string, string, string, string];
  if ((Number(from) + 1) % 100 !== Number(to)) return null;
  const seq = Number(digits);
  if (seq < 1) return null;
  return { prefix, financialYear: `20${from}-${to}`, seq };
}

/** The numbers a block will never use once closed early: none when it was used to the end. */
export function voidedFrom(
  block: { firstNumber: number; lastNumber: number },
  highest: number | null,
): number | null {
  const next = highest === null ? block.firstNumber : highest + 1;
  return next > block.lastNumber ? null : next;
}

export interface LineInput {
  offerId: string;
  quantity: number;
  /** The seller's own price per unit, excluding GST (Q6). */
  unitPricePaise: bigint;
  gstRateBps: number;
  /** The MRP the device had for the offer, per unit; null when none was declared. */
  mrpPaise: bigint | null;
}

export interface PricedBillLine {
  quantity: number;
  unitPricePaise: bigint;
  gstRateBps: number;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
}

export interface BillTotals {
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
}

const invalid = (code: string, message: string) => new AppError(code, 422, message);

/** P6: one line at the shop (intra-state), by Pricing's goods-line formula. */
export function priceLine(
  line: Pick<LineInput, 'quantity' | 'unitPricePaise' | 'gstRateBps'>,
): PricedBillLine {
  if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_LINE_QUANTITY) {
    throw invalid('BILL_LINES_INVALID', `A line sells 1 to ${MAX_LINE_QUANTITY} units.`);
  }
  if (line.unitPricePaise < 1n || !Number.isInteger(line.gstRateBps)) {
    throw invalid('BILL_LINES_INVALID', 'A line needs a price and a GST rate.');
  }
  if (line.gstRateBps < 0 || line.gstRateBps > 4000) {
    throw invalid('BILL_LINES_INVALID', 'A GST rate is 0% to 40%.');
  }
  const priced = priceGoodsLine({
    unitPaise: line.unitPricePaise,
    quantity: line.quantity,
    gstRateBps: BigInt(line.gstRateBps),
    interstate: false,
  });
  return {
    quantity: line.quantity,
    unitPricePaise: line.unitPricePaise,
    gstRateBps: line.gstRateBps,
    taxablePaise: priced.taxablePaise,
    cgstPaise: priced.cgstPaise,
    sgstPaise: priced.sgstPaise,
    totalPaise: priced.totalPaise,
  };
}

/** The price with GST of one unit, for the MRP check (Legal Metrology: never above the MRP). */
export const unitWithGst = (unitPricePaise: bigint, gstRateBps: number): bigint =>
  priceLine({ quantity: 1, unitPricePaise, gstRateBps }).totalPaise;

/** P6: the bill's lines priced and summed; refuses a price with GST above its MRP. */
export function priceBill(
  lines: readonly LineInput[],
  maxLines: number = MAX_BILL_LINES,
): {
  lines: PricedBillLine[];
  totals: BillTotals;
} {
  if (lines.length === 0 || lines.length > maxLines) {
    throw invalid('BILL_LINES_INVALID', `A bill has 1 to ${maxLines} lines.`);
  }
  const priced = lines.map((line) => {
    const p = priceLine(line);
    if (
      line.mrpPaise !== null &&
      unitWithGst(line.unitPricePaise, line.gstRateBps) > line.mrpPaise
    ) {
      throw invalid('PRICE_ABOVE_MRP', 'A price with GST may not be above the MRP.');
    }
    return p;
  });
  return { lines: priced, totals: totalsOf(priced) };
}

export function totalsOf(
  lines: readonly Pick<PricedBillLine, 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'totalPaise'>[],
): BillTotals {
  const sum = (key: keyof BillTotals) => lines.reduce((acc, l) => acc + l[key], 0n);
  return {
    taxablePaise: sum('taxablePaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    totalPaise: sum('totalPaise'),
  };
}

export const sameTotals = (a: BillTotals, b: BillTotals): boolean =>
  a.taxablePaise === b.taxablePaise &&
  a.cgstPaise === b.cgstPaise &&
  a.sgstPaise === b.sgstPaise &&
  a.totalPaise === b.totalPaise;

export interface Tender {
  method: TenderMethod;
  amountPaise: bigint;
  /** Cash: what the customer handed over (the change is the difference). */
  receivedPaise?: bigint | null | undefined;
  /** Card or UPI: the terminal's or the app's reference, as the cashier typed it. */
  reference?: string | null | undefined;
}

export interface Customer {
  name?: string | null | undefined;
  phone?: string | null | undefined;
  gstin?: string | null | undefined;
  legalName?: string | null | undefined;
}

/** P7: tenders that add up to the total, one per method; credit needs the customer's name. */
export function checkTenders(tenders: readonly Tender[], totalPaise: bigint, customer: Customer) {
  const methods = new Set(tenders.map((t) => t.method));
  const fail = (message: string) => invalid('TENDERS_INVALID', message);
  if (tenders.length === 0 || methods.size !== tenders.length) {
    throw fail('Pay by one to four methods, each once.');
  }
  for (const t of tenders) {
    if (t.amountPaise < 1n) throw fail('Each tender pays something.');
    if (t.receivedPaise != null && (t.method !== 'cash' || t.receivedPaise < t.amountPaise)) {
      throw fail('Cash received covers the cash tendered.');
    }
  }
  const paid = tenders.reduce((acc, t) => acc + t.amountPaise, 0n);
  if (paid !== totalPaise) throw fail('The tenders add up to the bill total.');
  if (methods.has('credit') && !(customer.name && customer.phone)) {
    throw invalid('CUSTOMER_INVALID', 'Credit on your book needs the customer’s name and phone.');
  }
  return tenders.find((t) => t.method === 'credit')?.amountPaise ?? 0n;
}

/** A business bill names its GSTIN and legal name; a phone is a mobile number. */
export function checkCustomer(customer: Customer): void {
  const fail = (message: string) => invalid('CUSTOMER_INVALID', message);
  if (customer.phone && !PHONE.test(customer.phone)) throw fail('A mobile number has 10 digits.');
  if (customer.gstin) {
    if (!GSTIN.test(customer.gstin)) throw fail('That GSTIN is not in the right form.');
    if (!customer.legalName) throw fail('A business bill names the business’s legal name.');
  } else if (customer.legalName) {
    throw fail('A legal name goes with a GSTIN.');
  }
}

export interface SoldLine extends PricedBillLine {
  lineNo: number;
}

export interface ReturnedLine {
  lineNo: number;
  quantity: number;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
}

/**
 * P8: what a return credits per line: the formula at the line's price for part of what is left,
 * and exactly the remainder when it takes the rest, so returns never credit more than was sold.
 */
export function priceReturn(
  sold: readonly SoldLine[],
  earlier: readonly ReturnedLine[],
  asked: readonly { lineNo: number; quantity: number }[],
): ReturnedLine[] {
  const fail = (message: string) => invalid('RETURN_INVALID', message);
  if (asked.length === 0 || new Set(asked.map((a) => a.lineNo)).size !== asked.length) {
    throw fail('Return each line once, at least one.');
  }
  return asked.map((a) => {
    const line = sold.find((l) => l.lineNo === a.lineNo);
    if (!line) throw fail(`The bill has no line ${a.lineNo}.`);
    const before = earlier.filter((r) => r.lineNo === a.lineNo);
    const back = (key: keyof Omit<ReturnedLine, 'lineNo'>) =>
      before.reduce((acc, r) => acc + BigInt(r[key]), 0n);
    const left = line.quantity - Number(back('quantity'));
    if (!Number.isInteger(a.quantity) || a.quantity < 1 || a.quantity > left) {
      throw fail(`Line ${a.lineNo} has ${left} left to return.`);
    }
    if (a.quantity === left) {
      return {
        lineNo: a.lineNo,
        quantity: a.quantity,
        taxablePaise: line.taxablePaise - back('taxablePaise'),
        cgstPaise: line.cgstPaise - back('cgstPaise'),
        sgstPaise: line.sgstPaise - back('sgstPaise'),
        totalPaise: line.totalPaise - back('totalPaise'),
      };
    }
    const part = priceLine({
      quantity: a.quantity,
      unitPricePaise: line.unitPricePaise,
      gstRateBps: line.gstRateBps,
    });
    // Each part at most what is left of it: rounding on small parts never credits more tax than
    // the line was charged, so the last return's remainder is never negative.
    const capped = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise') => {
      const rest = line[key] - back(key);
      return part[key] < rest ? part[key] : rest;
    };
    const taxablePaise = capped('taxablePaise');
    const cgstPaise = capped('cgstPaise');
    const sgstPaise = capped('sgstPaise');
    return {
      lineNo: a.lineNo,
      quantity: a.quantity,
      taxablePaise,
      cgstPaise,
      sgstPaise,
      totalPaise: taxablePaise + cgstPaise + sgstPaise,
    };
  });
}

/** The bill's return status once these returns are counted. */
export function returnStatusAfter(
  sold: readonly { lineNo: number; quantity: number }[],
  returned: readonly { lineNo: number; quantity: number }[],
): ReturnStatus {
  const back = returned.reduce((acc, r) => acc + r.quantity, 0);
  if (back === 0) return 'none';
  return back >= sold.reduce((acc, l) => acc + l.quantity, 0) ? 'full' : 'part';
}
