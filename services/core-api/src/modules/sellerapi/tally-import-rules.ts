// Tally's Stock Summary read back (docs/design/seller-api.md §6.4, Q10): its items from the XML or
// CSV export, each matched by SKU to an offer at the chosen location, and the preview of what an
// import would change. Parsing is XXE-safe (xml-parse.ts) and bounded (T2).
import { childElements, parseXml, textOf, XmlRefused, type XmlElement } from './xml-parse';

export const MAX_IMPORT_CHARS = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5_000;
export const MAX_ON_HAND = 1_000_000;

/** One item row as Tally exported it, before matching. */
export interface StockRow {
  line: number;
  name: string;
  quantity: string;
  rate: string;
}

export class ImportFileInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportFileInvalid';
  }
}

/** The XML export: each DSPACCNAME (its DSPDISPNAME) followed by its DSPSTKINFO/DSPSTKCL. */
export function readStockSummaryXml(text: string): StockRow[] {
  let root: XmlElement;
  try {
    root = parseXml(text, { maxChars: MAX_IMPORT_CHARS, maxDepth: 32, maxElements: 200_000 });
  } catch (error) {
    if (error instanceof XmlRefused) {
      throw new ImportFileInvalid(`This XML file was refused (${error.reason}).`);
    }
    throw error;
  }
  const rows: StockRow[] = [];
  const children = childElements(root);
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (child.name !== 'DSPACCNAME') continue;
    const name = textOf(childElements(child, 'DSPDISPNAME')[0]);
    const info = children[i + 1]?.name === 'DSPSTKINFO' ? children[i + 1] : undefined;
    const closing = info ? childElements(info, 'DSPSTKCL')[0] : undefined;
    rows.push({
      line: rows.length + 1,
      name,
      quantity: closing ? textOf(childElements(closing, 'DSPCLQTY')[0]) : '',
      rate: closing ? textOf(childElements(closing, 'DSPCLRATE')[0]) : '',
    });
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new ImportFileInvalid(`A file may hold at most ${MAX_IMPORT_ROWS} items.`);
    }
  }
  if (rows.length === 0) {
    throw new ImportFileInvalid('No stock items were found: export the Stock Summary as XML.');
  }
  return rows;
}

/** RFC 4180 rows: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i]!;
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const norm = (cell: string | undefined) => (cell ?? '').trim().toLowerCase();

/**
 * The CSV export: title rows, then a header with *Particulars* and *Quantity* (on that row or the
 * next, under *Closing Balance*), then items until *Grand Total*.
 */
export function readStockSummaryCsv(text: string): StockRow[] {
  if (text.length > MAX_IMPORT_CHARS) throw new ImportFileInvalid('This file is larger than 2 MB.');
  const all = csvRows(text);
  const head = all.findIndex((r) => r.some((c) => norm(c) === 'particulars'));
  if (head === -1) {
    throw new ImportFileInvalid('No Particulars column was found: export the Stock Summary.');
  }
  const nameCol = all[head]!.findIndex((c) => norm(c) === 'particulars');
  const columns = (r: string[] | undefined) => ({
    quantity: (r ?? []).findIndex((c) => norm(c).includes('quantity')),
    rate: (r ?? []).findIndex((c) => norm(c).includes('rate')),
  });
  let cols = columns(all[head]);
  let first = head + 1;
  if (cols.quantity === -1) {
    cols = columns(all[head + 1]);
    first = head + 2;
  }
  if (cols.quantity === -1) throw new ImportFileInvalid('No Quantity column was found.');
  const rows: StockRow[] = [];
  for (let i = first; i < all.length; i += 1) {
    const r = all[i]!;
    const name = (r[nameCol] ?? '').trim();
    if (!name) continue;
    if (norm(name) === 'grand total') break;
    rows.push({
      line: i + 1,
      name,
      quantity: (r[cols.quantity] ?? '').trim(),
      rate: cols.rate === -1 ? '' : (r[cols.rate] ?? '').trim(),
    });
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new ImportFileInvalid(`A file may hold at most ${MAX_IMPORT_ROWS} items.`);
    }
  }
  if (rows.length === 0) throw new ImportFileInvalid('No stock items were found under the header.');
  return rows;
}

/**
 * A closing quantity as Tally writes it (`120 Nos`, `1,200.000 Box`, empty for none): whole
 * units from 0 to 1,000,000, or null when it is not one.
 */
export function quantityOf(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return 0;
  const match = /^(-?)([\d,]*\d)(?:\.(\d+))?(?:\s|$|[A-Za-z=])/.exec(`${trimmed} `);
  if (!match || match[1] === '-') return null;
  if (match[3] && /[1-9]/.test(match[3])) return null;
  const value = Number(match[2]!.replace(/,/g, ''));
  return Number.isSafeInteger(value) && value <= MAX_ON_HAND ? value : null;
}

/** A rate as Tally writes it (`450.00/Nos`, `1,250.5`): paise, null when empty or zero. */
export function ratePaiseOf(raw: string): bigint | null | 'invalid' {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const match = /^([\d,]*\d)(?:\.(\d{1,4}))?(?:\s*\/.*)?$/.exec(trimmed);
  if (!match) return 'invalid';
  const rupees = BigInt(match[1]!.replace(/,/g, ''));
  const fraction = (match[2] ?? '').padEnd(4, '0');
  // Half up to the paisa.
  const paise = rupees * 100n + BigInt(fraction.slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1n : 0n);
  if (paise === 0n) return null;
  return paise > 10_000_000_000n ? 'invalid' : paise;
}

/** Q10: a Tally item matches an offer whose SKU equals its name, case and spaces ignored. */
export const skuKey = (value: string): string => value.replace(/\s+/g, '').toUpperCase();

export const PREVIEW_OUTCOMES = [
  'update',
  'unchanged',
  'unmatched',
  'invalid',
  'duplicate',
] as const;
export type PreviewOutcome = (typeof PREVIEW_OUTCOMES)[number];

export interface PreviewRow {
  line: number;
  name: string;
  offerId: string | null;
  sku: string | null;
  quantity: number | null;
  currentOnHand: number | null;
  currentPricePaise: string | null;
  newOnHand: number | null;
  newPricePaise: string | null;
  outcome: PreviewOutcome;
  problem: string | null;
}

export interface MatchableOffer {
  id: string;
  sku: string;
  stockTracked: boolean;
  onHand: number;
  pricePaise: bigint;
}

/** §6.4: what each row would do at this location. */
export function previewRows(
  rows: readonly StockRow[],
  offers: readonly MatchableOffer[],
  applyPrices: boolean,
): PreviewRow[] {
  const bySku = new Map(offers.map((o) => [skuKey(o.sku), o]));
  const seen = new Set<string>();
  return rows.map((row): PreviewRow => {
    const base = {
      line: row.line,
      name: row.name.slice(0, 200),
      offerId: null,
      sku: null,
      quantity: null,
      currentOnHand: null,
      currentPricePaise: null,
      newOnHand: null,
      newPricePaise: null,
    };
    const offer = bySku.get(skuKey(row.name));
    if (!offer) {
      return { ...base, outcome: 'unmatched', problem: 'No offer here has this SKU.' };
    }
    const matched = {
      ...base,
      offerId: offer.id,
      sku: offer.sku,
      currentOnHand: offer.stockTracked ? offer.onHand : null,
      currentPricePaise: String(offer.pricePaise),
    };
    if (seen.has(offer.id)) {
      return { ...matched, outcome: 'duplicate', problem: 'This SKU is in the file twice.' };
    }
    seen.add(offer.id);
    const quantity = quantityOf(row.quantity);
    if (quantity === null) {
      return {
        ...matched,
        outcome: 'invalid',
        problem: `“${row.quantity}” is not a whole quantity from 0 to ${MAX_ON_HAND}.`,
      };
    }
    const rate = applyPrices ? ratePaiseOf(row.rate) : null;
    if (rate === 'invalid') {
      return { ...matched, quantity, outcome: 'invalid', problem: `“${row.rate}” is not a rate.` };
    }
    const stockChanges = !offer.stockTracked || offer.onHand !== quantity;
    const priceChanges = rate !== null && rate !== offer.pricePaise;
    return {
      ...matched,
      quantity,
      newOnHand: quantity,
      newPricePaise: priceChanges ? String(rate) : null,
      outcome: stockChanges || priceChanges ? 'update' : 'unchanged',
      problem: null,
    };
  });
}
