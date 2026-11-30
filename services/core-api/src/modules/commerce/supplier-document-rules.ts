// A supplier's own documents' rules (docs/design/invoice-matching.md M6, M8, M9; plan TD-15),
// pure: an invoice, credit note or quotation as a person states it (its lines on purchase order
// lines, whole quantities, money that adds up to its total exactly), values printed on a document
// read by fixed rules and never guessed (an amount, a date, a GST rate, a quantity, a GSTIN), the
// AI's answer turned into a draft that keeps, for each value, the page and the words it was read
// from, and which fields a person kept as drafted.
import { AppError } from '@platform/kernel';
import { numberKeyOf } from './invoice-match-rules';

export const DOCUMENT_KINDS = ['invoice', 'credit_note', 'quotation'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/** The kinds recorded against an order (a quotation has none). */
export const ORDER_DOCUMENT_KINDS = ['invoice', 'credit_note'] as const;
export type OrderDocumentKind = (typeof ORDER_DOCUMENT_KINDS)[number];
export const DOCUMENT_STATUSES = ['draft', 'confirmed', 'withdrawn'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const RECORDING_SIDES = ['buyer', 'supplier'] as const;
export type RecordingSide = (typeof RECORDING_SIDES)[number];

/** The database's bounds. */
export const NUMBER_MAX = 40;
export const NAME_MAX = 200;
export const DESCRIPTION_MAX = 300;
export const LINES_MAX = 100;
export const QUANTITY_MAX = 1_000_000;
export const ROUND_OFF_MAX = 100n;
/** A GST rate (with any cess) no more than this, in basis points. */
export const RATE_MAX_BPS = 10_000;
const MONEY_MAX = 100_000_000_000n;
/** GST began on 2017-07-01: no tax invoice is older. */
const GST_START = '2017-07-01';

const invalid = (message: string) => new AppError('DOCUMENT_INVALID', 422, message);

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]Z[0-9A-Z]$/;

/** A line as a person states it; money is whole paise as digits. */
export interface DocumentLineInput {
  /** The purchase order line it bills; null (or absent) on a quotation. */
  lineNo?: number | null | undefined;
  description: string;
  hsn?: string | null | undefined;
  /** Digits; whole on an invoice or credit note, up to three decimals on a quotation. */
  quantity: string;
  unit?: string | null | undefined;
  unitPricePaise?: string | null | undefined;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
}

export interface DocumentInput {
  kind: DocumentKind;
  number: string;
  issuedOn: string;
  validUntil?: string | null | undefined;
  supplierGstin?: string | null | undefined;
  supplierName?: string | null | undefined;
  /** A credit note's invoice among the order's captured ones. */
  againstId?: string | null | undefined;
  lines: readonly DocumentLineInput[];
  /** Null or absent: the document states no freight. */
  freightPaise?: string | null | undefined;
  freightGstPaise?: string | null | undefined;
  roundOffPaise?: string | null | undefined;
  totalPaise: string;
}

/** A line as kept. */
export interface KeptLine {
  lineNo: number | null;
  description: string;
  hsn: string | null;
  quantity: string;
  unit: string | null;
  unitPricePaise: string | null;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
}

export interface CheckedDocument {
  kind: DocumentKind;
  number: string;
  numberKey: string;
  issuedOn: string;
  validUntil: string | null;
  supplierGstin: string | null;
  supplierName: string | null;
  lines: KeptLine[];
  freightPaise: bigint | null;
  freightGstPaise: bigint | null;
  roundOffPaise: bigint;
  totalPaise: bigint;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: string) => {
  if (!DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

function money(field: string, value: string | null | undefined, allowNegative = false): bigint {
  if (value === null || value === undefined || !/^-?\d{1,15}$/.test(value)) {
    throw invalid(`${field}: give whole paise as digits.`);
  }
  const n = BigInt(value);
  if ((!allowNegative && n < 0n) || n > MONEY_MAX || n < -MONEY_MAX) {
    throw invalid(`${field} is out of range.`);
  }
  return n;
}

const optionalMoney = (field: string, value: string | null | undefined) =>
  value === null || value === undefined ? null : money(field, value);

const clean = (value: string | null | undefined, max: number) => {
  const t = value?.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, max) : null;
};

/**
 * M6: a document as it may be kept: lines on the purchase order's lines (each once, whole
 * quantities), or a quotation's own lines; money that adds up to the total exactly (422
 * `DOCUMENT_TOTAL`); dates real and not in the future. `orderLines` is null for a quotation.
 */
export function checkDocument(
  input: DocumentInput,
  orderLines: ReadonlySet<number> | null,
  today: string,
): CheckedDocument {
  const number = clean(input.number, NUMBER_MAX + 1);
  if (!number || number.length > NUMBER_MAX) {
    throw invalid(`Give the document's number (at most ${NUMBER_MAX} characters).`);
  }
  const numberKey = numberKeyOf(number);
  if (!numberKey) throw invalid('The number needs a letter or a digit.');
  if (!isDay(input.issuedOn) || input.issuedOn > today || input.issuedOn < GST_START) {
    throw invalid('Give the date the document was issued: a real day, not in the future.');
  }
  const quotation = input.kind === 'quotation';
  if ((orderLines === null) !== quotation) throw invalid('A quotation has no order.');
  let validUntil: string | null = null;
  if (input.validUntil) {
    if (!quotation || !isDay(input.validUntil) || input.validUntil < input.issuedOn) {
      throw invalid('A quotation is valid until a day on or after its date.');
    }
    validUntil = input.validUntil;
  }
  const gstin = clean(input.supplierGstin, 15)?.toUpperCase() ?? null;
  if (gstin !== null && !GSTIN_PATTERN.test(gstin)) throw invalid('That GSTIN is not valid.');
  if (input.lines.length === 0 || input.lines.length > LINES_MAX) {
    throw invalid(`Give between 1 and ${LINES_MAX} lines.`);
  }
  const seen = new Set<number>();
  const lines: KeptLine[] = input.lines.map((l, i) => {
    const at = `Line ${i + 1}`;
    let lineNo: number | null = null;
    if (quotation) {
      if (l.lineNo !== null && l.lineNo !== undefined)
        throw invalid(`${at}: a quotation has no order line.`);
      if (!/^\d{1,7}(\.\d{1,3})?$/.test(l.quantity) || Number(l.quantity) <= 0) {
        throw invalid(`${at}: give a quantity above nothing, up to three decimals.`);
      }
    } else {
      if (l.lineNo === null || l.lineNo === undefined || !orderLines!.has(l.lineNo)) {
        throw invalid(`${at}: name a line of the purchase order.`);
      }
      if (seen.has(l.lineNo)) throw invalid(`${at}: order line ${l.lineNo} is named twice.`);
      seen.add(l.lineNo);
      lineNo = l.lineNo;
      if (
        !/^\d{1,7}$/.test(l.quantity) ||
        Number(l.quantity) < 1 ||
        Number(l.quantity) > QUANTITY_MAX
      ) {
        throw invalid(`${at}: give a whole quantity of at least 1.`);
      }
    }
    if (!Number.isInteger(l.gstRateBps) || l.gstRateBps < 0 || l.gstRateBps > RATE_MAX_BPS) {
      throw invalid(`${at}: the GST rate is out of range.`);
    }
    const description = clean(l.description, DESCRIPTION_MAX);
    if (!description) throw invalid(`${at}: describe the goods.`);
    const unitPrice = optionalMoney(`${at} rate`, l.unitPricePaise);
    return {
      lineNo,
      description,
      hsn: clean(l.hsn, 8),
      quantity: quotation ? l.quantity : String(Number(l.quantity)),
      unit: clean(l.unit, 20),
      unitPricePaise: unitPrice === null ? null : String(unitPrice),
      taxablePaise: String(money(`${at} value`, l.taxablePaise)),
      gstRateBps: l.gstRateBps,
      gstPaise: String(money(`${at} GST`, l.gstPaise)),
    };
  });
  const freightPaise = optionalMoney('Freight', input.freightPaise);
  const freightGstPaise = optionalMoney('Freight GST', input.freightGstPaise);
  if (freightPaise === null && freightGstPaise !== null)
    throw invalid('Freight GST needs its freight.');
  const roundOffPaise =
    input.roundOffPaise === null || input.roundOffPaise === undefined
      ? 0n
      : money('Round-off', input.roundOffPaise, true);
  if (roundOffPaise > ROUND_OFF_MAX || roundOffPaise < -ROUND_OFF_MAX) {
    throw invalid('A round-off is at most a rupee either way.');
  }
  const totalPaise = money('Total', input.totalPaise);
  const sum =
    lines.reduce((acc, l) => acc + BigInt(l.taxablePaise) + BigInt(l.gstPaise), 0n) +
    (freightPaise ?? 0n) +
    (freightGstPaise ?? 0n) +
    roundOffPaise;
  if (sum !== totalPaise) {
    throw new AppError(
      'DOCUMENT_TOTAL',
      422,
      `The lines, freight and round-off add up to ${sum} paise, not the total of ${totalPaise}.`,
    );
  }
  return {
    kind: input.kind,
    number,
    numberKey,
    issuedOn: input.issuedOn,
    validUntil,
    supplierGstin: gstin,
    supplierName: clean(input.supplierName, NAME_MAX),
    lines,
    freightPaise,
    freightGstPaise,
    roundOffPaise,
    totalPaise,
  };
}

/**
 * M6: a credit note never credits more of a line than its invoice billed, counting what the
 * invoice's other live credit notes (`earlier`: drafts and confirmed ones) credit already. The
 * first line credited beyond it, or null.
 */
export function creditBeyondInvoice(
  credit: readonly Pick<KeptLine, 'lineNo' | 'quantity'>[],
  invoice: readonly Pick<KeptLine, 'lineNo' | 'quantity'>[],
  earlier: readonly Pick<KeptLine, 'lineNo' | 'quantity'>[] = [],
): number | null {
  const left = new Map(invoice.map((l) => [l.lineNo, Number(l.quantity)]));
  for (const l of earlier) left.set(l.lineNo, (left.get(l.lineNo) ?? 0) - Number(l.quantity));
  for (const l of credit) if (Number(l.quantity) > (left.get(l.lineNo) ?? 0)) return l.lineNo;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Values printed on a document, read by fixed rules (M9)

/** Why a printed value was not taken. */
export const DRAFT_PROBLEMS = [
  'missing',
  'unreadable',
  'ambiguous',
  'not_whole',
  'out_of_range',
] as const;
export type DraftProblem = (typeof DRAFT_PROBLEMS)[number];

type Read<T> = { value: T } | { problem: DraftProblem };

const CURRENCY = /^(?:₹|rs\.?|inr)\s*/i;

/**
 * An amount in rupees as printed (`₹1,23,456.50`, `123,456.50`, `1234.5`, `-12.00`) to paise.
 * Grouping by commas is taken in the Indian or the Western way; a dot with three digits after it
 * (`1.200`) could be either a decimal or a thousands separator and is refused as ambiguous.
 */
export function paiseOfPrinted(text: string | null | undefined): Read<bigint> {
  if (text === null || text === undefined || text.trim() === '') return { problem: 'missing' };
  let s = text.trim().replace(CURRENCY, '').replace(/\s+/g, '').replace(/\/-$/, '');
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  }
  s = s.replace(CURRENCY, '');
  if (/^\d{1,3}\.\d{3}$/.test(s)) return { problem: 'ambiguous' };
  const m = /^(\d{1,3}(?:,\d{2})*(?:,\d{3})|\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return { problem: 'unreadable' };
  const rupees = BigInt(m[1]!.replace(/,/g, ''));
  const paise = BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  const value = (rupees * 100n + paise) * (negative ? -1n : 1n);
  if (value > MONEY_MAX || value < -MONEY_MAX) return { problem: 'out_of_range' };
  return { value };
}

/** Amounts printed as halves (`450.00 + 450.00`, CGST and SGST) added; one amount as it is. */
export function sumOfPrinted(text: string | null | undefined): Read<bigint> {
  const parts = (text ?? '').split('+');
  if (parts.length > 2) return { problem: 'unreadable' };
  let total = 0n;
  for (const part of parts) {
    const read = paiseOfPrinted(part);
    if ('problem' in read) return read;
    total += read.value;
  }
  return { value: total };
}

/** Writes paise as rupees with Indian grouping, as a document prints them (the inverse above). */
export function printedOfPaise(paise: bigint): string {
  const negative = paise < 0n;
  const n = negative ? -paise : paise;
  const rupees = (n / 100n).toString();
  const decimals = (n % 100n).toString().padStart(2, '0');
  const last = rupees.slice(-3);
  const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${rest ? `${rest},${last}` : last}.${decimals}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A date as printed to `YYYY-MM-DD`: `2026-10-15`, `15/10/2026`, `15-10-26`, `15.10.2026`,
 * `15 Oct 2026`, `15-Oct-2026`. Day first, as Indian documents write it; a day that does not exist
 * is unreadable.
 */
export function dayOfPrinted(text: string | null | undefined): Read<string> {
  if (!text || text.trim() === '') return { problem: 'missing' };
  const s = text
    .trim()
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1');
  let y: number;
  let mo: number;
  let d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[\s-]*([a-z]{3})[a-z]*[\s,-]*(\d{2}|\d{4})$/.exec(s))) {
    const month = MONTHS.indexOf(m[2]!);
    if (month < 0) return { problem: 'unreadable' };
    [d, mo, y] = [Number(m[1]), month + 1, Number(m[3])];
  } else {
    return { problem: 'unreadable' };
  }
  if (y < 100) y += 2000;
  const day = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isDay(day) ? { value: day } : { problem: 'unreadable' };
}

/** A GST rate as printed (`18%`, `18.00 %`, `9% + 9%`, `IGST 18`) to basis points. */
export function rateOfPrinted(text: string | null | undefined): Read<number> {
  if (!text || text.trim() === '') return { problem: 'missing' };
  const parts = text.match(/\d+(?:\.\d{1,2})?/g);
  if (!parts || parts.length === 0 || parts.length > 2) return { problem: 'unreadable' };
  const bps = parts.reduce((acc, p) => acc + Math.round(Number(p) * 100), 0);
  if (bps > RATE_MAX_BPS) return { problem: 'out_of_range' };
  return { value: bps };
}

/** A quantity as printed (`100`, `1,200`, `100.00 Nos`) to a whole number; a fraction is not. */
export function quantityOfPrinted(text: string | null | undefined): Read<number> {
  if (!text || text.trim() === '') return { problem: 'missing' };
  const m = /^(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,3}))?\s*[a-z.]*$/i.exec(text.trim());
  if (!m) return { problem: 'unreadable' };
  if (m[2] && /[1-9]/.test(m[2])) return { problem: 'not_whole' };
  const n = Number(m[1]!.replace(/,/g, ''));
  if (n < 1 || n > QUANTITY_MAX) return { problem: 'out_of_range' };
  return { value: n };
}

/** A GSTIN as printed, spaces taken out. */
export function gstinOfPrinted(text: string | null | undefined): Read<string> {
  if (!text || text.trim() === '') return { problem: 'missing' };
  const s = text.replace(/\s+/g, '').toUpperCase();
  return GSTIN_PATTERN.test(s) ? { value: s } : { problem: 'unreadable' };
}

// ---------------------------------------------------------------------------------------------
// The AI's answer as a draft with its evidence (M9)

/** A value as the model printed it, with where it read it. */
export interface PrintedValue {
  text: string | null;
  page: number | null;
  /** The words on the document it was read from. */
  source: string | null;
  confidence: number;
}

export interface PrintedLine {
  page: number | null;
  source: string | null;
  confidence: number;
  description: string | null;
  hsn: string | null;
  quantity: string | null;
  unit: string | null;
  rate: string | null;
  taxable: string | null;
  gstRate: string | null;
  tax: string | null;
}

export interface PrintedDocument {
  number: PrintedValue;
  date: PrintedValue;
  validUntil: PrintedValue;
  supplierGstin: PrintedValue;
  supplierName: PrintedValue;
  freight: PrintedValue;
  freightTax: PrintedValue;
  roundOff: PrintedValue;
  total: PrintedValue;
  lines: readonly PrintedLine[];
}

/** A drafted value, read or not, with its evidence. */
export interface DraftValue {
  value: string | null;
  printed: string | null;
  page: number | null;
  source: string | null;
  confidence: number;
  problem: DraftProblem | null;
}

export interface DraftLine {
  /** The purchase order line suggested for it, by its place; null on a quotation. */
  lineNo: number | null;
  page: number | null;
  source: string | null;
  confidence: number;
  description: DraftValue;
  hsn: DraftValue;
  quantity: DraftValue;
  unit: DraftValue;
  unitPricePaise: DraftValue;
  taxablePaise: DraftValue;
  gstRateBps: DraftValue;
  gstPaise: DraftValue;
}

export interface DocumentDraft {
  number: DraftValue;
  issuedOn: DraftValue;
  validUntil: DraftValue;
  supplierGstin: DraftValue;
  supplierName: DraftValue;
  freightPaise: DraftValue;
  freightGstPaise: DraftValue;
  roundOffPaise: DraftValue;
  totalPaise: DraftValue;
  lines: DraftLine[];
}

const draftOf = <T>(
  p: Pick<PrintedValue, 'page' | 'source' | 'confidence'>,
  printed: string | null,
  read: Read<T>,
  show: (v: T) => string,
): DraftValue => ({
  value: 'value' in read ? show(read.value) : null,
  printed,
  page: p.page,
  source: p.source,
  confidence: p.confidence,
  problem: 'problem' in read ? read.problem : null,
});

const textRead = (text: string | null, max: number): Read<string> => {
  const t = clean(text, max);
  return t ? { value: t } : { problem: 'missing' };
};

/**
 * M9: the model's printed answer read into a draft. Every value keeps what was printed, its page,
 * the words it came from and how sure the model was; one that cannot be read is null with why.
 * Invoice lines are suggested onto the purchase order's lines in order (`orderLineNos`); a person
 * maps and corrects each before saving.
 */
export function draftOfPrinted(
  answer: PrintedDocument,
  orderLineNos: readonly number[] | null,
): DocumentDraft {
  const v = (p: PrintedValue, read: Read<string>) => draftOf(p, p.text, read, (s) => s);
  const paise = (p: PrintedValue) => draftOf(p, p.text, paiseOfPrinted(p.text), String);
  const optionalPaise = (p: PrintedValue) =>
    p.text === null || p.text.trim() === '' ? { ...paise(p), problem: null } : paise(p);
  const lines = answer.lines.slice(0, LINES_MAX).map((l, i): DraftLine => {
    const at = { page: l.page, source: l.source, confidence: l.confidence };
    const quantity = orderLineNos
      ? draftOf(at, l.quantity, quantityOfPrinted(l.quantity), String)
      : draftOf(at, l.quantity, quotedQuantity(l.quantity), (s) => s);
    return {
      lineNo: orderLineNos ? (orderLineNos[i] ?? null) : null,
      ...at,
      description: draftOf(at, l.description, textRead(l.description, DESCRIPTION_MAX), (s) => s),
      hsn: draftOf(at, l.hsn, hsnRead(l.hsn), (s) => s),
      quantity,
      unit: draftOf(at, l.unit, textRead(l.unit, 20), (s) => s),
      unitPricePaise: draftOf(at, l.rate, paiseOfPrinted(l.rate), String),
      taxablePaise: draftOf(at, l.taxable, paiseOfPrinted(l.taxable), String),
      gstRateBps: draftOf(at, l.gstRate, rateOfPrinted(l.gstRate), String),
      gstPaise: draftOf(at, l.tax, sumOfPrinted(l.tax), String),
    };
  });
  return {
    number: v(answer.number, textRead(answer.number.text, NUMBER_MAX)),
    issuedOn: v(answer.date, dayOfPrinted(answer.date.text)),
    validUntil:
      orderLineNos === null
        ? v(answer.validUntil, dayOfPrinted(answer.validUntil.text))
        : { ...v(answer.validUntil, { problem: 'missing' }), problem: null },
    supplierGstin: v(answer.supplierGstin, gstinOfPrinted(answer.supplierGstin.text)),
    supplierName: v(answer.supplierName, textRead(answer.supplierName.text, NAME_MAX)),
    freightPaise: optionalPaise(answer.freight),
    freightGstPaise: optionalPaise(answer.freightTax),
    roundOffPaise: optionalPaise(answer.roundOff),
    totalPaise: paise(answer.total),
    lines,
  };
}

function hsnRead(text: string | null): Read<string> {
  const s = text?.replace(/\s+/g, '');
  if (!s) return { problem: 'missing' };
  return /^\d{4,8}$/.test(s) ? { value: s } : { problem: 'unreadable' };
}

function quotedQuantity(text: string | null): Read<string> {
  if (!text || text.trim() === '') return { problem: 'missing' };
  const m = /^(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,3}))?\s*[a-z.³²]*$/i.exec(text.trim());
  if (!m) return { problem: 'unreadable' };
  const whole = m[1]!.replace(/,/g, '');
  const fraction = (m[2] ?? '').replace(/0+$/, '');
  const value = fraction ? `${Number(whole)}.${fraction}` : String(Number(whole));
  return Number(value) > 0 && Number(whole) < 10_000_000 ? { value } : { problem: 'out_of_range' };
}

/**
 * M9: the fields a person kept as the AI drafted them: the header's and each line's values equal
 * to the draft's (`lines.<n>.<field>`). Kept with the document (R2 §5.1), never trusted from the
 * browser.
 */
export function keptAsDrafted(document: CheckedDocument, draft: DocumentDraft): string[] {
  const kept: string[] = [];
  const same = (field: string, value: string | null, drafted: DraftValue) => {
    if (drafted.value !== null && value === drafted.value) kept.push(field);
  };
  same('number', document.number, draft.number);
  same('issuedOn', document.issuedOn, draft.issuedOn);
  same('validUntil', document.validUntil, draft.validUntil);
  same('supplierGstin', document.supplierGstin, draft.supplierGstin);
  same('supplierName', document.supplierName, draft.supplierName);
  same(
    'freightPaise',
    document.freightPaise === null ? null : String(document.freightPaise),
    draft.freightPaise,
  );
  same(
    'freightGstPaise',
    document.freightGstPaise === null ? null : String(document.freightGstPaise),
    draft.freightGstPaise,
  );
  same('totalPaise', String(document.totalPaise), draft.totalPaise);
  document.lines.forEach((l, i) => {
    const d = draft.lines[i];
    if (!d) return;
    same(`lines.${i}.quantity`, l.quantity, d.quantity);
    same(`lines.${i}.unitPricePaise`, l.unitPricePaise, d.unitPricePaise);
    same(`lines.${i}.taxablePaise`, l.taxablePaise, d.taxablePaise);
    same(`lines.${i}.gstRateBps`, String(l.gstRateBps), d.gstRateBps);
    same(`lines.${i}.gstPaise`, l.gstPaise, d.gstPaise);
  });
  return kept;
}
