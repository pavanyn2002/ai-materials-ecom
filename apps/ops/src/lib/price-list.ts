// An anchor seller's price list as Ops load it (materials-orders.md §2, §5; D16): one item from
// a form, or many pasted as CSV, checked here before core-api sees them. Pure: unit-tested.
import { paiseFromRupees, rupeesInput } from './money';

/** GST unit quantity codes a price list sells in (core-api's PRICE_UNITS). */
export const PRICE_UNITS = [
  'NOS',
  'PCS',
  'BOX',
  'BAG',
  'ROL',
  'SET',
  'LTR',
  'KGS',
  'SQF',
  'SQM',
  'MTR',
] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const PRICE_STATUSES = ['active', 'withdrawn'] as const;
export type PriceStatus = (typeof PRICE_STATUSES)[number];

/** What one `PUT /admin/commerce/price-list` takes. */
export const MAX_PRICE_ITEMS = 500;
const MAX_MIN_QUANTITY = 100_000;

/** Catalogue variant ids: `var_` and a ULID. The list is keyed by them, not by SKU. */
export const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

export interface PriceItemInput {
  variantId: string;
  pricePaise: string;
  unit: PriceUnit;
  minQuantity: number;
  status: PriceStatus;
}

export interface PriceItemFields {
  variantId: string;
  /** Rupees per unit, excluding GST, delivery in the city included. */
  price: string;
  unit: string;
  minQuantity?: string | undefined;
  status?: string | undefined;
}

export type ParsedItem = { ok: true; item: PriceItemInput } | { ok: false; problems: string[] };

export const CSV_COLUMNS = ['variant_id', 'price_rupees', 'unit', 'min_quantity', 'status'];

const PROBLEM = {
  variant: 'The variant id looks like var_ followed by 26 letters and digits.',
  price: 'The price is rupees above zero, with at most two decimals.',
  unit: `The unit is one of ${PRICE_UNITS.join(', ')}.`,
  minimum: `The minimum quantity is a whole number from 1 to ${MAX_MIN_QUANTITY}.`,
  status: 'The status is active or withdrawn.',
};

const isUnit = (value: string): value is PriceUnit =>
  (PRICE_UNITS as readonly string[]).includes(value);
const isStatus = (value: string): value is PriceStatus =>
  (PRICE_STATUSES as readonly string[]).includes(value);

function minimumOf(raw: string): number | null {
  if (raw === '') return 1;
  if (!/^\d{1,6}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= MAX_MIN_QUANTITY ? value : null;
}

/** One item from a form or a CSV line; every problem named. */
export function parsePriceItem(fields: PriceItemFields): ParsedItem {
  const variantId = fields.variantId.trim();
  const pricePaise = paiseFromRupees(fields.price);
  const unit = fields.unit.trim().toUpperCase();
  const minQuantity = minimumOf((fields.minQuantity ?? '').trim());
  const status = (fields.status ?? '').trim().toLowerCase() || 'active';
  const problems = [
    VARIANT_ID.test(variantId) ? null : PROBLEM.variant,
    pricePaise ? null : PROBLEM.price,
    isUnit(unit) ? null : PROBLEM.unit,
    minQuantity === null ? PROBLEM.minimum : null,
    isStatus(status) ? null : PROBLEM.status,
  ].filter((p): p is string => p !== null);
  if (problems.length > 0 || !pricePaise || !isUnit(unit) || minQuantity === null) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    item: { variantId, pricePaise, unit, minQuantity, status: status as PriceStatus },
  };
}

/** Splits one CSV or TSV line, honouring double quotes ("1,200.50", "a ""quoted"" word"). */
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
      out.push(cell);
      cell = '';
    } else cell += char;
  }
  out.push(cell);
  return out;
}

export interface CsvProblem {
  /** The line in the pasted text, from 1; 0 for the paste as a whole. */
  line: number;
  message: string;
}

export interface ParsedCsv {
  items: PriceItemInput[];
  problems: CsvProblem[];
}

/**
 * Many items pasted as CSV (or tab-separated from a spreadsheet), one per line:
 * `variant_id, price_rupees, unit, min_quantity, status`; the last two may be left empty. A
 * first line naming the columns is skipped.
 */
export function parsePriceCsv(text: string): ParsedCsv {
  const lines = text
    .split(/\r?\n/)
    .map((raw, index) => ({ raw, line: index + 1 }))
    .filter(({ raw }) => raw.trim() !== '');
  const [first] = lines;
  const body = first && /variant/i.test(first.raw) ? lines.slice(1) : lines;
  if (body.length === 0)
    return { items: [], problems: [{ line: 0, message: 'Paste at least one line.' }] };
  if (body.length > MAX_PRICE_ITEMS) {
    return {
      items: [],
      problems: [
        { line: 0, message: `Send at most ${MAX_PRICE_ITEMS} lines at once; split the list.` },
      ],
    };
  }
  const items: PriceItemInput[] = [];
  const problems: CsvProblem[] = [];
  const seen = new Map<string, number>();
  for (const { raw, line } of body) {
    const [variantId = '', price = '', unit = '', minQuantity, status] = cells(
      raw,
      raw.includes('\t') ? '\t' : ',',
    );
    const id = variantId.trim();
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      problems.push({
        line,
        message: `${id} is already on line ${earlier}; each variant appears once.`,
      });
      continue;
    }
    if (id) seen.set(id, line);
    const parsed = parsePriceItem({ variantId, price, unit, minQuantity, status });
    if (parsed.ok) items.push(parsed.item);
    else problems.push(...parsed.problems.map((message) => ({ line, message })));
  }
  return { items, problems };
}

/** A list as CSV in the same columns, to copy, change and paste back. */
export function priceCsv(items: readonly PriceItemInput[]): string {
  const rows = items.map((i) =>
    [i.variantId, rupeesInput(i.pricePaise), i.unit, String(i.minQuantity), i.status].join(','),
  );
  return `${[CSV_COLUMNS.join(','), ...rows].join('\n')}\n`;
}
