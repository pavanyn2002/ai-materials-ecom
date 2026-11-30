// A BOQ read in the buyer's browser (docs/design/boq.md §7, Q1, B6, B7): every sheet of an Excel
// workbook, a CSV, or rows pasted from Excel (tab-separated), into the rows core-api takes, each with
// where it was read (its sheet, its line, its cells as written). Nothing is guessed: a quantity
// written so that it reads two ways (`1,200`, `1.200`) and a heading (an item with no quantity: a
// merged heading over the rows) are sent for the buyer to review, and core-api checks the written
// cells again. Each refused row is said in words before anything is sent. The CSV reader is the
// seller hub's (its src/lib/bulk-upload.ts), ported. Pure: the workbook reader is passed in.
import { translator, type Locale, type TranslatorOf } from '../../i18n/catalogue';
import { libAccountBoqFile } from '../../i18n/messages/lib-account-boq-file';

type BoqT = TranslatorOf<typeof libAccountBoqFile>;

/** B1, Q3: `commerce.boq.max_rows`' shipped default; pages pass the one in force. */
export const MAX_BOQ_ROWS = 200;
/** §4, B6: `commerce.boq.batch_rows`' shipped default: rows one request sends. */
export const BOQ_BATCH_ROWS = 100;
/** The database's bound on a BOQ's rows (boq-rules.ts `BOQ_ROWS_CEILING`). */
export const BOQ_ROWS_CEILING = 1_000;
/** §7: the most a file or a paste may be. */
export const MAX_BOQ_BYTES = 1024 * 1024;
/** routes-boqs.ts `BoqBody.name`. */
export const MAX_BOQ_NAME = 80;
/** routes-boqs.ts `SourceInput.sheet`. */
const MAX_SHEET_NAME = 100;

export const BOQ_COLUMNS = ['item', 'size', 'quantity', 'unit', 'room'] as const;
type Column = (typeof BOQ_COLUMNS)[number];

/** Names contractors' sheets use for the same columns (§7). */
const ALIASES: Record<string, Column> = {
  description: 'item',
  qty: 'quantity',
  uom: 'unit',
  area: 'room',
};

/** core-api's limits on each cell (routes-boqs.ts `RowInput`). */
export const BOQ_LIMITS: Record<Column, number> = {
  item: 300,
  size: 60,
  quantity: 20,
  unit: 30,
  room: 60,
};

/** The byte-order mark spreadsheets put at the start of a UTF-8 CSV. */
const BOM = String.fromCharCode(0xfeff);

/** A workbook cell as `read-excel-file` gives it. */
export type Cell = string | number | boolean | Date | null;

/** B6: where a row was read, as core-api's `SourceInput` takes it. */
export interface BoqRowSource {
  sheet: string | null;
  line: number;
  page: null;
  cells: Partial<Record<Column, string>>;
  /** The quantity was a number cell: a number has no separator to misread (B7). */
  quantityIsNumber?: true;
}

/** A row as core-api's `POST /v1/boqs` takes it. */
export interface BoqRowBody {
  item: string;
  size?: string;
  /** Absent for a heading or an ambiguous quantity: the buyer says it on review (B7). */
  quantity?: string;
  unit?: string;
  room?: string;
  source: BoqRowSource;
}

export interface RefusedRow {
  /** The sheet the row is on; null for a CSV or a paste. */
  sheet: string | null;
  /** The row's line in the file or sheet, counting from 1. */
  line: number;
  problem: string;
}

/** A sheet read, or passed by for want of a header naming the item and quantity. */
export interface SheetRead {
  name: string;
  rows: number;
  read: boolean;
}

export interface BoqFile {
  rows: BoqRowBody[];
  refused: RefusedRow[];
  /** Why the file as a whole cannot be used; when set, nothing is sent. */
  problem: string | null;
  /** A workbook's sheets, each read or passed by (B6); empty for a CSV or a paste. */
  sheets: SheetRead[];
  /** B7: rows sent for the buyer to review, by why. */
  review: { ambiguous: number; headings: number };
}

/** What a file is read against: the row limit in force (`commerce.boq.max_rows`). */
export interface BoqFileLimits {
  maxRows: number;
}
const SHIPPED: BoqFileLimits = { maxRows: MAX_BOQ_ROWS };

const fileProblem = (problem: string | null): BoqFile => ({
  rows: [],
  refused: [],
  problem,
  sheets: [],
  review: { ambiguous: 0, headings: 0 },
});

/** Splits one line, honouring double quotes ("1,200.50", "a ""quoted"" word"). */
export function cells(line: string, separator: string): string[] {
  const out: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]!;
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      out.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  out.push(cell.trim());
  return out;
}

/** A header as a column key: ` Qty ` → `quantity`, `Description` → `item`. */
export function columnKey(header: string): string {
  const key = header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return ALIASES[key] ?? key;
}

/** A workbook cell as text: numbers without float noise, dates as `YYYY-MM-DD`. */
export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date)
    return Number.isNaN(cell.getTime()) ? '' : cell.toISOString().slice(0, 10);
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(Number(cell.toFixed(4))) : '';
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
  return cell.trim();
}

// ── B7: a quantity as written (core-api's boq-source-rules.ts `readQuantity`) ─────────────────

export type QuantityReading =
  { kind: 'decimal'; value: string } | { kind: 'ambiguous' } | { kind: 'invalid' };

const PLAIN = /^\d{1,9}(\.\d{1,4})?$/;
const DOT_THOUSANDS = /^[1-9]\d{0,2}\.\d{3}$/;
const GROUPED = /^[1-9]\d{0,2}(,\d{3})+(\.\d{1,4})?$/;
const GROUPED_IN = /^[1-9]\d?(,\d{2})+,\d{3}(\.\d{1,4})?$/;
const ONE_COMMA = /^[1-9]\d{0,2},\d{3}$/;
const NUMBERISH = /^\d[\d.,]*$/;

const decimalOf = (text: string): QuantityReading =>
  PLAIN.test(text) && /[1-9]/.test(text) ? { kind: 'decimal', value: text } : { kind: 'invalid' };

/**
 * B7, as core-api reads it: one reading only. `1,200,000`, `12,00,000` and `1,200.5` say which
 * mark groups thousands; `1,200`, `1.200`, `1,5` and `1.200,50` do not, and are left to the buyer.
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

// ── A table into rows ─────────────────────────────────────────────────────────────────────────

/** A line of a table: its number, its cells as text, and which were numbers in a workbook. */
export interface TableLine {
  line: number;
  cells: readonly string[];
  numbers?: readonly boolean[];
}

type ReadRowResult =
  | { kind: 'row'; row: BoqRowBody; review: 'ambiguous' | 'heading' | null }
  | { kind: 'refused'; problem: string };

/** One data row, or why it is refused (B6, B7). */
function readRow(
  at: Map<Column, number>,
  raw: TableLine,
  sheet: string | null,
  t: BoqT,
): ReadRowResult {
  const value = (column: Column) => {
    const i = at.get(column);
    return i === undefined ? '' : (raw.cells[i] ?? '').trim();
  };
  for (const column of BOQ_COLUMNS) {
    if (value(column).length > BOQ_LIMITS[column]) {
      return { kind: 'refused', problem: t('cellTooLong', { column, max: BOQ_LIMITS[column] }) };
    }
  }
  const item = value('item');
  if (!item) return { kind: 'refused', problem: t('noItem') };
  const written = value('quantity');
  const quantityAt = at.get('quantity');
  const isNumber = quantityAt !== undefined && raw.numbers?.[quantityAt] === true;
  const filled = BOQ_COLUMNS.filter((c) => value(c));
  const source: BoqRowSource = {
    sheet,
    line: raw.line,
    page: null,
    cells: Object.fromEntries(filled.map((c) => [c, value(c)])),
    ...(isNumber ? { quantityIsNumber: true as const } : {}),
  };
  const optional = (['size', 'unit', 'room'] as const).filter((c) => value(c));
  const base = { item, ...Object.fromEntries(optional.map((c) => [c, value(c)])), source };
  // An item and no quantity: a heading over the rows, or a line to complete on review.
  if (!written) return { kind: 'row', row: base, review: 'heading' };
  const reading = isNumber ? decimalOf(written) : readQuantity(written);
  if (reading.kind === 'ambiguous') return { kind: 'row', row: base, review: 'ambiguous' };
  if (reading.kind === 'invalid') {
    return { kind: 'refused', problem: t('badQuantity', { quantity: written }) };
  }
  return { kind: 'row', row: { ...base, quantity: reading.value }, review: null };
}

/** The header's columns and the rows under it, or null when it names no item and quantity. */
function headerOf(table: readonly TableLine[]) {
  const headerAt = table.findIndex(({ cells: c }) => {
    const keys = c.map(columnKey);
    return keys.includes('item') && keys.includes('quantity');
  });
  if (headerAt === -1) return null;
  const keys = table[headerAt]!.cells.map(columnKey);
  const at = new Map<Column, number>(
    BOQ_COLUMNS.flatMap((c) => (keys.includes(c) ? [[c, keys.indexOf(c)] as const] : [])),
  );
  const body = table
    .slice(headerAt + 1)
    .filter(({ cells: c }) => [...at.values()].some((i) => (c[i] ?? '').trim() !== ''));
  return { at, body };
}

type Header = NonNullable<ReturnType<typeof headerOf>>;

/** One table's rows added to `file`, each with its sheet. */
function readTable(file: BoqFile, found: Header, sheet: string | null, t: BoqT): BoqFile {
  return found.body.reduce<BoqFile>((acc, raw) => {
    const read = readRow(found.at, raw, sheet, t);
    if (read.kind === 'refused') {
      const refused = { sheet, line: raw.line, problem: read.problem };
      return { ...acc, refused: [...acc.refused, refused] };
    }
    const review = {
      ambiguous: acc.review.ambiguous + (read.review === 'ambiguous' ? 1 : 0),
      headings: acc.review.headings + (read.review === 'heading' ? 1 : 0),
    };
    return { ...acc, rows: [...acc.rows, read.row], review };
  }, file);
}

/**
 * Tables (a workbook's sheets, or the text's lines split into cells) as BOQ rows. In each, the
 * header is the first row naming an item and a quantity column, so title rows above it are passed
 * by; other columns (rate, amount) are ignored, and rows with none of the five columns filled
 * skipped. A sheet with no such header is passed by and said so; every other sheet is read (B6).
 * Over the row limit in force, nothing is sent and the limit is said: no row is cut silently.
 */
export function boqTables(
  tables: readonly { sheet: string | null; lines: readonly TableLine[] }[],
  locale: Locale = 'en',
  limits: BoqFileLimits = SHIPPED,
): BoqFile {
  const t = translator(locale, libAccountBoqFile);
  const found = tables.map((table) => ({ table, header: headerOf(table.lines) }));
  if (found.every((f) => f.header === null)) return fileProblem(t('noHeader'));
  const count = found.reduce((n, f) => n + (f.header?.body.length ?? 0), 0);
  if (count === 0) return fileProblem(t('noRows'));
  if (count > limits.maxRows) return fileProblem(t('tooManyRows', { max: limits.maxRows, count }));
  const read = found.reduce(
    (file, { table, header }) => (header ? readTable(file, header, table.sheet, t) : file),
    fileProblem(null),
  );
  const sheets = found.flatMap(({ table, header }) =>
    table.sheet === null
      ? []
      : [{ name: table.sheet, rows: header?.body.length ?? 0, read: header !== null }],
  );
  return { ...read, sheets };
}

/** One table, as a CSV or a paste is (no sheet). */
export const boqRows = (
  table: readonly TableLine[],
  locale: Locale = 'en',
  limits: BoqFileLimits = SHIPPED,
): BoqFile => boqTables([{ sheet: null, lines: table }], locale, limits);

const tooLarge = (locale: Locale) =>
  fileProblem(
    translator(locale, libAccountBoqFile)('tooLarge', { mb: MAX_BOQ_BYTES / 1024 / 1024 }),
  );

/** A CSV, or tab-separated rows as pasted from Excel. */
export function readBoqText(
  text: string,
  locale: Locale = 'en',
  limits: BoqFileLimits = SHIPPED,
): BoqFile {
  if (new TextEncoder().encode(text).length > MAX_BOQ_BYTES) return tooLarge(locale);
  const lines = (text.startsWith(BOM) ? text.slice(1) : text)
    .split(/\r?\n/)
    .map((raw, index) => ({ raw, line: index + 1 }))
    .filter(({ raw }) => raw.trim() !== '');
  if (lines.length === 0) return fileProblem(translator(locale, libAccountBoqFile)('empty'));
  const separator = lines[0]!.raw.includes('\t') ? '\t' : ',';
  return boqRows(
    lines.map(({ raw, line }) => ({ line, cells: cells(raw, separator) })),
    locale,
    limits,
  );
}

/** A sheet's cells as lines: text, and which cells were numbers (B7 reads text only). */
const sheetLines = (sheet: readonly (readonly Cell[])[]): TableLine[] =>
  sheet.map((row, i) => ({
    line: i + 1,
    cells: row.map(cellText),
    numbers: row.map((c) => typeof c === 'number'),
  }));

/** One workbook sheet's cells, its name unknown. */
export function readBoqSheet(
  sheet: readonly (readonly Cell[])[],
  locale: Locale = 'en',
  limits: BoqFileLimits = SHIPPED,
): BoqFile {
  return boqRows(sheetLines(sheet), locale, limits);
}

/** A workbook's sheets as `read-excel-file`'s default export gives them. */
export type WorkbookSheets = readonly { sheet: string; data: readonly (readonly Cell[])[] }[];

/** B6: every sheet of a workbook, each row with its sheet's name. */
export function readBoqWorkbook(
  sheets: WorkbookSheets,
  locale: Locale = 'en',
  limits: BoqFileLimits = SHIPPED,
): BoqFile {
  return boqTables(
    sheets.map((s) => ({ sheet: s.sheet.slice(0, MAX_SHEET_NAME), lines: sheetLines(s.data) })),
    locale,
    limits,
  );
}

/** A chosen file: `.xlsx` through the workbook reader (every sheet), anything else as text. */
export async function readBoqFile(
  file: Blob & { name: string },
  readWorkbook: (file: Blob) => Promise<WorkbookSheets>,
  locale: Locale = 'en',
  limits: BoqFileLimits = SHIPPED,
): Promise<BoqFile> {
  if (file.size > MAX_BOQ_BYTES) return tooLarge(locale);
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    return readBoqText(await file.text(), locale, limits);
  }
  try {
    return readBoqWorkbook(await readWorkbook(file), locale, limits);
  } catch {
    return fileProblem(translator(locale, libAccountBoqFile)('unreadable'));
  }
}

/** A kept row's source as the BOQ's page has it (core-api's `RowDto.source`). */
export interface KeptSource {
  sheet: string | null;
  line: number | null;
  cells: Partial<Record<Column, string | null>>;
}

/**
 * B6: whether a file chosen to resume is the one uploaded: its first rows read as the kept ones
 * (sheet, line and the cells as written), not only the same count.
 */
export function sameKeptRows(
  rows: readonly BoqRowBody[],
  kept: readonly (KeptSource | null)[],
): boolean {
  return kept.every((k, i) => {
    const row = rows[i];
    if (!row || !k) return false;
    return (
      row.source.sheet === k.sheet &&
      row.source.line === k.line &&
      BOQ_COLUMNS.every((c) => (row.source.cells[c] ?? '') === (k.cells[c] ?? ''))
    );
  });
}

/** §4, B6: the rows in batches of `size`, each with its first row number. */
export function batchesOf<T>(rows: readonly T[], size: number): { fromRowNo: number; rows: T[] }[] {
  const out: { fromRowNo: number; rows: T[] }[] = [];
  for (let i = 0; i < rows.length; i += size) {
    out.push({ fromRowNo: i + 1, rows: rows.slice(i, i + size) });
  }
  return out;
}

/** B6, B9: what Media keeps as a BOQ's file (media purposes.ts `boq_source`). */
export const BOQ_SOURCE_TYPES: readonly string[] = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'application/pdf',
];

/** B9: a PDF's most, as Media's `boq_source` takes it; the AI reads it, not the browser. */
const MAX_BOQ_PDF_BYTES = 10 * 1024 * 1024;

/** The most a kept file of this type may be: a PDF Media's limit, a workbook or CSV §7's. */
export const maxSourceBytes = (type: string) =>
  type === 'application/pdf' ? MAX_BOQ_PDF_BYTES : MAX_BOQ_BYTES;

/** B6, B9: the type a kept file is uploaded as (Media's `boq_source`); null for one not kept. */
export function sourceTypeOf(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return /\.(csv|tsv|txt)$/.test(lower) ? 'text/csv' : null;
}
