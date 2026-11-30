// GSTR-2B reconciliation's pure rules (docs/design/gstr2b-reconciliation.md §2; FG-29): a
// document number's key, rupees read as paise without floating point, a tax period's days, the
// match of a business's books against its imported GSTR-2B (each document used at most once), the
// outcomes and their totals, follow-ups' staleness and the result as CSV. An engineering reading of
// the portal's files, not tax advice: the ITC figures are for the CA to confirm.

export const SECTIONS = ['b2b', 'b2ba', 'cdnr', 'cdnra'] as const;
export type Gstr2bSection = (typeof SECTIONS)[number];
export const DOC_TYPES = ['invoice', 'credit_note', 'debit_note'] as const;
export type Gstr2bDocType = (typeof DOC_TYPES)[number];
export const ITC_AVAILABILITY = ['Y', 'N', 'T'] as const;
export type ItcAvailability = (typeof ITC_AVAILABILITY)[number];
export const OUTCOMES = ['matched', 'mismatch', 'in_2b_only', 'in_books_only'] as const;
export type Gstr2bOutcome = (typeof OUTCOMES)[number];
export const DIFFERENCES = ['taxable', 'tax', 'date'] as const;
export type Gstr2bDifference = (typeof DIFFERENCES)[number];
export const BOOK_SOURCES = ['platform', 'outside', 'recorded'] as const;
export type BookSource = (typeof BOOK_SOURCES)[number];
export const FOLLOW_UP_STATUSES = ['followed_up', 'accepted'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];
export const FOLLOW_UP_FILTERS = ['open', 'followed_up', 'accepted'] as const;
export type FollowUpFilter = (typeof FOLLOW_UP_FILTERS)[number];
export const FOLLOW_UP_NOTE_MAX = 500;
export const ITEM_KEY_MAX = 200;
/** What one import may hold at most, whatever the setting (G-I1). */
export const ENTRIES_CEILING = 50_000;
/** Warnings kept on an import; the rest are counted (G-I4). */
export const WARNINGS_KEPT = 200;

export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;

// ---- Number keys (G-M1) ----

/**
 * A document number as GSTR-2B and the books are compared: upper-cased, split into runs of letters
 * and runs of digits (anything else ends a run), each digit run without its leading zeros, joined
 * by `-`. `inv/0042`, `INV-42` and `INV 042` meet; `12/3` and `1/23` stay apart.
 */
export function numberKey(raw: string): string {
  const runs = raw.toUpperCase().match(/[A-Z]+|[0-9]+/g) ?? [];
  return runs.map((run) => (/^[0-9]/.test(run) ? run.replace(/^0+(?=[0-9])/, '') : run)).join('-');
}

// ---- Rupees and dates ----

/**
 * Rupees as the portal writes them (a JSON number, or text with ₹, spaces, Indian or Western
 * grouping) to paise, half up beyond two decimals; null for anything that is not an amount. Read as
 * decimal text, never multiplied as a float (G6).
 */
export function rupeesToPaise(value: unknown): bigint | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // Number#toString writes a float exactly as the JSON text gave it (shortest round trip).
    return rupeesToPaise(value.toString());
  }
  if (typeof value !== 'string') return null;
  const text = value.replace(/[₹,\s]/g, '').replace(/^Rs\.?/i, '');
  const m = /^([+-])?(\d+)(?:\.(\d*))?$/.exec(text) ?? /^([+-])?()\.(\d+)$/.exec(text);
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const whole = BigInt(m[2] || '0');
  const decimals = (m[3] ?? '').padEnd(3, '0');
  let paise = whole * 100n + BigInt(decimals.slice(0, 2));
  if (Number(decimals[2]) >= 5) paise += 1n;
  return sign * paise;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** A date as `dd-mm-yyyy`, `dd/mm/yyyy`, `dd-Mon-yyyy` or ISO, as `yyyy-mm-dd`; null otherwise. */
export function isoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  let y: number;
  let mo: number;
  let d: number;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
  if (m) {
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text))) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{4})$/.exec(text))) {
    const month = MONTHS.indexOf(m[2]!.toUpperCase());
    if (month < 0) return null;
    [d, mo, y] = [Number(m[1]), month + 1, Number(m[3])];
  } else {
    return null;
  }
  const at = new Date(Date.UTC(y, mo - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) {
    return null;
  }
  return at.toISOString().slice(0, 10);
}

/** The IST calendar day of an instant (a platform invoice's date). */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);

/** Days from `a` to `b`, both `yyyy-mm-dd`. */
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** A tax period's days: its first, the next period's first, and the books' window start (G-B1). */
export function periodDays(period: string, lookbackMonths = 0) {
  const [year, month] = period.split('-').map(Number) as [number, number];
  const day = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  return {
    from: day(year, month - 1),
    to: day(year, month),
    booksFrom: day(year, month - 1 - lookbackMonths),
  };
}

/** The portal's return period `MMYYYY` as `YYYY-MM`; null otherwise. */
export function periodOfReturn(rtnprd: unknown): string | null {
  const text = typeof rtnprd === 'number' ? String(rtnprd).padStart(6, '0') : rtnprd;
  if (typeof text !== 'string' || !/^\d{6}$/.test(text.trim())) return null;
  const period = `${text.trim().slice(2)}-${text.trim().slice(0, 2)}`;
  return PERIOD.test(period) ? period : null;
}

/** Whether a period has begun by `today` (`yyyy-mm-dd`): a future one cannot have a 2B. */
export const periodStarted = (period: string, today: string): boolean =>
  periodDays(period).from <= today;

// ---- The two sides ----

/** One document of an imported GSTR-2B, as kept (§3). */
export interface Gstr2bEntry {
  entryNo: number;
  section: Gstr2bSection;
  docType: Gstr2bDocType;
  supplierGstin: string;
  supplierName: string | null;
  number: string;
  numberKey: string;
  docDate: string;
  originalNumber: string | null;
  originalDate: string | null;
  invoiceType: string | null;
  placeOfSupply: string | null;
  reverseCharge: boolean;
  itcAvailability: ItcAvailability | null;
  itcReason: string | null;
  valuePaise: bigint;
  taxablePaise: bigint;
  igstPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  cessPaise: bigint;
  supplierPeriod: string | null;
  supplierFiledOn: string | null;
  valueMismatch: boolean;
}

/** One of the business's purchase documents (G-B1). */
export interface BookDocument {
  source: BookSource;
  /** The document's id: Payments' invoice, or the supplier document. */
  id: string;
  docType: Gstr2bDocType;
  supplierGstin: string;
  supplierName: string | null;
  number: string;
  docDate: string;
  taxablePaise: bigint;
  taxPaise: bigint;
  /** Where the buyer finds it: the platform order, or the outside purchase order. */
  orderId: string | null;
  purchaseOrderId: string | null;
}

export const taxOf = (
  e: Pick<Gstr2bEntry, 'igstPaise' | 'cgstPaise' | 'sgstPaise' | 'cessPaise'>,
) => e.igstPaise + e.cgstPaise + e.sgstPaise + e.cessPaise;

/** G-M3: the ITC GSTR-2B says is available on an entry; a credit note's reduces it. */
export const eligibleItcOf = (e: Gstr2bEntry): bigint =>
  e.itcAvailability === 'Y' ? signOf(e.docType) * taxOf(e) : 0n;

export const signOf = (docType: Gstr2bDocType): bigint => (docType === 'credit_note' ? -1n : 1n);

/** The key both sides are paired under (G-M1). */
export const pairKey = (gstin: string, docType: Gstr2bDocType, key: string) =>
  `${gstin}:${docType}:${key}`;

/**
 * G-P4: an amendment stands for its document. An original entry whose document an amendment of the
 * same import names (by the original number) gives way to it; every other entry stays.
 */
export function currentEntries(entries: readonly Gstr2bEntry[]): Gstr2bEntry[] {
  const amended = new Set(
    entries
      .filter((e) => (e.section === 'b2ba' || e.section === 'cdnra') && e.originalNumber)
      .map((e) => pairKey(e.supplierGstin, e.docType, numberKey(e.originalNumber!))),
  );
  return entries.filter(
    (e) =>
      e.section === 'b2ba' ||
      e.section === 'cdnra' ||
      !amended.has(pairKey(e.supplierGstin, e.docType, e.numberKey)),
  );
}

/**
 * G-B1: one document per number on the books. A supplier document recorded on a platform order
 * under the number of the invoice the platform issued is that invoice (TD-15 M7): the platform's is
 * kept. Other repeats (two outside invoices under one number) stay: each is a document the books hold.
 */
export function booksWithoutCopies(books: readonly BookDocument[]): BookDocument[] {
  const issued = new Set(
    books
      .filter((b) => b.source === 'platform')
      .map((b) => pairKey(b.supplierGstin, b.docType, numberKey(b.number))),
  );
  return books.filter(
    (b) =>
      b.source !== 'recorded' ||
      !issued.has(pairKey(b.supplierGstin, b.docType, numberKey(b.number))),
  );
}

// ---- The match (G-M1, G-M2) ----

export interface Tolerance {
  amountPaise: bigint;
  amountBps: number;
  dateDays: number;
}

/** The tolerance an amount of 2B is measured against: the larger of the flat and the share. */
export const toleranceFor = (expected: bigint, t: Tolerance): bigint => {
  const abs = expected < 0n ? -expected : expected;
  const share = (abs * BigInt(t.amountBps)) / 10_000n;
  return share > t.amountPaise ? share : t.amountPaise;
};

const absOf = (n: bigint) => (n < 0n ? -n : n);

/** What differs between a 2B entry and a book document, measured against the tolerance. */
export function differencesOf(
  entry: Gstr2bEntry,
  book: BookDocument,
  t: Tolerance,
): Gstr2bDifference[] {
  const out: Gstr2bDifference[] = [];
  if (absOf(entry.taxablePaise - book.taxablePaise) > toleranceFor(entry.taxablePaise, t)) {
    out.push('taxable');
  }
  if (absOf(taxOf(entry) - book.taxPaise) > toleranceFor(taxOf(entry), t)) out.push('tax');
  if (Math.abs(daysBetween(entry.docDate, book.docDate)) > t.dateDays) out.push('date');
  return out;
}

export interface ReconItem {
  key: string;
  outcome: Gstr2bOutcome;
  differences: Gstr2bDifference[];
  supplierGstin: string;
  supplierName: string | null;
  docType: Gstr2bDocType;
  entry: Gstr2bEntry | null;
  book: BookDocument | null;
}

/** G-F1: an item's key, stable across imports and reads. */
export const entryItemKey = (e: Pick<Gstr2bEntry, 'supplierGstin' | 'docType' | 'numberKey'>) =>
  `2b:${e.supplierGstin}:${e.docType}:${e.numberKey}`.slice(0, ITEM_KEY_MAX);
export const bookItemKey = (b: Pick<BookDocument, 'source' | 'id'>) => `books:${b.source}:${b.id}`;

/**
 * G-M1 to G-M2: the period's items. Entries and books are paired under (GSTIN, type, number key),
 * nearest date then nearest taxable value first, each used once (G3); a pair is matched or a
 * mismatch; an entry left over is `in_2b_only`; a book document of the period left over is
 * `in_books_only` (one dated before the period, there only for late entries, is dropped).
 */
export function reconcile(input: {
  entries: readonly Gstr2bEntry[];
  books: readonly BookDocument[];
  period: { from: string; to: string };
  tolerance: Tolerance;
}): ReconItem[] {
  const { period, tolerance } = input;
  const booksByKey = new Map<string, number[]>();
  input.books.forEach((b, i) => {
    const key = pairKey(b.supplierGstin, b.docType, numberKey(b.number));
    booksByKey.set(key, [...(booksByKey.get(key) ?? []), i]);
  });
  // Every candidate pair with its distance, nearest first; the indices break ties so the result
  // does not depend on the sort's stability.
  const pairs: { e: number; b: number; days: number; amount: bigint }[] = [];
  input.entries.forEach((entry, e) => {
    for (const b of booksByKey.get(pairKey(entry.supplierGstin, entry.docType, entry.numberKey)) ??
      []) {
      const book = input.books[b]!;
      pairs.push({
        e,
        b,
        days: Math.abs(daysBetween(entry.docDate, book.docDate)),
        amount: absOf(entry.taxablePaise - book.taxablePaise),
      });
    }
  });
  pairs.sort(
    (x, y) =>
      x.days - y.days ||
      (x.amount < y.amount ? -1 : x.amount > y.amount ? 1 : 0) ||
      x.e - y.e ||
      x.b - y.b,
  );
  const entryUsed = new Map<number, number>();
  const bookUsed = new Set<number>();
  for (const p of pairs) {
    if (entryUsed.has(p.e) || bookUsed.has(p.b)) continue;
    entryUsed.set(p.e, p.b);
    bookUsed.add(p.b);
  }
  const items: ReconItem[] = [];
  const seen = new Map<string, number>();
  /** An entry's key, numbered from its second repeat in one import so each stays its own. */
  const keyOnce = (base: string) => {
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  };
  input.entries.forEach((entry, e) => {
    const b = entryUsed.get(e);
    const book = b === undefined ? null : input.books[b]!;
    const differences = book ? differencesOf(entry, book, tolerance) : [];
    items.push({
      key: keyOnce(entryItemKey(entry)),
      outcome: !book ? 'in_2b_only' : differences.length === 0 ? 'matched' : 'mismatch',
      differences,
      supplierGstin: entry.supplierGstin,
      supplierName: entry.supplierName ?? book?.supplierName ?? null,
      docType: entry.docType,
      entry,
      book,
    });
  });
  input.books.forEach((book, b) => {
    if (bookUsed.has(b) || book.docDate < period.from || book.docDate >= period.to) return;
    items.push({
      key: bookItemKey(book),
      outcome: 'in_books_only',
      differences: [],
      supplierGstin: book.supplierGstin,
      supplierName: book.supplierName,
      docType: book.docType,
      entry: null,
      book,
    });
  });
  return items;
}

// ---- Totals (G-M3) ----

export interface OutcomeTotals {
  count: number;
  taxablePaise: bigint;
  taxPaise: bigint;
  eligibleItcPaise: bigint;
  atRiskItcPaise: bigint;
}

const NONE: OutcomeTotals = {
  count: 0,
  taxablePaise: 0n,
  taxPaise: 0n,
  eligibleItcPaise: 0n,
  atRiskItcPaise: 0n,
};

/** Per outcome: count, taxable and tax (2B's figures where 2B has it), eligible ITC, ITC at risk. */
export function outcomeTotals(items: readonly ReconItem[]): Record<Gstr2bOutcome, OutcomeTotals> {
  const out = Object.fromEntries(OUTCOMES.map((o) => [o, { ...NONE }])) as Record<
    Gstr2bOutcome,
    OutcomeTotals
  >;
  for (const item of items) {
    const t = out[item.outcome];
    const sign = signOf(item.docType);
    t.count += 1;
    if (item.entry) {
      t.taxablePaise += sign * item.entry.taxablePaise;
      t.taxPaise += sign * taxOf(item.entry);
      t.eligibleItcPaise += eligibleItcOf(item.entry);
    } else if (item.book) {
      t.taxablePaise += sign * item.book.taxablePaise;
      t.taxPaise += sign * item.book.taxPaise;
      t.atRiskItcPaise += sign * item.book.taxPaise;
    }
  }
  return out;
}

// ---- Follow-ups (G-F1) ----

export interface FollowUpNote {
  itemKey: string;
  outcome: Gstr2bOutcome;
  status: FollowUpStatus;
  decidedAt: Date;
}

/** The newest follow-up of each item. */
export function latestFollowUps<F extends FollowUpNote>(rows: readonly F[]): Map<string, F> {
  const out = new Map<string, F>();
  for (const row of rows) {
    const known = out.get(row.itemKey);
    if (!known || known.decidedAt.getTime() <= row.decidedAt.getTime()) out.set(row.itemKey, row);
  }
  return out;
}

/** A follow-up decided on another outcome than the item's now: the item moved, look again. */
export const isStale = (note: Pick<FollowUpNote, 'outcome'>, item: Pick<ReconItem, 'outcome'>) =>
  note.outcome !== item.outcome;

/** Whether an item passes the follow-up filter (`open`: none, or one gone stale). */
export function followUpPasses(
  filter: FollowUpFilter | undefined,
  item: ReconItem,
  note: FollowUpNote | undefined,
): boolean {
  if (!filter) return true;
  const live = note && !isStale(note, item) ? note.status : null;
  return filter === 'open' ? live === null : live === filter;
}

// ---- Export (G-E1) ----

/** A CSV cell: quoted when it must be; a text that a spreadsheet would run is prefixed with '. */
export function csvCell(value: string | number | bigint | null | undefined, text = true): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Paise as rupees with two decimals, for the export. */
export function paiseToRupees(paise: bigint): string {
  const sign = paise < 0n ? '-' : '';
  const abs = absOf(paise);
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

export const EXPORT_HEADER = [
  'Outcome',
  'Differences',
  'Supplier GSTIN',
  'Supplier name',
  'Document type',
  '2B section',
  '2B number',
  '2B date',
  '2B taxable (Rs)',
  '2B tax (Rs)',
  'ITC availability',
  'Eligible ITC (Rs)',
  'Books source',
  'Books number',
  'Books date',
  'Books taxable (Rs)',
  'Books tax (Rs)',
  'Follow-up',
  'Follow-up note',
] as const;

/** G-E1: the items as CSV, one row each, with their follow-up. */
export function exportCsv(
  items: readonly ReconItem[],
  notes: ReadonlyMap<string, FollowUpNote & { note: string | null }>,
): string {
  const money = (p: bigint | undefined) => (p === undefined ? '' : paiseToRupees(p));
  const rows = items.map((item) => {
    const e = item.entry;
    const b = item.book;
    const note = notes.get(item.key);
    const live = note && !isStale(note, item) ? note : undefined;
    return [
      csvCell(item.outcome),
      csvCell(item.differences.join(' ')),
      csvCell(item.supplierGstin),
      csvCell(item.supplierName),
      csvCell(item.docType),
      csvCell(e?.section),
      csvCell(e?.number),
      csvCell(e?.docDate),
      csvCell(money(e?.taxablePaise), false),
      csvCell(money(e ? taxOf(e) : undefined), false),
      csvCell(e?.itcAvailability),
      csvCell(e ? money(eligibleItcOf(e)) : '', false),
      csvCell(b?.source),
      csvCell(b?.number),
      csvCell(b?.docDate),
      csvCell(money(b?.taxablePaise), false),
      csvCell(money(b?.taxPaise), false),
      csvCell(live?.status ?? (note ? 'stale' : '')),
      csvCell(note?.note ?? ''),
    ].join(',');
  });
  return [EXPORT_HEADER.join(','), ...rows].join('\r\n') + '\r\n';
}
