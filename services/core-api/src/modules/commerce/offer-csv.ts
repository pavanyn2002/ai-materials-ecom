// The file sync's reader (docs/design/offers.md §4, O8): a CSV (or tab-separated, as pasted from
// a spreadsheet) with a header naming its columns, one offer per row, each row its whole state.
// Every problem of every row is named; nothing here knows the catalogue or the seller. Pure.
import { Money } from '@platform/kernel';
import {
  DEFAULT_LEAD_DAYS,
  LOCATION_CODE,
  OFFER_STATUSES,
  type OfferProblem,
  type OfferStatus,
  type OfferTerms,
} from './offer-rules';
import { PRICE_UNITS, type PriceUnit } from './rules';

export const SYNC_COLUMNS = [
  'sku',
  'location_code',
  'price',
  'mrp',
  'stock',
  'lead_days',
  'min_quantity',
  'max_quantity',
  'unit',
  'low_stock_at',
  'status',
] as const;
type Column = (typeof SYNC_COLUMNS)[number];
const REQUIRED: readonly Column[] = ['sku', 'location_code', 'price'];

/** Q10: one seller's city range per file. */
export const MAX_SYNC_ROWS = 500;
export const MAX_SYNC_BYTES = 256 * 1024;
/** The catalogue's SKU (catalogue.md I2). */
const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
const RUPEES = /^\d{1,11}(\.\d{1,2})?$/;
const COUNT = /^\d{1,8}$/;

/** A row's terms as the file gives them; a null unit keeps the offer's own (NOS when new). */
export type FileTerms = Omit<OfferTerms, 'unit'> & { unit: PriceUnit | null };

export interface SyncRow {
  /** The line in the file, the header being line 1. */
  line: number;
  sku: string;
  locationCode: string;
  /** Null when a cell could not be read; the problems say which. */
  terms: FileTerms | null;
  problems: OfferProblem[];
}

export interface ReadFile {
  rows: SyncRow[];
  /** Problems with the file as a whole; when there are any, no row is read. */
  problems: OfferProblem[];
}

/** Splits one line, honouring double quotes ("1,200.50", "a ""quoted"" word"). */
function cells(line: string, separator: string): string[] {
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

const fileProblem = (code: string, message: string): ReadFile => ({
  rows: [],
  problems: [{ field: 'file', code, message }],
});

/** The header's columns, or why it cannot be read. */
function headerOf(raw: string, separator: string): Column[] | OfferProblem {
  const names = cells(raw, separator).map((name) => name.toLowerCase().replace(/[\s-]+/g, '_'));
  const unknown = names.filter((name) => !(SYNC_COLUMNS as readonly string[]).includes(name));
  if (unknown.length > 0) {
    return {
      field: 'file',
      code: 'unknown_column',
      message: `Unknown columns: ${unknown.join(', ')}. Use ${SYNC_COLUMNS.join(', ')}.`,
    };
  }
  const repeated = names.filter((name, i) => names.indexOf(name) !== i);
  if (repeated.length > 0) {
    return {
      field: 'file',
      code: 'duplicate_column',
      message: `Columns named twice: ${[...new Set(repeated)].join(', ')}.`,
    };
  }
  const missing = REQUIRED.filter((name) => !names.includes(name));
  if (missing.length > 0) {
    return {
      field: 'file',
      code: 'missing_column',
      message: `The header needs ${missing.join(', ')}.`,
    };
  }
  return names as Column[];
}

/** Rupees with at most two decimals and optional thousands commas, as paise; null if not. */
function paiseOf(raw: string): bigint | null {
  const plain = raw.replace(/,/g, '');
  return RUPEES.test(plain) ? Money.ofRupees(plain).amountPaise : null;
}

const countOf = (raw: string): number | null => (COUNT.test(raw) ? Number(raw) : null);

/** One row's cells read into terms, every unreadable cell named. */
function readRow(
  line: number,
  value: (column: Column) => string,
  extra: boolean,
  defaultLeadDays: number,
): SyncRow {
  const problems: OfferProblem[] = [];
  const add = (field: string, message: string) =>
    problems.push({ field, code: field === 'row' ? 'row_too_long' : `${field}_invalid`, message });
  if (extra) add('row', 'This row has more cells than the header has columns.');

  const sku = value('sku').toUpperCase();
  const locationCode = value('location_code').toUpperCase();
  if (!SKU.test(sku)) add('sku', 'The SKU is 3 to 40 capital letters, digits or hyphens.');
  if (!LOCATION_CODE.test(locationCode)) {
    add('location_code', 'The location code is 1 to 20 capital letters, digits or hyphens.');
  }

  // Only whether each cell reads here; ranges and the MRP are offerProblems' (offer-rules.ts).
  const price = paiseOf(value('price'));
  if (price === null) add('price', 'The price is rupees with at most two decimals.');
  const mrpRaw = value('mrp');
  const mrp = mrpRaw === '' ? null : paiseOf(mrpRaw);
  if (mrpRaw !== '' && mrp === null) {
    add('mrp', 'The MRP is rupees with at most two decimals, or left empty.');
  }
  /** A whole number cell: its value, its default when empty, or a problem. */
  const counted = (column: Column, blank: number | null, message: string) => {
    const raw = value(column);
    if (raw === '') return blank;
    const n = countOf(raw);
    if (n === null) add(column, message);
    return n;
  };
  const stock = counted('stock', null, 'Stock is a whole number, or empty when not tracked.');
  const leadDays = counted('lead_days', defaultLeadDays, 'Lead days are a whole number.');
  const minQuantity = counted('min_quantity', 1, 'The minimum is a whole number.');
  const maxQuantity = counted('max_quantity', null, 'The maximum is a whole number, or empty.');
  const lowStock = counted(
    'low_stock_at',
    null,
    'The low-stock level is a whole number, or empty.',
  );
  const unitRaw = value('unit').toUpperCase();
  const unit = unitRaw === '' ? null : unitRaw;
  if (unit !== null && !(PRICE_UNITS as readonly string[]).includes(unit)) {
    add('unit', `The unit is one of ${PRICE_UNITS.join(', ')}.`);
  }
  const status = value('status').toLowerCase() || 'active';
  if (!(OFFER_STATUSES as readonly string[]).includes(status)) {
    add('status', 'The status is active or withdrawn.');
  }
  const terms: FileTerms | null =
    problems.length === 0
      ? {
          pricePaise: price!,
          mrpPaise: mrp,
          unit: unit as PriceUnit | null,
          leadDays: leadDays!,
          minQuantity: minQuantity!,
          maxQuantity,
          stock,
          lowStockThreshold: lowStock,
          status: status as OfferStatus,
        }
      : null;
  // Field order is the column order, whatever order the header used.
  const rank = (field: string) => (field === 'row' ? -1 : SYNC_COLUMNS.indexOf(field as Column));
  problems.sort((a, b) => rank(a.field) - rank(b.field));
  return { line, sku, locationCode, terms, problems };
}

/** O8: the file read row by row; a SKU and location pair appears once (the first row counts). */
export function readOfferCsv(text: string, defaultLeadDays = DEFAULT_LEAD_DAYS): ReadFile {
  if (text.length > MAX_SYNC_BYTES) {
    return fileProblem('too_large', `A file is at most ${MAX_SYNC_BYTES / 1024} KB; split it.`);
  }
  const lines = text
    .split(/\r?\n/)
    .map((raw, index) => ({ raw, line: index + 1 }))
    .filter(({ raw }) => raw.trim() !== '');
  const [header, ...body] = lines;
  if (!header) return fileProblem('empty', 'The file is empty: a header and rows are needed.');
  const separator = header.raw.includes('\t') ? '\t' : ',';
  const columns = headerOf(header.raw, separator);
  if (!Array.isArray(columns)) return { rows: [], problems: [columns] };
  if (body.length === 0) return fileProblem('no_rows', 'The file has a header but no rows.');
  if (body.length > MAX_SYNC_ROWS) {
    return fileProblem('too_many_rows', `At most ${MAX_SYNC_ROWS} rows a file; split it.`);
  }
  const seen = new Map<string, number>();
  const rows = body.map(({ raw, line }) => {
    const values = cells(raw, separator);
    const at = new Map(columns.map((column, i) => [column, values[i] ?? '']));
    const row = readRow(
      line,
      (column) => at.get(column) ?? '',
      values.length > columns.length,
      defaultLeadDays,
    );
    const key = `${row.sku}@${row.locationCode}`;
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      return {
        ...row,
        terms: null,
        problems: [
          {
            field: 'sku',
            code: 'duplicate',
            message: `${row.sku} at ${row.locationCode} is already on line ${earlier}; each appears once.`,
          },
          ...row.problems,
        ],
      };
    }
    seen.set(key, line);
    return row;
  });
  return { rows, problems: [] };
}
