// The tax return inputs as Finance downloads them (invoices-and-tax.md §4): GSTR-8 for a month and
// the e-commerce TDS for a quarter, as CSV with plain rupee amounts (numbers, a negative one too),
// text formulas defused by `csvCell`, and the totals the screen shows; and the TDS section, return
// and certificate the screen names, from the register (TC-02). Pure: unit-tested.
import type { PaymentsPaths } from '@platform/contracts/clients/payments';
import { toCsv, type CsvColumn } from './csv';

type Json<Path extends keyof PaymentsPaths> = PaymentsPaths[Path] extends {
  get: { responses: { 200: { content: { 'application/json': infer Body } } } };
}
  ? Body
  : never;

export type Gstr8 = Json<'/v1/tax/gstr8'>;
export type Tds194o = Json<'/v1/tax/tds-194o'>;
/** TC-07: each labour levy accumulated in a quarter, for remitting to its welfare board. */
export type LabourLevies = Json<'/v1/tax/labour-levies'>;
/** R3-16: each levy besides GST reported for a month, reconciled with its postings (FS-04). */
export type LevyReturn = Json<'/v1/tax/levies'>;
/** R3-17: each withholding head per payee for a period, reconciled with its postings (FS-04). */
export type Withholdings = Json<'/v1/tax/withholdings'>;
type Supplier = Gstr8['suppliers'][number];
type Payee = Tds194o['payees'][number];

/** Paise as rupees with two decimals and no grouping, as spreadsheets read them: "-1500.05". */
export function decimalRupees(paise: string): string {
  const negative = paise.startsWith('-');
  const digits = (negative ? paise.slice(1) : paise).padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/^0+(?=\d)/, '');
  return `${negative ? '-' : ''}${whole}.${digits.slice(-2)}`;
}

/** The sum of paise strings, exactly. */
export const sumPaise = (values: readonly string[]): string =>
  values.reduce((sum, value) => sum + BigInt(value), 0n).toString();

export function gstr8Totals(report: Gstr8) {
  const sum = (pick: (s: Supplier) => string) => sumPaise(report.suppliers.map(pick));
  return {
    taxable: sum((s) => s.taxable.amountPaise),
    cgst: sum((s) => s.tcsCgst.amountPaise),
    sgst: sum((s) => s.tcsSgst.amountPaise),
    igst: sum((s) => s.tcsIgst.amountPaise),
  };
}

export function tdsTotals(report: Tds194o) {
  return {
    gross: sumPaise(report.payees.map((p) => p.gross.amountPaise)),
    tds: sumPaise(report.payees.map((p) => p.tds.amountPaise)),
  };
}

const rupees = (money: { amountPaise: string }) => decimalRupees(money.amountPaise);

const GSTR8: CsvColumn<Supplier>[] = [
  { header: 'Supplier GSTIN', value: (s) => s.gstin },
  // The return it is filed in: the supplier's state (cities.md C6).
  { header: 'State', value: (s) => s.stateCode },
  { header: 'Party', value: (s) => s.partyRef },
  { header: 'Net taxable value (INR)', value: (s) => rupees(s.taxable), type: 'number' },
  { header: 'TCS CGST (INR)', value: (s) => rupees(s.tcsCgst), type: 'number' },
  { header: 'TCS SGST (INR)', value: (s) => rupees(s.tcsSgst), type: 'number' },
  { header: 'TCS IGST (INR)', value: (s) => rupees(s.tcsIgst), type: 'number' },
];

const TDS: CsvColumn<Payee>[] = [
  { header: 'Party', value: (p) => p.partyRef },
  { header: 'PAN', value: (p) => p.pan },
  { header: 'Gross (INR)', value: (p) => rupees(p.gross), type: 'number' },
  { header: 'TDS deducted (INR)', value: (p) => rupees(p.tds), type: 'number' },
  { header: 'Releases under the yearly exemption', value: (p) => p.exemptReleases },
];

/** One row per supplier GSTIN for the month. */
export const gstr8Csv = (report: Gstr8): string => toCsv(GSTR8, report.suppliers);

/** One row per payee for the quarter. */
export const tdsCsv = (report: Tds194o): string => toCsv(TDS, report.payees);

export const gstr8FileName = (month: string, state?: string | null) =>
  state ? `gstr8-${month}-state-${state}.csv` : `gstr8-${month}.csv`;

/** A two-digit GST state code, or none (every state). */
export const isStateCode = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^\d{2}$/.test(value);
export const tdsFileName = (fy: string, quarter: number) => `tds-ecommerce-${fy}-q${quarter}.csv`;

/**
 * How the e-commerce TDS is named for a period (TC-02): its section, its quarterly return and the
 * payee's certificate, as core-api's public settings had them then (`tax.tds.ecommerce.*_label`;
 * the Income-tax Act 2025's s.393, Form 140 and Form 131 from 1 April 2026). Null when unreadable:
 * the copy then goes without the name rather than print a copy of it kept here.
 */
export interface TdsLabels {
  section: string | null;
  returnForm: string | null;
  certificateForm: string | null;
}

const labelOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

export const tdsLabelsOf = (values: Readonly<Record<string, unknown>>): TdsLabels => ({
  section: labelOf(values['tax.tds.ecommerce.section_label']),
  returnForm: labelOf(values['tax.tds.ecommerce.return_form_label']),
  certificateForm: labelOf(values['tax.tds.ecommerce.certificate_form_label']),
});

/** "TDS s.393(1) Table Sl. 8(v) (ex 194-O)", or plain "TDS". */
export const tdsTitle = (labels: TdsLabels): string =>
  labels.section ? `TDS ${labels.section}` : 'TDS';

/** What the TDS card says it holds: the return it feeds and the payees' certificate, when known. */
export function tdsDescription(labels: TdsLabels): string {
  const feeds = labels.returnForm ? `: the inputs to ${labels.returnForm}` : '';
  const certificate = labels.certificateForm
    ? ` Each payee’s TDS certificate is ${labels.certificateForm}.`
    : '';
  return `TDS withheld from payees, for a quarter${feeds}.${certificate}`;
}

// ---- GSTR-1 (gst-documents.md §5, FG-05) ------------------------------------------------------

/** The platform's own GSTR-1 input for a month, with the operator's Tables 14 and 15. */
export type Gstr1 = Json<'/v1/tax/gstr1'>;
type Registration = Gstr1['registrations'][number];

/** The tables Finance downloads, each one CSV. */
export const GSTR1_TABLES = [
  'b2b',
  'b2cl',
  'b2cs',
  'cdnr',
  'cdnur',
  'hsn',
  'docs',
  'table14',
  'table15',
] as const;
export type Gstr1Table = (typeof GSTR1_TABLES)[number];

export const isGstr1Table = (value: string | null | undefined): value is Gstr1Table =>
  (GSTR1_TABLES as readonly string[]).includes(value ?? '');

/** How each table is named on the screen: the return's table number and what it holds. */
export const GSTR1_TABLE_LABELS: Record<Gstr1Table, string> = {
  b2b: 'Table 4A: B2B invoices',
  b2cl: 'Table 5: B2C large invoices',
  b2cs: 'Table 7: B2C others',
  cdnr: 'Table 9B: credit and debit notes (registered)',
  cdnur: 'Table 9B: credit and debit notes (unregistered)',
  hsn: 'Table 12: HSN and SAC summary',
  docs: 'Table 13: documents issued',
  table14: 'Table 14: supplies through the platform, by supplier',
  table15: 'Table 15: supplies the platform pays tax on (s.9(5))',
};

/** A rate in basis points as the return writes it: "18", "0.25". */
export const ratePercent = (bps: number): string => String(bps / 100);

interface Amounted {
  taxable: { amountPaise: string };
  igst: { amountPaise: string };
  cgst: { amountPaise: string };
  sgst: { amountPaise: string };
  cess: { amountPaise: string };
  value: { amountPaise: string };
}

function amountColumns<Row extends Amounted>(): CsvColumn<Row>[] {
  return [
    { header: 'Taxable value (INR)', value: (r) => rupees(r.taxable), type: 'number' },
    { header: 'IGST (INR)', value: (r) => rupees(r.igst), type: 'number' },
    { header: 'CGST (INR)', value: (r) => rupees(r.cgst), type: 'number' },
    { header: 'SGST (INR)', value: (r) => rupees(r.sgst), type: 'number' },
    { header: 'Cess (INR)', value: (r) => rupees(r.cess), type: 'number' },
    { header: 'Value (INR)', value: (r) => rupees(r.value), type: 'number' },
  ];
}

type RegistrationTable = 'b2b' | 'b2cl' | 'b2cs' | 'cdnr' | 'cdnur' | 'hsn' | 'docs';
/** A registration's row with that registration's GSTIN, so one CSV holds every registration's. */
type Of<Key extends RegistrationTable> = Registration[Key][number] & { platformGstin: string };

const rowsOf = <Key extends RegistrationTable>(report: Gstr1, key: Key): Of<Key>[] =>
  report.registrations.flatMap((g) =>
    (g[key] as Registration[Key][number][]).map(
      (row) => ({ ...row, platformGstin: g.gstin }) as Of<Key>,
    ),
  );

const platformGstin = <Row extends { platformGstin: string }>(): CsvColumn<Row> => ({
  header: 'Platform GSTIN',
  value: (r) => r.platformGstin,
});

const rate = <Row extends { rateBps: number }>(): CsvColumn<Row> => ({
  header: 'Rate (%)',
  value: (r) => ratePercent(r.rateBps),
  type: 'number',
});

const NOTE_COLUMNS: CsvColumn<Of<'cdnr'>>[] = [
  platformGstin(),
  { header: 'Recipient GSTIN', value: (r) => r.recipientGstin ?? '' },
  { header: 'Note type', value: (r) => r.noteType },
  { header: 'Note number', value: (r) => r.number },
  { header: 'Note date', value: (r) => r.issuedOn },
  { header: 'Invoice number', value: (r) => r.originalNumber ?? '' },
  { header: 'Invoice date', value: (r) => r.originalIssuedOn ?? '' },
  { header: 'Place of supply', value: (r) => r.placeOfSupply },
  { header: 'Reverse charge', value: (r) => r.reverseCharge },
  rate(),
  ...amountColumns<Of<'cdnr'>>(),
];

const B2B_COLUMNS: CsvColumn<Of<'b2b'>>[] = [
  platformGstin(),
  { header: 'Recipient GSTIN', value: (r) => r.recipientGstin },
  { header: 'Invoice number', value: (r) => r.number },
  { header: 'Invoice date', value: (r) => r.issuedOn },
  { header: 'Place of supply', value: (r) => r.placeOfSupply },
  { header: 'Reverse charge', value: (r) => r.reverseCharge },
  rate(),
  { header: 'Kind', value: (r) => r.kind },
  ...amountColumns<Of<'b2b'>>(),
];

const B2CL_COLUMNS: CsvColumn<Of<'b2cl'>>[] = [
  platformGstin(),
  { header: 'Invoice number', value: (r) => r.number },
  { header: 'Invoice date', value: (r) => r.issuedOn },
  { header: 'Place of supply', value: (r) => r.placeOfSupply },
  rate(),
  ...amountColumns<Of<'b2cl'>>(),
];

const B2CS_COLUMNS: CsvColumn<Of<'b2cs'>>[] = [
  platformGstin(),
  {
    header: 'Supply',
    value: (r) => (r.supplyType === 'intra' ? 'Intra-state' : 'Inter-state'),
  },
  { header: 'Place of supply', value: (r) => r.placeOfSupply },
  rate(),
  ...amountColumns<Of<'b2cs'>>(),
];

const HSN_COLUMNS: CsvColumn<Of<'hsn'>>[] = [
  platformGstin(),
  { header: 'Section', value: (r) => r.section.toUpperCase() },
  { header: 'HSN or SAC', value: (r) => r.code },
  rate(),
  { header: 'Documents', value: (r) => r.documents },
  ...amountColumns<Of<'hsn'>>(),
];

const DOCS_COLUMNS: CsvColumn<Of<'docs'>>[] = [
  platformGstin(),
  { header: 'Nature', value: (r) => r.nature },
  { header: 'Series', value: (r) => r.series },
  { header: 'From', value: (r) => r.from },
  { header: 'To', value: (r) => r.to },
  { header: 'Total', value: (r) => r.total },
  { header: 'Cancelled', value: (r) => r.cancelled },
  { header: 'Net issued', value: (r) => r.net },
];

const TABLE14_COLUMNS: CsvColumn<Gstr1['table14'][number]>[] = [
  { header: 'Supplier GSTIN', value: (r) => r.supplierGstin },
  { header: 'State', value: (r) => r.stateCode },
  { header: 'Documents', value: (r) => r.documents },
  ...amountColumns<Gstr1['table14'][number]>(),
];

const TABLE15_COLUMNS: CsvColumn<Gstr1['table15'][number]>[] = [
  { header: 'Section', value: (r) => r.section.toUpperCase() },
  { header: 'Supplier GSTIN', value: (r) => r.supplierGstin ?? 'Unregistered' },
  { header: 'Recipient GSTIN', value: (r) => r.recipientGstin ?? '' },
  { header: 'Invoice number', value: (r) => r.number ?? '' },
  { header: 'Invoice date', value: (r) => r.issuedOn ?? '' },
  { header: 'Place of supply', value: (r) => r.placeOfSupply },
  rate(),
  ...amountColumns<Gstr1['table15'][number]>(),
];

/** One table of the month's GSTR-1 input as CSV (field mappings for the CA to confirm). */
export function gstr1Csv(report: Gstr1, table: Gstr1Table): string {
  switch (table) {
    case 'b2b':
      return toCsv(B2B_COLUMNS, rowsOf(report, 'b2b'));
    case 'b2cl':
      return toCsv(B2CL_COLUMNS, rowsOf(report, 'b2cl'));
    case 'b2cs':
      return toCsv(B2CS_COLUMNS, rowsOf(report, 'b2cs'));
    case 'cdnr':
      return toCsv(NOTE_COLUMNS, rowsOf(report, 'cdnr'));
    case 'cdnur':
      return toCsv(NOTE_COLUMNS, rowsOf(report, 'cdnur'));
    case 'hsn':
      return toCsv(HSN_COLUMNS, rowsOf(report, 'hsn'));
    case 'docs':
      return toCsv(DOCS_COLUMNS, rowsOf(report, 'docs'));
    case 'table14':
      return toCsv(TABLE14_COLUMNS, report.table14);
    case 'table15':
      return toCsv(TABLE15_COLUMNS, report.table15);
  }
}

export const gstr1FileName = (month: string, table: Gstr1Table, gstin?: string | null) =>
  gstin ? `gstr1-${month}-${gstin}-${table}.csv` : `gstr1-${month}-${table}.csv`;

/** A GSTIN as the GST portal writes it, or not one (every registration). */
export const isGstin = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value);
