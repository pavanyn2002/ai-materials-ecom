// A BOQ row's provenance and review (TD-02; docs/design/boq.md §2.1, §5.6, B6–B9; the TD-01 audit
// §2.2 and §7.2): where each row came from (sheet, line or PDF page, its cells as written), the
// quantities that cannot be read without guessing (`1,200`, `1.200`), headings, duplicates in one
// room, the buyer's corrections as before/after pairs, resumable batches and the cart's lineage.
// Pure, so tested without a database.
import { AppError } from '@platform/kernel';
import { normaliseSize, ratioOf, type BoqRow, type BoqRowInput } from './boq-rules';

/** The columns a BOQ row is read from (web's boq-file.ts reads the same five). */
export const BOQ_COLUMNS = ['item', 'size', 'quantity', 'unit', 'room'] as const;
export type BoqColumn = (typeof BOQ_COLUMNS)[number];

/** routes-boqs.ts `RowInput`: each column's most characters, as written and as corrected. */
export const BOQ_CELL_LIMITS: Record<BoqColumn, number> = {
  item: 300,
  size: 60,
  quantity: 20,
  unit: 30,
  room: 60,
};

/** B6: where a row came from. Kept as given; a correction never changes it. */
export interface BoqRowSource {
  /** The workbook sheet's name; null for a CSV, a paste or a PDF. */
  sheet: string | null;
  /** The row's line in its sheet or file, counting from 1; null for a PDF draft row. */
  line: number | null;
  /** The PDF page the row was read from; null otherwise. */
  page: number | null;
  /** The five columns as written, before any reading (`1,200`, `Sq.Ft.`). */
  cells: Partial<Record<BoqColumn, string>>;
  /**
   * The quantity was a number cell of the workbook, not text: a number has no separator to
   * misread, so B7's ambiguity applies to text only.
   */
  quantityIsNumber?: boolean | undefined;
  /** A PDF draft row's confidence (B9), in basis points; absent for a sheet's row. */
  confidenceBps?: number | undefined;
}

/**
 * B7: what the buyer is asked to review. `ambiguous_decimal` (a quantity such as `1,200` or
 * `1.200`, which a sheet from another locale writes the other way) and `heading` (an item with no
 * quantity: a merged heading over the rows, or a line nothing can be bought from) hold the row out
 * of the cart until corrected or left out; `duplicate` (the same item, size, unit and room as an
 * earlier row) and `pdf_draft` (read by the AI from a PDF, B9) only ask for a look, the latter
 * until the buyer saves the row.
 */
export const REVIEW_FLAGS = ['ambiguous_decimal', 'heading', 'duplicate', 'pdf_draft'] as const;
export type ReviewFlag = (typeof REVIEW_FLAGS)[number];
export const BLOCKING_FLAGS: ReadonlySet<ReviewFlag> = new Set([
  'ambiguous_decimal',
  'heading',
  'pdf_draft',
]);

/** The row's flags; a row kept before TD-02 has none. */
export const flagsOf = (row: Pick<BoqRow, 'review'>): ReviewFlag[] => row.review ?? [];
export const blockedBy = (row: Pick<BoqRow, 'review'>): ReviewFlag | null =>
  flagsOf(row).find((f) => BLOCKING_FLAGS.has(f)) ?? null;

const invalid = (message: string) => new AppError('BOQ_INVALID', 422, message);

/** B9: a PDF row's page at most (routes-boqs.ts `SourceInput.page`, the AI's answer). */
export const BOQ_PDF_PAGE_CEILING = 10_000;
/**
 * `commerce.boq.pdf_reads_per_hour`' default (B9): a person's burst of PDF reads, as the assist's
 * 30 an hour bounds its own; the day's reads are the AI gateway's quota (G1).
 */
export const BOQ_PDF_READS_DEFAULT = 10;

/** `commerce.boq.batch_rows`' default: rows one request adds (§4, B6). */
export const BOQ_BATCH_ROWS_DEFAULT = 100;
/** `commerce.boq.max_corrections`' default: corrections kept per BOQ (B7). */
export const BOQ_CORRECTIONS_DEFAULT = 1_000;
/**
 * `commerce.boq.source_retention_days`' default (B6): a year, long enough for the work the BOQ
 * buys and its returns; the owner may set it to the record-keeping period they choose.
 */
export const BOQ_SOURCE_RETENTION_DEFAULT_DAYS = 365;

// ── B7: a quantity as written ──────────────────────────────────────────────────────────────────

export type QuantityReading =
  { kind: 'decimal'; value: string } | { kind: 'ambiguous' } | { kind: 'invalid' };

const PLAIN = /^\d{1,9}(\.\d{1,4})?$/;
/** `1.200`: twelve hundred where a dot groups thousands, one point two where it is a decimal. */
const DOT_THOUSANDS = /^[1-9]\d{0,2}\.\d{3}$/;
/** `1,200,000` and `1,200.5`: commas grouping thousands. */
const GROUPED = /^[1-9]\d{0,2}(,\d{3})+(\.\d{1,4})?$/;
/** `12,00,000`: the Indian grouping (lakhs, crores). */
const GROUPED_IN = /^[1-9]\d?(,\d{2})+,\d{3}(\.\d{1,4})?$/;
/** `1,200` alone: a grouped thousand, or one point two where a comma is the decimal mark. */
const ONE_COMMA = /^[1-9]\d{0,2},\d{3}$/;
const NUMBERISH = /^\d[\d.,]*$/;

/**
 * B7: a quantity as written, read only where one reading is possible. A grouping with two or more
 * separators, or with decimals after it, says which mark is which; `1,200`, `1.200`, `1,5` and
 * `1.200,50` do not, so they are ambiguous and the buyer says which they meant.
 */
export function readQuantity(written: string): QuantityReading {
  const text = written.trim();
  if (PLAIN.test(text)) {
    return DOT_THOUSANDS.test(text) ? { kind: 'ambiguous' } : decimalOf(text);
  }
  if ((GROUPED.test(text) || GROUPED_IN.test(text)) && !ONE_COMMA.test(text)) {
    return decimalOf(text.replace(/,/g, ''));
  }
  return NUMBERISH.test(text) && /[.,]/.test(text) ? { kind: 'ambiguous' } : { kind: 'invalid' };
}

function decimalOf(text: string): QuantityReading {
  return PLAIN.test(text) && ratioOf(text) ? { kind: 'decimal', value: text } : { kind: 'invalid' };
}

// ── B6, B7: a row as read ──────────────────────────────────────────────────────────────────────

/** A row's values in force and its flags, before matching. */
export interface ReadRow {
  item: string;
  size: string | null;
  quantity: string | null;
  unit: string | null;
  room: string | null;
  source: BoqRowSource | null;
  review: ReviewFlag[];
}

const trimmed = (value: string | null | undefined) => value?.trim() || null;

/** The written quantity B7 reads: text only, never a workbook's number cell. */
const writtenQuantity = (source: BoqRowSource | null) =>
  source && !source.quantityIsNumber ? trimmed(source.cells.quantity) : null;

/**
 * B6, B7: a row's values and flags. A quantity given with a source whose written text is ambiguous
 * is not trusted (the reader may have guessed): the row waits for the buyer. A sourced row with no
 * quantity is a heading, or, with an ambiguous written one, waits; with a readable one, takes it.
 */
export function readRowInput(input: BoqRowInput, rowNo: number): ReadRow {
  const source = input.source ?? null;
  const written = writtenQuantity(source);
  const reading = written ? readQuantity(written) : null;
  const given = trimmed(input.quantity);
  const base = {
    item: input.item.trim(),
    size: trimmed(input.size),
    unit: trimmed(input.unit),
    room: trimmed(input.room),
    source,
  };
  const fromPdf = source?.page !== null && source?.page !== undefined;
  const draft: ReviewFlag[] = fromPdf ? ['pdf_draft'] : [];
  if (reading?.kind === 'ambiguous') {
    return { ...base, quantity: null, review: ['ambiguous_decimal', ...draft] };
  }
  if (given) {
    if (!ratioOf(given)) throw invalid(`Row ${rowNo}: give a quantity above zero.`);
    return { ...base, quantity: given, review: draft };
  }
  if (!source) throw invalid(`Row ${rowNo}: give a quantity above zero.`);
  if (reading?.kind === 'decimal') return { ...base, quantity: reading.value, review: draft };
  // B9: a PDF row's quantity the AI read as words (`LS`, `as reqd`) waits for the buyer, as a
  // line to finish; a sheet's is refused, as it always was.
  if (reading?.kind === 'invalid' && !fromPdf) {
    throw invalid(`Row ${rowNo}: give a quantity above zero.`);
  }
  return { ...base, quantity: null, review: ['heading', ...draft] };
}

// ── B9: a PDF's draft rows ─────────────────────────────────────────────────────────────────────

/** One row as the AI read it from a PDF (boq-pdf-prompt.ts, already held to its schema, G3). */
export interface PdfReadRow {
  page: number;
  item: string;
  size: string | null;
  quantity: string | null;
  unit: string | null;
  room: string | null;
  /** 0–100. */
  confidence: number;
}

const PERCENT_BPS = 100;

/**
 * B9: the AI's rows as BOQ rows to read (`readRowInput`): each with its page, its cells as the AI
 * read them, and its confidence in basis points, and no quantity of its own, so B7 reads the
 * written quantity itself (`1,200` waits for the buyer, words wait as a line to finish). Null for
 * the whole answer when a row names nothing once trimmed, or a cell is over its column's length:
 * nothing of an answer that does not hold is kept.
 */
export function pdfDraftRows(rows: readonly PdfReadRow[]): BoqRowInput[] | null {
  const out: BoqRowInput[] = [];
  for (const row of rows) {
    const cells: Partial<Record<BoqColumn, string>> = {};
    for (const column of BOQ_COLUMNS) {
      const value = row[column]?.trim();
      if (!value) continue;
      if (value.length > BOQ_CELL_LIMITS[column]) return null;
      cells[column] = value;
    }
    if (!cells.item) return null;
    out.push({
      item: cells.item,
      size: cells.size ?? null,
      unit: cells.unit ?? null,
      room: cells.room ?? null,
      source: {
        sheet: null,
        line: null,
        page: row.page,
        cells,
        confidenceBps: row.confidence * PERCENT_BPS,
      },
    });
  }
  return out;
}

// ── B7: duplicates in one room ─────────────────────────────────────────────────────────────────

const plain = (value: string | null) =>
  (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** What makes two rows the same line: the item, size, unit and room, case and spacing aside. */
const lineKey = (row: Pick<BoqRow, 'item' | 'size' | 'unit' | 'room'>) =>
  [plain(row.item), normaliseSize(row.size ?? ''), plain(row.unit), plain(row.room)].join('|');

/**
 * B7: `duplicate` set on each row repeating an earlier row's line in the same room, and cleared on
 * the rest; the same item in another room is another line and keeps its own id (B8). Headings are
 * never duplicates.
 */
type Line = Pick<BoqRow, 'item' | 'size' | 'unit' | 'room' | 'review'>;

export function withDuplicates<R extends Line>(rows: readonly R[]): R[] {
  const seen = new Set<string>();
  return rows.map((row): R => {
    const others = flagsOf(row).filter((f) => f !== 'duplicate');
    const key = lineKey(row);
    const repeat = !others.includes('heading') && seen.has(key);
    seen.add(key);
    const review: ReviewFlag[] = repeat ? [...others, 'duplicate'] : others;
    return { ...row, review };
  });
}

// ── B7: the buyer's correction ─────────────────────────────────────────────────────────────────

/** What a correction may change: the values in force, never the source as written. */
export type BoqCorrection = Partial<Record<BoqColumn, string | null>>;
export type CorrectedFields = Partial<Record<BoqColumn, string | null>>;

/** The correction's before and after, of the fields it changed only. */
export interface CorrectionDiff {
  before: CorrectedFields;
  after: CorrectedFields;
}

/**
 * B7: a correction applied to a row's values: each field given is trimmed (empty clears an
 * optional field), the item stays required, a quantity is a plain positive decimal (the buyer
 * types it, so it is never ambiguous). A quantity clears `ambiguous_decimal` and `heading`;
 * saving clears `pdf_draft` (B9). Null when it changes nothing.
 */
export function correctRow(
  row: BoqRow,
  fix: BoqCorrection,
): { values: ReadRow; diff: CorrectionDiff } | null {
  const before: CorrectedFields = {};
  const after: CorrectedFields = {};
  const next = { ...row };
  for (const column of BOQ_COLUMNS) {
    if (!(column in fix)) continue;
    const value = trimmed(fix[column]);
    if (value !== null && value.length > BOQ_CELL_LIMITS[column]) {
      throw invalid(`The ${column} is at most ${BOQ_CELL_LIMITS[column]} characters.`);
    }
    if (column === 'item' && !value) throw invalid('Say what the item is.');
    if (column === 'quantity' && (!value || !PLAIN.test(value) || !ratioOf(value))) {
      throw invalid('Give a quantity above zero, with a dot for decimals (at most 4).');
    }
    if (value === (row[column] ?? null)) continue;
    before[column] = row[column] ?? null;
    after[column] = value;
    Object.assign(next, { [column]: column === 'item' ? value! : value });
  }
  const cleared = flagsOf(row).filter(
    (f) =>
      f !== 'pdf_draft' && !('quantity' in after && (f === 'ambiguous_decimal' || f === 'heading')),
  );
  const draftSaved = flagsOf(row).includes('pdf_draft');
  if (Object.keys(after).length === 0 && !draftSaved) return null;
  return {
    values: {
      item: next.item,
      size: next.size,
      quantity: next.quantity,
      unit: next.unit,
      room: next.room,
      source: row.source ?? null,
      review: cleared,
    },
    diff: { before, after },
  };
}

/** Whether a correction changes what the row is matched by (its words or size, §5). */
export const changesMatch = (diff: CorrectionDiff) => 'item' in diff.after || 'size' in diff.after;

// ── §4: resumable batches ──────────────────────────────────────────────────────────────────────

/**
 * B6: a batch after the first starts at the next row (`fromRowNo` = rows kept + 1). One that
 * starts earlier and ends within the rows kept is a replay of a batch already taken (a retried
 * request): nothing is added. Anything else is refused, naming the next row.
 */
export function batchStart(
  kept: number,
  fromRowNo: number,
  size: number,
): 'append' | 'replay' | 'gap' {
  if (fromRowNo === kept + 1) return 'append';
  return fromRowNo >= 1 && fromRowNo + size - 1 <= kept ? 'replay' : 'gap';
}

/**
 * §4, B6: a request's rows within the batch size, a declared total within the row limit (shown
 * to the buyer, never cut silently), and the rows kept plus these within that total.
 */
export function checkBatch(
  kept: number,
  given: number,
  expected: number | null,
  limits: { maxRows: number; batchRows: number },
): void {
  if (given > limits.batchRows) {
    throw invalid(
      `Send at most ${limits.batchRows} rows at a time; send the rest as the next batch.`,
    );
  }
  if (expected !== null && (expected < 1 || expected > limits.maxRows)) {
    throw invalid(`A BOQ has 1 to ${limits.maxRows} rows; this one says it has ${expected}.`);
  }
  const most = expected ?? limits.maxRows;
  if (kept + given > most) {
    throw invalid(`A BOQ has 1 to ${most} rows; these would make ${kept + given}.`);
  }
}

/** A row's cells as one comparable string. */
const cellsKey = (cells: Partial<Record<BoqColumn, string>> | undefined) =>
  BOQ_COLUMNS.map((c) => (cells?.[c] ?? '').trim()).join('\u0000');

/**
 * B6: a replayed batch is the batch already taken: each row's source (never changed after) as
 * kept, or, for a row sent without one, its item and quantity. Another batch over the same rows
 * is refused, never silently taken as the old one.
 */
export function sameBatch(
  kept: readonly BoqRow[],
  fromRowNo: number,
  inputs: readonly BoqRowInput[],
): boolean {
  return inputs.every((input, i) => {
    const row = kept[fromRowNo - 1 + i];
    if (!row) return false;
    const sent = input.source ?? null;
    const was = row.source ?? null;
    if (sent && was) {
      return (
        (sent.sheet ?? null) === was.sheet &&
        (sent.line ?? null) === was.line &&
        (sent.page ?? null) === was.page &&
        cellsKey(sent.cells) === cellsKey(was.cells)
      );
    }
    if (sent || was) return false;
    return input.item.trim() === row.item && (input.quantity?.trim() ?? null) === row.quantity;
  });
}

// ── B8: the cart's lineage ─────────────────────────────────────────────────────────────────────

/** One BOQ row's part of a cart line or an order line (B8). */
export interface BoqLineSource {
  boqId: string;
  rowNo: number;
  /** The row's quantity in the line's selling unit, as carted. */
  quantity: number;
}

/**
 * Where a row stands on its way to an order (B8): in the cart, asked for in a live RFQ (TD-03:
 * open, or its checkout waiting for payment), ordered, or neither yet.
 */
export const ROW_PROGRESS = ['in_cart', 'in_rfq', 'ordered'] as const;
export type RowProgress = (typeof ROW_PROGRESS)[number];

/**
 * B8: the seller orders that count a row as bought: paid and on, until refunded (a cancelled or
 * refunded order's rows are to buy again). A pending checkout's rows are still in the cart.
 */
export const ORDERED_STATUSES = [
  'paid',
  'confirmed',
  'dispatched',
  'delivered',
  'claimed',
  'returning',
  'released',
] as const;

/** Why a matched row is held back from the cart (B5, B7), or null when it may go in. */
export function heldBack(row: BoqRow): string | null {
  if (row.match.source === 'ai' && !row.match.confirmed) return 'unconfirmed';
  const flag = blockedBy(row);
  if (flag) return flag === 'pdf_draft' ? 'unreviewed_draft' : 'needs_review';
  if (row.quantity === null || !row.cartQuantity) return 'needs_review';
  if (row.conversion === 'unit_unclear') return 'unit_unclear';
  return null;
}
