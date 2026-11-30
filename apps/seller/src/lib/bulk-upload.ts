// The bulk upload in the browser (docs/design/seller-hub.md §4.1, S5): the seller's file read into
// rows with every problem visible without the catalogue, the rows core-api takes, and the report
// that joins core-api's answer to the seller's own lines (and its CSV). Pure: unit-tested.

/** The columns that find the product; `seller_sku` is only echoed back. */
export const KEY_COLUMNS = ['seller_sku', 'sku', 'gtin', 'brand', 'model'] as const;
/** The offer's columns, as R1-12's file sync reads them (offers.md §4). */
export const OFFER_COLUMNS = [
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
type Known = (typeof KEY_COLUMNS)[number] | (typeof OFFER_COLUMNS)[number];
const KNOWN: readonly string[] = [...KEY_COLUMNS, ...OFFER_COLUMNS];

/** Names sellers' own sheets use for the same columns. */
const ALIASES: Record<string, Known> = {
  barcode: 'gtin',
  ean: 'gtin',
  location: 'location_code',
  your_sku: 'seller_sku',
  low_stock: 'low_stock_at',
};

/** Q11: R1-12's limits. */
export const MAX_ROWS = 500;
export const MAX_BYTES = 256 * 1024;
const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** The byte-order mark spreadsheets put at the start of a UTF-8 CSV. */
const BOM = String.fromCharCode(0xfeff);
const MAX_ATTRIBUTES = 60;

/** The longest each cell may be (core-api's limits): a longer one is the seller's to shorten. */
const LIMITS: Record<string, number> = {
  seller_sku: 60,
  sku: 40,
  gtin: 20,
  brand: 120,
  model: 200,
  location_code: 20,
  price: 20,
  mrp: 20,
  stock: 12,
  lead_days: 4,
  min_quantity: 10,
  max_quantity: 10,
  unit: 10,
  low_stock_at: 12,
  status: 12,
};
const ATTRIBUTE_LIMIT = 200;

export interface Problem {
  field: string;
  code: string;
  message: string;
}

/** A row as core-api's upload takes it. */
export interface UploadRowBody {
  line: number;
  sellerSku?: string;
  sku?: string;
  gtin?: string;
  brand?: string;
  model?: string;
  attributes: Record<string, string>;
  locationCode: string;
  price: string;
  mrp?: string;
  stock?: string;
  leadDays?: string;
  minQuantity?: string;
  maxQuantity?: string;
  unit?: string;
  lowStockAt?: string;
  status?: string;
}

export interface ParsedRow {
  line: number;
  /** What the seller wrote to find the product, for the report. */
  label: string;
  sellerSku: string | null;
  /** Null when the row has problems of its own and is not sent. */
  body: UploadRowBody | null;
  problems: Problem[];
}

export interface ParsedFile {
  rows: ParsedRow[];
  /** Problems with the file as a whole; when there are any, nothing is sent. */
  problems: Problem[];
  attributeColumns: string[];
}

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

/** A header as a column key: `Low stock at` → `low_stock_at`, `Barcode` → `gtin`. */
export function columnKey(header: string): string {
  const key = header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return ALIASES[key] ?? key;
}

const fileProblem = (code: string, message: string): ParsedFile => ({
  rows: [],
  problems: [{ field: 'file', code, message }],
  attributeColumns: [],
});

/** The header's columns, or why they cannot be used. */
function readHeader(raw: string, separator: string): string[] | Problem {
  const names = cells(raw, separator).map(columnKey);
  const bad = names.filter((n) => !KNOWN.includes(n) && !ATTRIBUTE_KEY.test(n));
  if (bad.length > 0 || names.includes('')) {
    return {
      field: 'file',
      code: 'column_invalid',
      message: `Columns are named with letters, digits and underscores, starting with a letter: rename ${bad.filter(Boolean).join(', ') || 'the empty one'}.`,
    };
  }
  const repeated = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (repeated.length > 0) {
    return {
      field: 'file',
      code: 'duplicate_column',
      message: `Columns named twice: ${repeated.join(', ')}.`,
    };
  }
  const missing = (['location_code', 'price'] as const).filter((n) => !names.includes(n));
  if (missing.length > 0) {
    return {
      field: 'file',
      code: 'missing_column',
      message: `The header needs ${missing.join(' and ')}.`,
    };
  }
  const findsProduct =
    names.includes('sku') ||
    names.includes('gtin') ||
    (names.includes('brand') && names.includes('model'));
  if (!findsProduct) {
    return {
      field: 'file',
      code: 'missing_column',
      message: 'The header needs sku, gtin, or brand and model, to find each product.',
    };
  }
  const attributes = names.filter((n) => !KNOWN.includes(n));
  if (attributes.length > MAX_ATTRIBUTES) {
    return {
      field: 'file',
      code: 'too_many_columns',
      message: `At most ${MAX_ATTRIBUTES} attribute columns.`,
    };
  }
  return names;
}

/** How the report names a row: its SKU, barcode, or brand and model. */
function labelOf(value: (column: string) => string): string {
  const brandModel = [value('brand'), value('model')].filter(Boolean).join(' ');
  return value('sku') || value('gtin') || brandModel || '(no product named)';
}

const camel = (column: string) => column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function readRow(line: number, columns: string[], raw: string[]): ParsedRow {
  const at = new Map(columns.map((column, i) => [column, raw[i] ?? '']));
  const value = (column: string) => at.get(column)?.trim() ?? '';
  const problems: Problem[] = [];
  if (raw.length > columns.length && raw.slice(columns.length).some((c) => c !== '')) {
    problems.push({
      field: 'row',
      code: 'row_too_long',
      message: 'This row has more cells than the header has columns.',
    });
  }
  for (const column of columns) {
    const limit = LIMITS[column] ?? ATTRIBUTE_LIMIT;
    if (value(column).length > limit) {
      problems.push({
        field: column,
        code: 'too_long',
        message: `${column} is at most ${limit} characters.`,
      });
    }
  }
  if (!value('location_code')) {
    problems.push({
      field: 'location_code',
      code: 'location_missing',
      message: 'Give the pickup address code.',
    });
  }
  if (!value('price')) {
    problems.push({ field: 'price', code: 'price_missing', message: 'Give the price in rupees.' });
  }
  const sellerSku = value('seller_sku') || null;
  const label = labelOf(value);
  if (problems.length > 0) return { line, label, sellerSku, body: null, problems };
  const given = columns.filter((column) => value(column) !== '');
  const known = given.filter((column) => KNOWN.includes(column));
  const body = {
    ...Object.fromEntries(known.map((column) => [camel(column), value(column)])),
    line,
    attributes: Object.fromEntries(
      given.filter((column) => !KNOWN.includes(column)).map((column) => [column, value(column)]),
    ),
    locationCode: value('location_code'),
    price: value('price'),
  } as UploadRowBody;
  return { line, label, sellerSku, body, problems: [] };
}

/** The seller's file read row by row (CSV, or tab-separated as pasted from a spreadsheet). */
export function readUpload(text: string): ParsedFile {
  if (new TextEncoder().encode(text).length > MAX_BYTES) {
    return fileProblem('too_large', `A file is at most ${MAX_BYTES / 1024} KB; split it.`);
  }
  const lines = (text.startsWith(BOM) ? text.slice(1) : text)
    .split(/\r?\n/)
    .map((raw, index) => ({ raw, line: index + 1 }))
    .filter(({ raw }) => raw.trim() !== '');
  const [header, ...body] = lines;
  if (!header)
    return fileProblem('empty', 'The file is empty: the template’s header and rows are needed.');
  const separator = header.raw.includes('\t') ? '\t' : ',';
  const columns = readHeader(header.raw, separator);
  if (!Array.isArray(columns)) return { rows: [], problems: [columns], attributeColumns: [] };
  if (body.length === 0) return fileProblem('no_rows', 'The file has a header but no rows.');
  if (body.length > MAX_ROWS) {
    return fileProblem('too_many_rows', `At most ${MAX_ROWS} rows a file; split it.`);
  }
  return {
    rows: body.map(({ raw, line }) => readRow(line, columns, cells(raw, separator))),
    problems: [],
    attributeColumns: columns.filter((c) => !KNOWN.includes(c)),
  };
}

/** The rows to send: those without problems of their own. */
export const sendable = (file: ParsedFile): UploadRowBody[] =>
  file.rows.flatMap((row) => (row.body ? [row.body] : []));

export type Outcome =
  'create' | 'update' | 'unchanged' | 'created' | 'updated' | 'failed' | 'unmatched' | 'not_sent';

/** core-api's answer for one row (seller-hub.md §4.1). */
export interface UploadResult {
  line: number;
  matchedBy: 'sku' | 'gtin' | 'brand_model' | null;
  sku: string | null;
  title: string | null;
  outcome: Exclude<Outcome, 'not_sent'>;
  offerId: string | null;
  problems: Problem[];
}

export interface ReportRow {
  line: number;
  label: string;
  sellerSku: string | null;
  /** The brand, model and barcode the row gave, to propose a product none matched (Q6). */
  brand: string | null;
  model: string | null;
  gtin: string | null;
  matchedBy: UploadResult['matchedBy'];
  sku: string | null;
  title: string | null;
  outcome: Outcome;
  offerId: string | null;
  problems: Problem[];
}

export interface Report {
  rows: ReportRow[];
  counts: { create: number; update: number; unchanged: number; failed: number; unmatched: number };
}

/** S5: every row of the file, with core-api's answer or its own problems, in line order. */
export function buildReport(file: ParsedFile, results: readonly UploadResult[]): Report {
  const byLine = new Map(results.map((r) => [r.line, r]));
  const rows = file.rows.map((row): ReportRow => {
    const result = row.body ? byLine.get(row.line) : undefined;
    return {
      line: row.line,
      label: row.label,
      sellerSku: row.sellerSku,
      brand: row.body?.brand ?? null,
      model: row.body?.model ?? null,
      gtin: row.body?.gtin ?? null,
      matchedBy: result?.matchedBy ?? null,
      sku: result?.sku ?? null,
      title: result?.title ?? null,
      outcome: result?.outcome ?? 'not_sent',
      offerId: result?.offerId ?? null,
      problems: result ? result.problems : row.problems,
    };
  });
  const counts = { create: 0, update: 0, unchanged: 0, failed: 0, unmatched: 0 };
  for (const row of rows) {
    if (row.outcome === 'create' || row.outcome === 'created') counts.create += 1;
    else if (row.outcome === 'update' || row.outcome === 'updated') counts.update += 1;
    else if (row.outcome === 'unchanged') counts.unchanged += 1;
    else if (row.outcome === 'unmatched') counts.unmatched += 1;
    else counts.failed += 1;
  }
  return { rows, counts };
}

/** Each outcome in words, with its tone: green listed, amber the seller's to find, red a problem. */
export const OUTCOME: Record<
  Outcome,
  { label: string; tone: 'safe' | 'you' | 'problem' | 'done' }
> = {
  create: { label: 'Will be listed', tone: 'safe' },
  created: { label: 'Listed', tone: 'safe' },
  update: { label: 'Will be updated', tone: 'safe' },
  updated: { label: 'Updated', tone: 'safe' },
  unchanged: { label: 'No change', tone: 'done' },
  failed: { label: 'Not listed', tone: 'problem' },
  unmatched: { label: 'No product found', tone: 'you' },
  not_sent: { label: 'Fix this row', tone: 'problem' },
};

/** How a row was matched, in words. */
export const MATCHED_BY: Record<NonNullable<UploadResult['matchedBy']>, string> = {
  sku: 'by SKU',
  gtin: 'by barcode',
  brand_model: 'by brand and model',
};

/** Whether applying would change anything: some row would be created or updated. */
export const hasChanges = (report: Report) => report.counts.create + report.counts.update > 0;

/**
 * A CSV cell for the report: quoted when needed, and a leading `=`, `+`, `-` or `@` defused so a
 * spreadsheet never runs a product's title as a formula.
 */
export function reportCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The report as a CSV the seller can fix rows from, or send to the catalogue team (Q6). */
export function reportCsv(report: Report): string {
  const header = [
    'line',
    'seller_sku',
    'you_gave',
    'outcome',
    'matched_by',
    'sku',
    'product',
    'problems',
  ];
  const lines = report.rows.map((row) =>
    [
      String(row.line),
      row.sellerSku ?? '',
      row.label,
      row.outcome,
      row.matchedBy ?? '',
      row.sku ?? '',
      row.title ?? '',
      row.problems.map((p) => p.message).join(' | '),
    ]
      .map(reportCell)
      .join(','),
  );
  return [header.join(','), ...lines].join('\r\n');
}
