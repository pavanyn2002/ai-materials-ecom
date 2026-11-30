// The platform's GSTR-1 input, pure (docs/design/gst-documents.md §5; CGST Act s.37, Rule 59): the
// GST rate a document was charged at, which GSTR-1 table a document goes in, and the tables' rows
// summed exactly in paise. An engineering reading of the return's format; every field mapping is
// the CA's to confirm. A credit note counts against, an invoice and a debit note for.

/** The GST rates in force (CGST Rate Notification 1/2017 as amended; 40% from 22 Sep 2025). */
export const STANDARD_RATES_BPS = [0, 25, 300, 500, 1200, 1800, 2800, 4000] as const;
/** A derived rate within this of a standard one is that rate (paise rounding moves it slightly). */
export const SNAP_WITHIN_BPS = 50;

/** One of the platform's documents, or one issued on a supplier's behalf, as the return reads it. */
export interface Gstr1Doc {
  id: string;
  number: string;
  kind: string;
  issuerGstin: string;
  recipientGstin: string | null;
  placeOfSupply: string;
  sacCode: string;
  issuedAt: Date;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  /** Levies besides GST (cess), the return's cess column. */
  levyPaise: bigint;
  totalPaise: bigint;
  /** A note's invoice: its number, date and total (for B2CL against B2CS). */
  original: { number: string; issuedAt: Date; totalPaise: bigint } | null;
  /** Its IRN was cancelled (Table 13 counts it as cancelled; no other table has it). */
  cancelled: boolean;
}

export type Section = 'b2b' | 'b2cl' | 'b2cs';
export type SupplyType = 'intra' | 'inter';
export type NoteType = 'C' | 'D';

export const isNote = (kind: string) => kind === 'credit_note' || kind === 'debit_note';
/** A credit note reduces what was supplied; an invoice and a debit note add to it. */
export const signOf = (kind: string): bigint => (kind === 'credit_note' ? -1n : 1n);
export const noteTypeOf = (kind: string): NoteType => (kind === 'credit_note' ? 'C' : 'D');

const IST_OFFSET_MS = 330 * 60_000;
export const istDay = (at: Date) =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * The rate a document was charged at, in bps: its GST over its taxable value, half-up, snapped to
 * the nearest standard rate within {@link SNAP_WITHIN_BPS} (each tax is rounded to the paisa, so
 * ₹1.01 at 18% reads 1782 bps); further from every standard rate, the derived rate itself.
 */
export function rateBpsOf(taxablePaise: bigint, gstPaise: bigint): number {
  if (taxablePaise <= 0n) return 0;
  const scaled = gstPaise * 10_000n;
  const derived = Number((scaled * 2n + taxablePaise) / (taxablePaise * 2n));
  let nearest: number = STANDARD_RATES_BPS[0];
  for (const rate of STANDARD_RATES_BPS) {
    if (Math.abs(rate - derived) < Math.abs(nearest - derived)) nearest = rate;
  }
  return Math.abs(nearest - derived) <= SNAP_WITHIN_BPS ? nearest : derived;
}

const gstOf = (d: Pick<Gstr1Doc, 'cgstPaise' | 'sgstPaise' | 'igstPaise'>) =>
  d.cgstPaise + d.sgstPaise + d.igstPaise;
export const docRateBps = (d: Gstr1Doc) => rateBpsOf(d.taxablePaise, gstOf(d));
export const supplyTypeOf = (d: Pick<Gstr1Doc, 'placeOfSupply' | 'issuerGstin'>): SupplyType =>
  d.placeOfSupply === d.issuerGstin.slice(0, 2) ? 'intra' : 'inter';

/**
 * Table 4A (B2B) with the recipient's GSTIN; Table 5 (B2CL) without one, inter-state and above
 * the threshold; else Table 7 (B2CS). A note goes by its invoice's value (r.59 format: a note
 * against a B2CS invoice nets in Table 7, one against a B2CL invoice goes in 9B unregistered).
 */
export function sectionOf(d: Gstr1Doc, b2clThresholdPaise: bigint): Section {
  if (d.recipientGstin) return 'b2b';
  const value = isNote(d.kind) ? (d.original?.totalPaise ?? d.totalPaise) : d.totalPaise;
  return supplyTypeOf(d) === 'inter' && value > b2clThresholdPaise ? 'b2cl' : 'b2cs';
}

/** Amounts of a row, each signed as its documents count. */
export interface Amounts {
  taxablePaise: bigint;
  igstPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  cessPaise: bigint;
  valuePaise: bigint;
}

export const ZERO: Amounts = {
  taxablePaise: 0n,
  igstPaise: 0n,
  cgstPaise: 0n,
  sgstPaise: 0n,
  cessPaise: 0n,
  valuePaise: 0n,
};

/** A document's amounts, signed (a credit note negative) unless `unsigned`. */
export function amountsOf(d: Gstr1Doc, unsigned = false): Amounts {
  const s = unsigned ? 1n : signOf(d.kind);
  return {
    taxablePaise: s * d.taxablePaise,
    igstPaise: s * d.igstPaise,
    cgstPaise: s * d.cgstPaise,
    sgstPaise: s * d.sgstPaise,
    cessPaise: s * d.levyPaise,
    valuePaise: s * d.totalPaise,
  };
}

export const addAmounts = (a: Amounts, b: Amounts): Amounts => ({
  taxablePaise: a.taxablePaise + b.taxablePaise,
  igstPaise: a.igstPaise + b.igstPaise,
  cgstPaise: a.cgstPaise + b.cgstPaise,
  sgstPaise: a.sgstPaise + b.sgstPaise,
  cessPaise: a.cessPaise + b.cessPaise,
  valuePaise: a.valuePaise + b.valuePaise,
});

export const sumAmounts = (docs: readonly Gstr1Doc[]): Amounts =>
  docs.reduce((acc, d) => addAmounts(acc, amountsOf(d)), ZERO);

/** Table 4A: one row per invoice to a registered recipient. */
export interface B2bRow extends Amounts {
  recipientGstin: string;
  number: string;
  issuedOn: string;
  placeOfSupply: string;
  rateBps: number;
  kind: string;
}

/** Table 5: one row per large inter-state invoice to an unregistered recipient. */
export interface B2clRow extends Amounts {
  number: string;
  issuedOn: string;
  placeOfSupply: string;
  rateBps: number;
}

/** Table 7: B2C supplies summed by place of supply, rate and intra- or inter-state. */
export interface B2csRow extends Amounts {
  supplyType: SupplyType;
  placeOfSupply: string;
  rateBps: number;
}

/** Table 9B: one row per credit or debit note, amounts as printed (unsigned). */
export interface NoteRow extends Amounts {
  recipientGstin: string | null;
  noteType: NoteType;
  number: string;
  issuedOn: string;
  originalNumber: string | null;
  originalIssuedOn: string | null;
  placeOfSupply: string;
  rateBps: number;
}

/** Table 12: by HSN or SAC and rate, B2B and B2C apart. */
export interface HsnRow extends Amounts {
  section: 'b2b' | 'b2c';
  code: string;
  rateBps: number;
  documents: number;
}

export type DocNature = 'invoices' | 'credit_notes' | 'debit_notes';

/** Table 13: each series' first and last number, how many, how many cancelled. */
export interface DocSeriesRow {
  nature: DocNature;
  series: string;
  from: string;
  to: string;
  total: number;
  cancelled: number;
  net: number;
}

/** Table 14: what each supplier supplied through the operator, net of its notes. */
export interface Table14Row extends Amounts {
  supplierGstin: string;
  stateCode: string;
  documents: number;
}

/** Table 15: s.9(5) supplies the operator pays tax on; B2B per document, B2C summed. */
export interface Table15Row extends Amounts {
  section: 'b2b' | 'b2c';
  supplierGstin: string | null;
  recipientGstin: string | null;
  number: string | null;
  issuedOn: string | null;
  placeOfSupply: string;
  rateBps: number;
}

const byKey = <T>(rows: Iterable<[string, T]>, compare: (a: T, b: T) => number) =>
  [...new Map(rows).values()].sort(compare);

export function b2bRows(docs: readonly Gstr1Doc[]): B2bRow[] {
  return docs
    .filter((d) => !isNote(d.kind) && d.recipientGstin)
    .map((d) => ({
      ...amountsOf(d),
      recipientGstin: d.recipientGstin!,
      number: d.number,
      issuedOn: istDay(d.issuedAt),
      placeOfSupply: d.placeOfSupply,
      rateBps: docRateBps(d),
      kind: d.kind,
    }))
    .sort((a, b) => a.issuedOn.localeCompare(b.issuedOn) || a.number.localeCompare(b.number));
}

export function b2clRows(docs: readonly Gstr1Doc[], thresholdPaise: bigint): B2clRow[] {
  return docs
    .filter((d) => !isNote(d.kind) && sectionOf(d, thresholdPaise) === 'b2cl')
    .map((d) => ({
      ...amountsOf(d),
      number: d.number,
      issuedOn: istDay(d.issuedAt),
      placeOfSupply: d.placeOfSupply,
      rateBps: docRateBps(d),
    }))
    .sort((a, b) => a.issuedOn.localeCompare(b.issuedOn) || a.number.localeCompare(b.number));
}

/** Table 7, with notes against B2CS invoices netted in (signed). */
export function b2csRows(docs: readonly Gstr1Doc[], thresholdPaise: bigint): B2csRow[] {
  const rows = new Map<string, B2csRow>();
  for (const d of docs) {
    if (sectionOf(d, thresholdPaise) !== 'b2cs') continue;
    const supplyType = supplyTypeOf(d);
    const rateBps = docRateBps(d);
    const key = `${supplyType}|${d.placeOfSupply}|${rateBps}`;
    const seen = rows.get(key) ?? { ...ZERO, supplyType, placeOfSupply: d.placeOfSupply, rateBps };
    rows.set(key, { ...seen, ...addAmounts(seen, amountsOf(d)) });
  }
  return byKey(
    rows,
    (a, b) =>
      a.placeOfSupply.localeCompare(b.placeOfSupply) ||
      a.rateBps - b.rateBps ||
      a.supplyType.localeCompare(b.supplyType),
  );
}

/** Table 9B: notes to registered recipients (`cdnr`), and against B2CL invoices (`cdnur`). */
export function noteRows(
  docs: readonly Gstr1Doc[],
  thresholdPaise: bigint,
): { cdnr: NoteRow[]; cdnur: NoteRow[] } {
  const row = (d: Gstr1Doc): NoteRow => ({
    ...amountsOf(d, true),
    recipientGstin: d.recipientGstin,
    noteType: noteTypeOf(d.kind),
    number: d.number,
    issuedOn: istDay(d.issuedAt),
    originalNumber: d.original?.number ?? null,
    originalIssuedOn: d.original ? istDay(d.original.issuedAt) : null,
    placeOfSupply: d.placeOfSupply,
    rateBps: docRateBps(d),
  });
  const notes = docs.filter((d) => isNote(d.kind));
  const order = (a: NoteRow, b: NoteRow) =>
    a.issuedOn.localeCompare(b.issuedOn) || a.number.localeCompare(b.number);
  return {
    cdnr: notes
      .filter((d) => sectionOf(d, thresholdPaise) === 'b2b')
      .map(row)
      .sort(order),
    cdnur: notes
      .filter((d) => sectionOf(d, thresholdPaise) === 'b2cl')
      .map(row)
      .sort(order),
  };
}

/** Table 12: by code and rate, B2B (a recipient GSTIN) and B2C apart, notes netted (signed). */
export function hsnRows(docs: readonly Gstr1Doc[]): HsnRow[] {
  const rows = new Map<string, HsnRow>();
  for (const d of docs) {
    const section = d.recipientGstin ? 'b2b' : 'b2c';
    const rateBps = docRateBps(d);
    const key = `${section}|${d.sacCode}|${rateBps}`;
    const seen = rows.get(key) ?? { ...ZERO, section, code: d.sacCode, rateBps, documents: 0 };
    rows.set(key, { ...seen, ...addAmounts(seen, amountsOf(d)), documents: seen.documents + 1 });
  }
  return byKey(
    rows,
    (a, b) =>
      a.section.localeCompare(b.section) || a.code.localeCompare(b.code) || a.rateBps - b.rateBps,
  );
}

/** A number's series and sequence: `CM/2627/000012` is series `CM/2627`, sequence 12. */
export function seriesOf(number: string): { series: string; seq: number } {
  const match = /^(.*?)[/-]?(\d+)$/.exec(number);
  if (!match) return { series: number, seq: 0 };
  return { series: match[1] ?? '', seq: Number(match[2]) };
}

export const natureOf = (kind: string): DocNature =>
  kind === 'credit_note' ? 'credit_notes' : kind === 'debit_note' ? 'debit_notes' : 'invoices';

/** Table 13: each series' range, total and cancelled, cancelled documents included. */
export function docSeriesRows(docs: readonly Gstr1Doc[]): DocSeriesRow[] {
  const rows = new Map<
    string,
    {
      nature: DocNature;
      series: string;
      min: [number, string];
      max: [number, string];
      total: number;
      cancelled: number;
    }
  >();
  for (const d of docs) {
    const nature = natureOf(d.kind);
    const { series, seq } = seriesOf(d.number);
    const key = `${nature}|${series}`;
    const seen = rows.get(key);
    rows.set(key, {
      nature,
      series,
      min: !seen || seq < seen.min[0] ? [seq, d.number] : seen.min,
      max: !seen || seq > seen.max[0] ? [seq, d.number] : seen.max,
      total: (seen?.total ?? 0) + 1,
      cancelled: (seen?.cancelled ?? 0) + (d.cancelled ? 1 : 0),
    });
  }
  return [...rows.values()]
    .map((r) => ({
      nature: r.nature,
      series: r.series,
      from: r.min[1],
      to: r.max[1],
      total: r.total,
      cancelled: r.cancelled,
      net: r.total - r.cancelled,
    }))
    .sort((a, b) => a.nature.localeCompare(b.nature) || a.series.localeCompare(b.series));
}

/** Table 14: per supplier GSTIN, its documents through the operator, notes netted (signed). */
export function table14Rows(docs: readonly Gstr1Doc[]): Table14Row[] {
  const rows = new Map<string, Table14Row>();
  for (const d of docs) {
    const seen = rows.get(d.issuerGstin) ?? {
      ...ZERO,
      supplierGstin: d.issuerGstin,
      stateCode: d.issuerGstin.slice(0, 2),
      documents: 0,
    };
    rows.set(d.issuerGstin, {
      ...seen,
      ...addAmounts(seen, amountsOf(d)),
      documents: seen.documents + 1,
    });
  }
  return byKey(rows, (a, b) => a.supplierGstin.localeCompare(b.supplierGstin));
}

/** Table 15: s.9(5) documents; to a registered recipient one row each, else by place and rate. */
export function table15Rows(docs: readonly Gstr1Doc[]): Table15Row[] {
  const b2b: Table15Row[] = [];
  const b2c = new Map<string, Table15Row>();
  for (const d of docs) {
    const rateBps = docRateBps(d);
    if (d.recipientGstin) {
      b2b.push({
        ...amountsOf(d),
        section: 'b2b',
        supplierGstin: null,
        recipientGstin: d.recipientGstin,
        number: d.number,
        issuedOn: istDay(d.issuedAt),
        placeOfSupply: d.placeOfSupply,
        rateBps,
      });
      continue;
    }
    const key = `${d.placeOfSupply}|${rateBps}`;
    const seen = b2c.get(key) ?? {
      ...ZERO,
      section: 'b2c' as const,
      supplierGstin: null,
      recipientGstin: null,
      number: null,
      issuedOn: null,
      placeOfSupply: d.placeOfSupply,
      rateBps,
    };
    b2c.set(key, { ...seen, ...addAmounts(seen, amountsOf(d)) });
  }
  return [
    ...b2b.sort(
      (a, b) =>
        (a.issuedOn ?? '').localeCompare(b.issuedOn ?? '') ||
        (a.number ?? '').localeCompare(b.number ?? ''),
    ),
    ...byKey(
      b2c,
      (a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rateBps - b.rateBps,
    ),
  ];
}
