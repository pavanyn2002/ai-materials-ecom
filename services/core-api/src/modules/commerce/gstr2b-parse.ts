// GSTR-2B files read (docs/design/gstr2b-reconciliation.md G-I4, G-I5, G-P4, §3's field mappings;
// FG-29): the portal's JSON download (`gstr2b-json/1`) and its Excel sheets saved as CSV, or read
// into CSV in the browser (`gstr2b-csv/1`). Tolerant of what the portal varies (where the sections
// sit, figures as numbers or text, a two-row header) and strict about what matters: an entry whose
// supplier GSTIN fails its check character, or that has no number, date or readable amount, is
// skipped and warned with its row, never guessed. Pure: no file is trusted beyond what it says.
import { gstinValid } from './outside-purchase-rules';
import {
  isoDate,
  numberKey,
  pairKey,
  periodOfReturn,
  rupeesToPaise,
  taxOf,
  type Gstr2bDocType,
  type Gstr2bEntry,
  type Gstr2bSection,
  type ItcAvailability,
} from './gstr2b-rules';

export const JSON_PARSER = 'gstr2b-json/1';
export const CSV_PARSER = 'gstr2b-csv/1';
/** The JSON versions the parser was written against; another is read and warned. */
const KNOWN_VERSIONS = new Set(['1.0', '1.1', '2.0', '2.1']);
/** Sections of a GSTR-2B the books never hold (G-P4): named, not read. */
const SKIPPED = ['isd', 'isda', 'impg', 'impgsez', 'ecom', 'ecoma', 'b2bcdnr', 'impgsezm'];

export const WARNING_CODES = [
  'UNKNOWN_VERSION',
  'SECTION_SKIPPED',
  'ENTRY_GSTIN_INVALID',
  'ENTRY_NUMBER_MISSING',
  'ENTRY_DATE_INVALID',
  'ENTRY_AMOUNT_INVALID',
  'VALUE_MISMATCH',
  'SUMMARY_MISMATCH',
  'DUPLICATE_ENTRY',
  'SHEET_UNKNOWN',
] as const;
export type WarningCode = (typeof WARNING_CODES)[number];
export interface ParseWarning {
  code: WarningCode;
  section: string | null;
  /** The entry's place: `supplier.document` in JSON, the row in a sheet (1 = the first). */
  row: string | null;
  detail: string | null;
}

/** An entry before it is numbered in its import. */
export type ParsedEntry = Omit<Gstr2bEntry, 'entryNo' | 'valueMismatch'>;

export interface ParsedFile {
  parser: string;
  /** What the file says of itself (JSON only). */
  gstin: string | null;
  period: string | null;
  generatedOn: string | null;
  entries: ParsedEntry[];
  warnings: ParseWarning[];
  /** The ITC summary's B2B taxes, where the JSON carries one (G-I4). */
  summaryB2bTaxPaise: bigint | null;
}

/** Why a file cannot be read at all (422 `GSTR2B_INVALID`'s reason). */
export class Gstr2bFileError extends Error {
  constructor(
    readonly reason: 'NOT_JSON' | 'NOT_CSV' | 'NO_SECTIONS',
    readonly file: string,
  ) {
    super(`${file}: ${reason}`);
  }
}

const warn = (
  code: WarningCode,
  section: string | null,
  row: string | number | null,
  detail: string | null = null,
): ParseWarning => ({ code, section, row: row === null ? null : String(row), detail });

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
};
const yes = (v: unknown): boolean => /^(y|yes|true)$/i.test(str(v) ?? '');
const itcOf = (v: unknown): ItcAvailability | null => {
  const t = (str(v) ?? '').toUpperCase();
  if (t === 'Y' || t === 'YES') return 'Y';
  if (t === 'N' || t === 'NO') return 'N';
  if (t === 'T' || t.startsWith('TEMP')) return 'T';
  return null;
};
const noteType = (v: unknown): Gstr2bDocType | null => {
  const t = (str(v) ?? '').toUpperCase();
  if (t === 'C' || t.startsWith('CREDIT')) return 'credit_note';
  if (t === 'D' || t.startsWith('DEBIT')) return 'debit_note';
  return null;
};
const AMOUNTS = ['txval', 'igst', 'cgst', 'sgst', 'cess'] as const;
type AmountKey = (typeof AMOUNTS)[number];

/** A document's amounts: its own, or its items' summed when it states none (G-I5). */
function amountsOf(doc: Raw): Record<AmountKey, bigint> | null {
  const own = AMOUNTS.some((k) => doc[k] !== undefined && doc[k] !== null);
  const items = Array.isArray(doc['items']) ? doc['items'].filter(isObject) : [];
  const out = {} as Record<AmountKey, bigint>;
  for (const k of AMOUNTS) {
    if (own || items.length === 0) {
      const raw = doc[k];
      const paise = raw === undefined || raw === null || raw === '' ? 0n : rupeesToPaise(raw);
      if (paise === null) return null;
      out[k] = paise;
    } else {
      let sum = 0n;
      for (const item of items) {
        const raw = item[k];
        const paise = raw === undefined || raw === null || raw === '' ? 0n : rupeesToPaise(raw);
        if (paise === null) return null;
        sum += paise;
      }
      out[k] = sum;
    }
  }
  return out;
}

interface Fields {
  section: Gstr2bSection;
  docType: Gstr2bDocType | null;
  supplierGstin: string | null;
  supplierName: string | null;
  number: string | null;
  date: string | null;
  originalNumber: string | null;
  originalDate: string | null;
  invoiceType: string | null;
  placeOfSupply: string | null;
  reverseCharge: boolean;
  itcAvailability: ItcAvailability | null;
  itcReason: string | null;
  value: unknown;
  amounts: Record<AmountKey, bigint> | null;
  supplierPeriod: string | null;
  supplierFiledOn: string | null;
}

/** One entry from its fields, or the warning that skips it. */
function entryOf(f: Fields, row: string): ParsedEntry | ParseWarning {
  const gstin = (f.supplierGstin ?? '').toUpperCase();
  if (!gstinValid(gstin)) return warn('ENTRY_GSTIN_INVALID', f.section, row);
  if (!f.number || numberKey(f.number) === '' || f.number.length > 40) {
    return warn('ENTRY_NUMBER_MISSING', f.section, row);
  }
  const date = isoDate(f.date);
  if (!date) return warn('ENTRY_DATE_INVALID', f.section, row);
  const value =
    f.value === undefined || f.value === null || f.value === '' ? null : rupeesToPaise(f.value);
  if (
    !f.amounts ||
    (f.value !== undefined && f.value !== null && f.value !== '' && value === null)
  ) {
    return warn('ENTRY_AMOUNT_INVALID', f.section, row);
  }
  const a = f.amounts;
  if ([a.txval, a.igst, a.cgst, a.sgst, a.cess].some((n) => n < 0n)) {
    return warn('ENTRY_AMOUNT_INVALID', f.section, row);
  }
  const taxable = a.txval;
  return {
    section: f.section,
    docType: f.docType ?? 'invoice',
    supplierGstin: gstin,
    supplierName: f.supplierName?.slice(0, 200) ?? null,
    number: f.number,
    numberKey: numberKey(f.number),
    docDate: date,
    originalNumber: f.originalNumber?.slice(0, 40) ?? null,
    originalDate: isoDate(f.originalDate),
    invoiceType: f.invoiceType?.slice(0, 20) ?? null,
    placeOfSupply: f.placeOfSupply?.slice(0, 40) ?? null,
    reverseCharge: f.reverseCharge,
    itcAvailability: f.itcAvailability,
    itcReason: f.itcReason?.slice(0, 200) ?? null,
    valuePaise: value ?? taxable + a.igst + a.cgst + a.sgst + a.cess,
    taxablePaise: taxable,
    igstPaise: a.igst,
    cgstPaise: a.cgst,
    sgstPaise: a.sgst,
    cessPaise: a.cess,
    supplierPeriod: periodOfReturn(f.supplierPeriod) ?? f.supplierPeriod?.slice(0, 10) ?? null,
    supplierFiledOn: isoDate(f.supplierFiledOn),
  };
}

const isEntry = (e: ParsedEntry | ParseWarning): e is ParsedEntry => 'numberKey' in e;

// ---- JSON (gstr2b-json/1) ----

/** The ITC summary's B2B taxes available, where the file carries one; null otherwise. */
function summaryB2b(data: Raw): bigint | null {
  let b2b: unknown = data['itcsumm'];
  for (const key of ['itcavl', 'nonrevsup', 'b2b']) b2b = isObject(b2b) ? b2b[key] : undefined;
  if (!isObject(b2b)) return null;
  let sum = 0n;
  for (const k of ['igst', 'cgst', 'sgst', 'cess']) {
    const paise = b2b[k] === undefined ? 0n : rupeesToPaise(b2b[k]);
    if (paise === null) return null;
    sum += paise;
  }
  return sum;
}

/** The portal's JSON download, read by `gstr2b-json/1`. */
export function parseGstr2bJson(text: string, file = 'file'): ParsedFile {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new Gstr2bFileError('NOT_JSON', file);
  }
  if (!isObject(root)) throw new Gstr2bFileError('NOT_JSON', file);
  const data = isObject(root['data']) ? root['data'] : root;
  const docdata = isObject(data['docdata']) ? data['docdata'] : data;
  const warnings: ParseWarning[] = [];
  const version = str(data['version']) ?? str(root['version']);
  if (version && !KNOWN_VERSIONS.has(version)) {
    warnings.push(warn('UNKNOWN_VERSION', null, null, version.slice(0, 20)));
  }
  for (const name of SKIPPED) {
    const section = docdata[name];
    if (Array.isArray(section) ? section.length > 0 : isObject(section)) {
      warnings.push(warn('SECTION_SKIPPED', name, null));
    }
  }
  const entries: ParsedEntry[] = [];
  let found = false;
  for (const section of ['b2b', 'b2ba', 'cdnr', 'cdnra'] as const) {
    const suppliers = docdata[section];
    if (!Array.isArray(suppliers)) continue;
    found = true;
    const notes = section === 'cdnr' || section === 'cdnra';
    suppliers.forEach((supplier, s) => {
      if (!isObject(supplier)) return;
      const docs = supplier[notes ? 'nt' : 'inv'];
      if (!Array.isArray(docs)) return;
      docs.forEach((doc, d) => {
        if (!isObject(doc)) return;
        const row = `${s + 1}.${d + 1}`;
        const parsed = entryOf(
          {
            section,
            docType: notes ? noteType(doc['typ']) : 'invoice',
            supplierGstin: str(supplier['ctin']),
            supplierName: str(supplier['trdnm']),
            number: str(doc[notes ? 'ntnum' : 'inum']),
            date: str(doc['dt']),
            originalNumber: str(doc[notes ? 'ontnum' : 'oinum']),
            originalDate: str(doc[notes ? 'ontdt' : 'oidt']),
            invoiceType: str(doc[notes ? 'suptyp' : 'typ']),
            placeOfSupply: str(doc['pos']),
            reverseCharge: yes(doc['rev']),
            itcAvailability: itcOf(doc['itcavl']),
            itcReason: str(doc['rsn']),
            value: doc['val'],
            amounts: amountsOf(doc),
            supplierPeriod: str(supplier['supprd']),
            supplierFiledOn: str(supplier['supfildt']),
          },
          row,
        );
        if (notes && isEntry(parsed) && !noteType(doc['typ'])) {
          warnings.push(warn('ENTRY_AMOUNT_INVALID', section, row, 'note type'));
          return;
        }
        if (isEntry(parsed)) entries.push(parsed);
        else warnings.push(parsed);
      });
    });
  }
  if (!found) throw new Gstr2bFileError('NO_SECTIONS', file);
  return {
    parser: JSON_PARSER,
    gstin: str(data['gstin'])?.toUpperCase() ?? null,
    period: periodOfReturn(data['rtnprd']),
    generatedOn: isoDate(data['gendt']),
    entries,
    warnings,
    summaryB2bTaxPaise: summaryB2b(data),
  };
}

// ---- CSV (gstr2b-csv/1) ----

/** RFC 4180 rows: quoted cells with doubled quotes, CRLF or LF; a byte-order mark dropped. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const words = (cell: string | undefined) => (cell ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Each column's name in the portal's sheets, by its words with everything else dropped. */
const COLUMNS: Record<string, (w: string) => boolean> = {
  gstin: (w) => w === 'gstinofsupplier',
  name: (w) => w.startsWith('tradelegalname') || w === 'tradename' || w === 'legalname',
  number: (w) => w === 'invoicenumber' || w === 'notenumber' || w === 'creditdebitnotenumber',
  noteType: (w) => w === 'notetype',
  invoiceType: (w) => w === 'invoicetype' || w === 'notesupplytype',
  date: (w) => w === 'invoicedate' || w === 'notedate' || w === 'creditdebitnotedate',
  value: (w) => w.startsWith('invoicevalue') || w.startsWith('notevalue'),
  pos: (w) => w === 'placeofsupply',
  reverse: (w) => w.startsWith('supplyattractreversecharge'),
  txval: (w) => w.startsWith('taxablevalue'),
  igst: (w) => w.startsWith('integratedtax'),
  cgst: (w) => w.startsWith('centraltax'),
  sgst: (w) => w.startsWith('stateuttax') || w.startsWith('statetax'),
  cess: (w) => w.startsWith('cess'),
  period: (w) => w.endsWith('period') && w.includes('gstr1'),
  filed: (w) => w.includes('filingdate'),
  itc: (w) => w.startsWith('itcavailability'),
  reason: (w) => w === 'reason',
};

/** The section a sheet's name says (`B2B`, `B2BA`, `B2B-CDNR`, `B2B-CDNRA`), if it says one. */
export function sectionOfSheet(name: string): Gstr2bSection | null {
  const w = words(name.replace(/\.csv$/i, ''));
  const tail = /(b2bcdnra|b2bcdnr|cdnra|cdnr|b2ba|b2b)/.exec(w)?.[1];
  if (!tail) return null;
  if (tail.endsWith('cdnra')) return 'cdnra';
  if (tail.endsWith('cdnr')) return 'cdnr';
  return tail as Gstr2bSection;
}

/** A sheet of the portal's Excel download, saved as CSV, read by `gstr2b-csv/1`. */
export function parseGstr2bCsv(text: string, file = 'sheet.csv'): ParsedFile {
  const rows = csvRows(text);
  const head = rows.findIndex((r, i) => i < 30 && r.some((c) => words(c) === 'gstinofsupplier'));
  if (head < 0) throw new Gstr2bFileError('NOT_CSV', file);
  // A two-row header: the lower row names the columns the upper one groups.
  const next = rows[head + 1] ?? [];
  const twoRow = !next.some((c) => /^[0-9A-Z]{15}$/i.test(c.trim()));
  const names = rows[head]!.map((c, i) => {
    const lower = twoRow ? words(next[i]) : '';
    return lower !== '' ? lower : words(c);
  });
  const amendment = [...rows[head]!, ...(twoRow ? next : [])].some((c) =>
    words(c).includes('original'),
  );
  const notes = names.some((n) => COLUMNS['noteType']!(n) || n === 'notenumber');
  const section: Gstr2bSection =
    sectionOfSheet(file) ?? (notes ? (amendment ? 'cdnra' : 'cdnr') : amendment ? 'b2ba' : 'b2b');
  // In an amendment sheet the first number and date are the original's, the next the revised.
  const where = (col: string) => names.flatMap((n, i) => (COLUMNS[col]!(n) ? [i] : []));
  const at = (col: string, nth = 0) => where(col)[nth];
  const numbers = where('number');
  const dates = where('date');
  const revised = section === 'b2ba' || section === 'cdnra';
  const numberAt = revised && numbers.length > 1 ? numbers[1] : numbers[0];
  const dateAt = revised && dates.length > 1 ? dates[1] : dates[0];
  const originalNumberAt = revised && numbers.length > 1 ? numbers[0] : undefined;
  const originalDateAt = revised && dates.length > 1 ? dates[0] : undefined;
  const cell = (r: string[], i: number | undefined) => (i === undefined ? null : str(r[i]));
  const warnings: ParseWarning[] = [];
  if (!sectionOfSheet(file)) {
    warnings.push(warn('SHEET_UNKNOWN', section, null, file.slice(0, 60)));
  }
  const entries: ParsedEntry[] = [];
  for (let r = head + (twoRow ? 2 : 1); r < rows.length; r += 1) {
    const row = rows[r]!;
    const gstin = cell(row, at('gstin'));
    // Blank rows and a totals row (no GSTIN) are not entries.
    if (!gstin || !/^[0-9A-Za-z]{15}$/.test(gstin)) {
      if (gstin && /^[0-9A-Za-z]{10,20}$/.test(gstin)) {
        warnings.push(warn('ENTRY_GSTIN_INVALID', section, r + 1));
      }
      continue;
    }
    const amounts: Record<AmountKey, bigint> | null = (() => {
      const out = {} as Record<AmountKey, bigint>;
      for (const k of AMOUNTS) {
        const raw = cell(row, at(k));
        const paise = raw === null ? 0n : rupeesToPaise(raw);
        if (paise === null) return null;
        out[k] = paise;
      }
      return out;
    })();
    const docType = notes ? noteType(cell(row, at('noteType'))) : 'invoice';
    if (notes && !docType) {
      warnings.push(warn('ENTRY_AMOUNT_INVALID', section, r + 1, 'note type'));
      continue;
    }
    const parsed = entryOf(
      {
        section,
        docType,
        supplierGstin: gstin,
        supplierName: cell(row, at('name')),
        number: cell(row, numberAt),
        date: cell(row, dateAt),
        originalNumber: cell(row, originalNumberAt),
        originalDate: cell(row, originalDateAt),
        invoiceType: cell(row, at('invoiceType')),
        placeOfSupply: cell(row, at('pos')),
        reverseCharge: yes(cell(row, at('reverse'))),
        itcAvailability: itcOf(cell(row, at('itc'))),
        itcReason: cell(row, at('reason')),
        value: cell(row, at('value')),
        amounts,
        supplierPeriod: cell(row, at('period')),
        supplierFiledOn: cell(row, at('filed')),
      },
      String(r + 1),
    );
    if (isEntry(parsed)) entries.push(parsed);
    else warnings.push(parsed);
  }
  return {
    parser: CSV_PARSER,
    gstin: null,
    period: null,
    generatedOn: null,
    entries,
    warnings,
    summaryB2bTaxPaise: null,
  };
}

// ---- The files of one import together (G-I4) ----

export interface SectionTotals {
  count: number;
  taxablePaise: bigint;
  igstPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  cessPaise: bigint;
  valuePaise: bigint;
}

/**
 * The import's entries numbered, each value checked against its taxable value and taxes (within the
 * amount tolerance), repeats warned, the summary compared where a file gave one, and the totals per
 * section.
 */
export function assembleImport(
  files: readonly ParsedFile[],
  valueTolerancePaise: bigint,
): {
  entries: Gstr2bEntry[];
  warnings: ParseWarning[];
  totals: Partial<Record<Gstr2bSection, SectionTotals>>;
} {
  const warnings = files.flatMap((f) => f.warnings);
  const seen = new Set<string>();
  const entries: Gstr2bEntry[] = files
    .flatMap((f) => f.entries)
    .map((e, i) => {
      const sum = e.taxablePaise + taxOf(e);
      const gap = e.valuePaise - sum;
      const valueMismatch = (gap < 0n ? -gap : gap) > valueTolerancePaise;
      if (valueMismatch) warnings.push(warn('VALUE_MISMATCH', e.section, i + 1, e.number));
      const key = `${e.section}:${pairKey(e.supplierGstin, e.docType, e.numberKey)}`;
      if (seen.has(key)) warnings.push(warn('DUPLICATE_ENTRY', e.section, i + 1, e.number));
      seen.add(key);
      return { ...e, entryNo: i + 1, valueMismatch };
    });
  for (const f of files) {
    if (f.summaryB2bTaxPaise === null) continue;
    const available = f.entries
      .filter((e) => e.section === 'b2b' && e.itcAvailability === 'Y' && !e.reverseCharge)
      .reduce((sum, e) => sum + taxOf(e), 0n);
    const gap = available - f.summaryB2bTaxPaise;
    if ((gap < 0n ? -gap : gap) > valueTolerancePaise) {
      warnings.push(
        warn('SUMMARY_MISMATCH', 'b2b', null, `${available} vs ${f.summaryB2bTaxPaise}`),
      );
    }
  }
  const totals: Partial<Record<Gstr2bSection, SectionTotals>> = {};
  for (const e of entries) {
    const t = (totals[e.section] ??= {
      count: 0,
      taxablePaise: 0n,
      igstPaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
      cessPaise: 0n,
      valuePaise: 0n,
    });
    t.count += 1;
    t.taxablePaise += e.taxablePaise;
    t.igstPaise += e.igstPaise;
    t.cgstPaise += e.cgstPaise;
    t.sgstPaise += e.sgstPaise;
    t.cessPaise += e.cessPaise;
    t.valuePaise += e.valuePaise;
  }
  return { entries, warnings, totals };
}
