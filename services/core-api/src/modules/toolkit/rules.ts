// The toolkit's pure rules (docs/design/toolkit.md): line and document money as integer paise on
// Pricing's own formulas (K2), the vendor's invoice prefix (K3), what an invoice still owes and
// how it ages, the taxable share of a part payment (K8, Q6), units as GST codes, and the state
// machines (§3). No I/O, so every rule is unit-tested.
import { AppError, stateMachine } from '@platform/kernel';
import { lineAmount, pct, QUANTITY, splitGst } from '../pricing';

export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'declined'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const INVOICE_STATUSES = ['issuing', 'issued', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const LINK_STATUSES = ['creating', 'open', 'failed', 'paid'] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];
/** A paid link's money: released to the vendor, or refunded when its invoice was cancelled. */
export const RELEASE_STATUSES = ['none', 'due', 'released', 'refund_due', 'refunded'] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];
export const RECEIPT_METHODS = ['link', 'cash', 'bank', 'upi', 'cheque', 'other'] as const;
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number];
/** What a vendor records by hand: a link's receipt is recorded when it is paid (K8). */
export const MANUAL_METHODS = ['cash', 'bank', 'upi', 'cheque', 'other'] as const;

/** §3: the quote's life; the client accepts or declines only a sent quote. */
export const QUOTE = stateMachine<QuoteStatus>('toolkit_quote', {
  draft: ['draft', 'sent'],
  sent: ['draft', 'accepted', 'declined'],
  accepted: [],
  declined: [],
});
export const INVOICE = stateMachine<InvoiceStatus>('toolkit_invoice', {
  issuing: ['issued'],
  issued: ['cancelled'],
  cancelled: [],
});
export const LINK = stateMachine<LinkStatus>('toolkit_link', {
  creating: ['open', 'failed', 'paid'],
  open: ['paid'],
  failed: [],
  paid: [],
});

/** The units a line is measured in, as Catalogue's work items name them, and their GST code. */
export const UNIT_CODES = {
  sqft: 'SQF',
  sqm: 'SQM',
  rft: 'OTH',
  rmt: 'MTR',
  nos: 'NOS',
  point: 'NOS',
  set: 'SET',
  lot: 'SET',
  kg: 'KGS',
  litre: 'LTR',
  bag: 'BAG',
  day: 'OTH',
  visit: 'OTH',
  hour: 'OTH',
  job: 'OTH',
} as const;
export type ToolkitUnit = keyof typeof UNIT_CODES;
export const TOOLKIT_UNITS = Object.keys(UNIT_CODES) as ToolkitUnit[];
export const isToolkitUnit = (unit: string): unit is ToolkitUnit => unit in UNIT_CODES;
/** A unit a template names that the toolkit does not know becomes a plain count. */
export const unitOf = (unit: string): ToolkitUnit => (isToolkitUnit(unit) ? unit : 'nos');

/** GST slabs a vendor may put on a line, in basis points. */
export const GST_RATES_BPS = [0, 500, 1200, 1800, 2800, 4000] as const;
/** A works contract's SAC (construction services) when a line names none. */
export const DEFAULT_SAC = '9954';
export const SAC = /^\d{4,8}$/;
/**
 * K3: 1–3 capitals or digits, starting with a letter. The vendor's numbers carry three hyphens
 * (`INV-2627-T-00001`), where the platform's layouts allow at most two separators, so they can
 * never be one of the platform's numbers under the same GSTIN whatever its settings.
 */
export const INVOICE_PREFIX = /^[A-Z][A-Z0-9]{0,2}$/;
/** A quote's or invoice's lines: the default of `toolkit.documents.max_lines`. */
export const MAX_LINES = 100;
/** The setting's and the database's hard bound on a document's lines (adaptability.md §7). */
export const LINES_CEILING = 500;
/** A quote's validity and an invoice's days to pay, at most: the settings' defaults. */
export const MAX_QUOTE_VALIDITY_DAYS = 90;
export const MAX_PAYMENT_TERMS_DAYS = 90;
/** The settings' and the database's hard bound on both, in days (adaptability.md §7). */
export const TERMS_DAYS_CEILING = 365;
export const MAX_RATE_PAISE = 10_000_000_000n;

export const DEFAULTS = {
  invoicePrefix: 'INV',
  paymentTermsDays: 15,
  quoteValidityDays: 15,
} as const;

/** A line as the vendor writes it. */
export interface LineInput {
  description: string;
  sacCode: string;
  /** A decimal string, up to three places. */
  quantity: string;
  unit: string;
  ratePaise: bigint;
  gstRateBps: number;
}

/** A priced line: what is stored and printed. */
export interface PricedLine {
  lineNo: number;
  description: string;
  sacCode: string;
  quantity: string;
  unit: ToolkitUnit;
  ratePaise: bigint;
  gstRateBps: number;
  taxablePaise: bigint;
  gstPaise: bigint;
}

export interface Priced {
  lines: PricedLine[];
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

const linesInvalid = (message: string, line?: number) =>
  new AppError('LINES_INVALID', 422, message, line === undefined ? undefined : { line });

/**
 * K2: each line's taxable value is `rate × quantity` half-up to the paisa, its GST the taxable
 * value at its rate half-up (as Payments checks it); totals are the lines' sums. A vendor that is
 * not GST-registered charges no GST (Q4).
 */
export function priceLines(
  lines: readonly LineInput[],
  registered: boolean,
  maxLines: number = MAX_LINES,
): Priced {
  if (lines.length === 0) throw linesInvalid('A quote or invoice has at least one line.');
  if (lines.length > maxLines) throw linesInvalid(`At most ${maxLines} lines.`);
  const priced = lines.map((line, i): PricedLine => {
    const lineNo = i + 1;
    if (!QUANTITY.test(line.quantity) || /^0+(\.0+)?$/.test(line.quantity)) {
      throw linesInvalid('Each line has a quantity above zero.', lineNo);
    }
    if (!SAC.test(line.sacCode)) throw linesInvalid('A SAC is 4 to 8 digits.', lineNo);
    if (!isToolkitUnit(line.unit)) throw linesInvalid(`${line.unit} is not a unit.`, lineNo);
    if (line.ratePaise < 0n || line.ratePaise > MAX_RATE_PAISE) {
      throw linesInvalid('A rate is zero or more, in paise.', lineNo);
    }
    if (!(GST_RATES_BPS as readonly number[]).includes(line.gstRateBps)) {
      throw linesInvalid('Choose a GST slab.', lineNo);
    }
    if (!registered && line.gstRateBps !== 0) {
      throw new AppError('GST_NOT_REGISTERED', 422, 'Only a GST-registered business adds GST.', {
        line: lineNo,
      });
    }
    const taxablePaise = lineAmount(line.ratePaise, line.quantity);
    return {
      lineNo,
      description: line.description,
      sacCode: line.sacCode,
      quantity: line.quantity,
      unit: line.unit,
      ratePaise: line.ratePaise,
      gstRateBps: line.gstRateBps,
      taxablePaise,
      gstPaise: pct(taxablePaise, BigInt(line.gstRateBps)),
    };
  });
  const taxablePaise = priced.reduce((s, l) => s + l.taxablePaise, 0n);
  const gstPaise = priced.reduce((s, l) => s + l.gstPaise, 0n);
  return { lines: priced, taxablePaise, gstPaise, totalPaise: taxablePaise + gstPaise };
}

/** A quote can be sent only with every line priced and a positive total. */
export function assertSendable(priced: Priced): void {
  const unpriced = priced.lines.find((l) => l.taxablePaise === 0n);
  if (unpriced) throw linesInvalid('Every line needs a price before sending.', unpriced.lineNo);
}

/**
 * K2: the invoice's tax split, line by line: CGST and SGST halves (the odd paisa to CGST) when
 * the place of supply is the vendor's state, IGST otherwise.
 */
export function splitLines(lines: readonly PricedLine[], intraState: boolean) {
  let cgstPaise = 0n;
  let sgstPaise = 0n;
  let igstPaise = 0n;
  for (const line of lines) {
    const split = splitGst(line.gstPaise, !intraState);
    cgstPaise += split.cgstPaise;
    sgstPaise += split.sgstPaise;
    igstPaise += split.igstPaise;
  }
  return { cgstPaise, sgstPaise, igstPaise };
}

/** Q6, K8: the taxable part of a payment, in proportion to the invoice (floor); the rest is GST. */
export function taxableShare(
  amountPaise: bigint,
  invoice: { taxablePaise: bigint; totalPaise: bigint },
): { taxablePaise: bigint; gstPaise: bigint } {
  if (amountPaise <= 0n || amountPaise > invoice.totalPaise || invoice.totalPaise <= 0n) {
    throw new AppError('AMOUNT_INVALID', 422, 'A payment is for part or all of the invoice.');
  }
  const taxablePaise = (amountPaise * invoice.taxablePaise) / invoice.totalPaise;
  return { taxablePaise, gstPaise: amountPaise - taxablePaise };
}

/** K8: what an invoice still owes, less what open links will collect. */
export function owed(input: {
  totalPaise: bigint;
  receivedPaise: bigint;
  openLinksPaise?: bigint;
}): bigint {
  const left = input.totalPaise - input.receivedPaise - (input.openLinksPaise ?? 0n);
  return left > 0n ? left : 0n;
}

export const AGEING_BUCKETS = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

/** Whole days from `from` to `to` (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The bucket of an amount due on `dueOn`, seen on `today` (IST dates). */
export function bucketOf(dueOn: string, today: string): AgeingBucket {
  const late = daysBetween(dueOn, today);
  if (late <= 0) return 'not_due';
  if (late <= 30) return 'd1_30';
  if (late <= 60) return 'd31_60';
  if (late <= 90) return 'd61_90';
  return 'over_90';
}

/** Receivables by bucket: the sum of what each open invoice owes. */
export function ageing(
  open: readonly { dueOn: string; owedPaise: bigint }[],
  today: string,
): Record<AgeingBucket, bigint> {
  const out = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0n])) as Record<
    AgeingBucket,
    bigint
  >;
  for (const row of open) {
    if (row.owedPaise <= 0n) continue;
    const bucket = bucketOf(row.dueOn, today);
    out[bucket] += row.owedPaise;
  }
  return out;
}

/** The date in India, `YYYY-MM-DD`. */
export const istDate = (at: Date): string =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** `date` plus `days`, `YYYY-MM-DD`. */
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** K5: a quote's link works until the end of its last valid day in India. */
export const linkExpiry = (validUntil: string): Date =>
  new Date(Date.parse(`${validUntil}T00:00:00Z`) + 86_400_000 - 330 * 60_000);

/** A quote's number for the vendor's reference: `Q-000042`. */
export const quoteNumber = (seq: number): string => `Q-${String(seq).padStart(6, '0')}`;

/** An Indian mobile as stored: ten digits after +91. */
export function normalisePhone(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}
