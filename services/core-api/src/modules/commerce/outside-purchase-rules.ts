// Off-platform purchases' pure rules (docs/design/off-platform-purchases.md; FG-23): an outside
// supplier's GSTIN (its form, state and check character), PAN and Udyam; an outside purchase
// order's lines (a catalogue variant or a free-text item), their arithmetic and totals, the key a
// free-text item takes in site stock, a BOQ row as a line; the order's states and the placement
// its approval is asked for; the three-way match's input from the order, its receipts and the
// supplier's documents; and payments: the reference each mode needs, never settling beyond what
// is owed, the TDS suggestion across the year's threshold and the cash warning. No I/O.
import { createHash } from 'node:crypto';
import { AppError, stateMachine } from '@platform/kernel';
import type { BoqRow } from './boq-rules';
import type { MatchDocument, MatchInput, Tolerances } from './invoice-match-rules';
import type { PlacementLine } from './purchase-approval-rules';
import type { LineReceived } from './receiving-rules';
import { PRICE_UNITS, type PriceUnit } from './rules';
import type { KeptLine } from './supplier-document-rules';

// ---------------------------------------------------------------------------------------------
// Suppliers (O-S1)

export const SUPPLIER_STATUSES = ['active', 'archived'] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const SUPPLIER_NAME_MAX = 200;
export const CONTACT_MAX = 120;
export const ADDRESS_MAX = 300;
export const CITY_MAX = 100;
export const EMAIL_MAX = 200;

/** A GSTIN's form: state, PAN, entity number, `Z`, check character. */
export const GSTIN_FORM = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN_FORM = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
/** A Udyam (MSME) registration number, `UDYAM-KA-01-0012345`. */
export const UDYAM_FORM = /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/;
export const PINCODE_FORM = /^[1-9][0-9]{5}$/;
export const PHONE_FORM = /^\+?[0-9 -]{8,20}$/;
export const EMAIL_FORM = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** GST state codes: 01 to 38, and 97 (other territory). */
const STATE_CODES = new Set([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, '0')),
  '97',
]);
export const isStateCode = (code: string): boolean => STATE_CODES.has(code);

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The check character of a GSTIN's first fourteen characters (GSTN's mod-36 scheme). */
export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = GSTIN_CHARS.indexOf(first14[i]!);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36]!;
}

/** Whether a GSTIN is well formed: its form, a real state code and its check character. */
export function gstinValid(gstin: string): boolean {
  return (
    GSTIN_FORM.test(gstin) &&
    isStateCode(gstin.slice(0, 2)) &&
    gstinCheckCharacter(gstin.slice(0, 14)) === gstin[14]
  );
}

/** The PAN inside a GSTIN. */
export const panOfGstin = (gstin: string): string => gstin.slice(2, 12);

export interface SupplierInput {
  name: string;
  gstin?: string | null | undefined;
  pan?: string | null | undefined;
  udyam?: string | null | undefined;
  contactName?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  addressLine?: string | null | undefined;
  city: string;
  stateCode: string;
  pincode?: string | null | undefined;
}

/** A supplier as kept: words trimmed, codes upper-cased, absent fields null. */
export interface SupplierFields {
  name: string;
  gstin: string | null;
  pan: string | null;
  udyam: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  addressLine: string | null;
  city: string;
  stateCode: string;
  pincode: string | null;
}

const words = (value: string | null | undefined): string | null => {
  const t = value?.trim().replace(/\s+/g, ' ');
  return t ? t : null;
};
const code = (value: string | null | undefined): string | null => {
  const t = value?.trim().toUpperCase().replace(/\s+/g, '');
  return t ? t : null;
};

/** O-S1: a supplier's fields as kept, or what is wrong with them (none: it may be kept). */
export function supplierOf(input: SupplierInput): { fields: SupplierFields; problems: string[] } {
  const fields: SupplierFields = {
    name: words(input.name) ?? '',
    gstin: code(input.gstin),
    pan: code(input.pan),
    udyam: code(input.udyam),
    contactName: words(input.contactName),
    phone: words(input.phone),
    email: words(input.email)?.toLowerCase() ?? null,
    addressLine: words(input.addressLine),
    city: words(input.city) ?? '',
    stateCode: (input.stateCode ?? '').trim(),
    pincode: code(input.pincode),
  };
  const problems: string[] = [];
  if (!fields.name || fields.name.length > SUPPLIER_NAME_MAX) {
    problems.push(`a name of 1 to ${SUPPLIER_NAME_MAX} characters`);
  }
  if (fields.gstin !== null) {
    if (!gstinValid(fields.gstin)) problems.push('a GSTIN of the right form and check character');
    else if (fields.gstin.slice(0, 2) !== fields.stateCode) {
      problems.push('the GSTIN’s state is the address’s state');
    }
    if (fields.pan !== null && fields.pan !== panOfGstin(fields.gstin)) {
      problems.push('the PAN is the one inside the GSTIN');
    }
    if (fields.pan === null) fields.pan = panOfGstin(fields.gstin);
  }
  if (fields.pan !== null && !PAN_FORM.test(fields.pan)) problems.push('a PAN of the right form');
  if (fields.udyam !== null && !UDYAM_FORM.test(fields.udyam)) {
    problems.push('a Udyam number as UDYAM-XX-00-0000000');
  }
  if (fields.contactName !== null && fields.contactName.length > CONTACT_MAX) {
    problems.push(`a contact name of at most ${CONTACT_MAX} characters`);
  }
  if (fields.phone !== null && !PHONE_FORM.test(fields.phone)) problems.push('a phone number');
  if (
    fields.email !== null &&
    (!EMAIL_FORM.test(fields.email) || fields.email.length > EMAIL_MAX)
  ) {
    problems.push('an email address');
  }
  if (fields.addressLine !== null && fields.addressLine.length > ADDRESS_MAX) {
    problems.push(`an address of at most ${ADDRESS_MAX} characters`);
  }
  if (!fields.city || fields.city.length > CITY_MAX) problems.push('the city');
  if (!isStateCode(fields.stateCode)) problems.push('a GST state code (01 to 38, or 97)');
  if (fields.pincode !== null && !PINCODE_FORM.test(fields.pincode)) {
    problems.push('a six-digit PIN code');
  }
  return { fields, problems };
}

// ---------------------------------------------------------------------------------------------
// Orders (O-P1 to O-P3)

export const OUTSIDE_PO_STATUSES = ['draft', 'issued', 'closed', 'cancelled'] as const;
export type OutsidePoStatus = (typeof OUTSIDE_PO_STATUSES)[number];

/** O-P3: drafted, issued, then closed (all received, or the rest closed); cancelled before. */
export const OUTSIDE_PO = stateMachine<OutsidePoStatus>('outside_po', {
  draft: ['issued', 'cancelled'],
  issued: ['closed', 'cancelled'],
  closed: [],
  cancelled: [],
});

/** States in which goods may still come and money is owed. */
export const OUTSIDE_PO_OPEN: readonly OutsidePoStatus[] = ['issued'];

export const DESCRIPTION_MAX = 300;
export const TERMS_MAX = 1000;
export const QUANTITY_MAX = 10_000_000;
/** A rate of at most ₹10 crore a unit, in paise. */
export const RATE_MAX = 1_000_000_000n;
export const GST_RATE_MAX_BPS = 10_000;
export const LINES_CEILING = 200;
export const HSN_FORM = /^[0-9]{4,8}$/;
const PAISE_FORM = /^(0|[1-9][0-9]{0,15})$/;

/** A line as a member types it (or a BOQ row makes it). */
export interface OutsideLineInput {
  /** A catalogue variant; absent or null: a free-text item. */
  variantId?: string | null | undefined;
  description: string;
  hsn?: string | null | undefined;
  unit: string;
  quantity: number;
  /** Whole paise per unit, as digits. */
  ratePaise: string;
  gstRateBps: number;
  /** The BOQ row it came from, when the order was raised from one. */
  boqRowNo?: number | null | undefined;
}

/** A line as kept on the order. Money is whole paise as digits (jsonb keeps no bigint). */
export interface OutsideLine {
  lineNo: number;
  variantId: string | null;
  /** O-P1: what site stock and budgets key it by: the variant, or `item:<digest>`. */
  itemKey: string;
  description: string;
  hsn: string | null;
  unit: PriceUnit;
  quantity: number;
  ratePaise: string;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
  totalPaise: string;
  boqRowNo: number | null;
}

export interface OutsideTotals {
  taxablePaise: bigint;
  gstPaise: bigint;
  freightPaise: bigint;
  freightGstPaise: bigint;
  totalPaise: bigint;
}

/** GST at a rate in basis points, half up to the paisa. */
export const gstAt = (amount: bigint, rateBps: number): bigint =>
  amount <= 0n || rateBps <= 0 ? 0n : (amount * BigInt(rateBps) + 5_000n) / 10_000n;

/** O-P1: the words of a free-text item as its key reads them: case and spacing aside. */
export const itemWords = (description: string): string =>
  description.trim().toLowerCase().replace(/\s+/g, ' ');

/** O-P1: the key a line takes in site stock and budgets: its variant, or its words' digest. */
export const itemKeyOf = (variantId: string | null, description: string): string =>
  variantId ??
  `item:${createHash('sha256').update(itemWords(description)).digest('hex').slice(0, 24)}`;

export const isPriceUnit = (unit: string): unit is PriceUnit =>
  (PRICE_UNITS as readonly string[]).includes(unit);

/**
 * O-P1: the lines as kept, numbered from 1, each priced (taxable = quantity × rate; GST half up),
 * or what is wrong with them. `variantOk` says whether a variant is a known one.
 */
export function outsideLinesOf(
  input: readonly OutsideLineInput[],
  maxLines: number,
  variantOk: (variantId: string) => boolean = () => true,
): { lines: OutsideLine[]; problems: string[] } {
  const problems: string[] = [];
  if (input.length < 1 || input.length > Math.min(maxLines, LINES_CEILING)) {
    problems.push(`an order has 1 to ${Math.min(maxLines, LINES_CEILING)} lines`);
  }
  const lines: OutsideLine[] = [];
  input.forEach((l, i) => {
    const lineNo = i + 1;
    const at = `line ${lineNo}`;
    const description = words(l.description) ?? '';
    const variantId = l.variantId?.trim() || null;
    const unit = l.unit.trim().toUpperCase();
    const hsn = l.hsn?.trim() || null;
    if (!description || description.length > DESCRIPTION_MAX) {
      problems.push(`${at}: a description of 1 to ${DESCRIPTION_MAX} characters`);
    }
    if (variantId !== null && !variantOk(variantId)) problems.push(`${at}: an unknown product`);
    if (!isPriceUnit(unit)) problems.push(`${at}: a unit among ${PRICE_UNITS.join(', ')}`);
    if (hsn !== null && !HSN_FORM.test(hsn)) problems.push(`${at}: an HSN of 4 to 8 digits`);
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > QUANTITY_MAX) {
      problems.push(`${at}: a whole quantity of 1 or more`);
    }
    if (!PAISE_FORM.test(l.ratePaise) || BigInt(l.ratePaise) > RATE_MAX) {
      problems.push(`${at}: a rate in whole paise`);
    }
    if (!Number.isInteger(l.gstRateBps) || l.gstRateBps < 0 || l.gstRateBps > GST_RATE_MAX_BPS) {
      problems.push(`${at}: a GST rate of 0 to 100%`);
    }
    const ok =
      PAISE_FORM.test(l.ratePaise) && Number.isInteger(l.quantity) && l.quantity >= 1 && unit;
    const rate = ok ? BigInt(l.ratePaise) : 0n;
    const taxable = ok ? rate * BigInt(l.quantity) : 0n;
    const gst = gstAt(taxable, Number.isInteger(l.gstRateBps) ? l.gstRateBps : 0);
    lines.push({
      lineNo,
      variantId,
      itemKey: itemKeyOf(variantId, description || `line ${lineNo}`),
      description,
      hsn,
      unit: (isPriceUnit(unit) ? unit : 'NOS') as PriceUnit,
      quantity: l.quantity,
      ratePaise: rate.toString(),
      taxablePaise: taxable.toString(),
      gstRateBps: l.gstRateBps,
      gstPaise: gst.toString(),
      totalPaise: (taxable + gst).toString(),
      boqRowNo: l.boqRowNo ?? null,
    });
  });
  return { lines, problems };
}

/** O-P1: the order's totals: its lines', its freight and the freight's GST. */
export function outsideTotalsOf(
  lines: readonly Pick<OutsideLine, 'taxablePaise' | 'gstPaise'>[],
  freightPaise: bigint,
  freightGstRateBps: number,
): OutsideTotals {
  const taxablePaise = lines.reduce((s, l) => s + BigInt(l.taxablePaise), 0n);
  const gstPaise = lines.reduce((s, l) => s + BigInt(l.gstPaise), 0n);
  const freightGstPaise = gstAt(freightPaise, freightGstRateBps);
  return {
    taxablePaise,
    gstPaise,
    freightPaise,
    freightGstPaise,
    totalPaise: taxablePaise + gstPaise + freightPaise + freightGstPaise,
  };
}

/** O-P3: why a draft cannot be issued yet (every line needs a rate); null when it can. */
export function issueProblem(lines: readonly Pick<OutsideLine, 'lineNo' | 'ratePaise'>[]) {
  const free = lines.filter((l) => BigInt(l.ratePaise) === 0n).map((l) => l.lineNo);
  return free.length > 0 ? `give a rate on line ${free.join(', ')}` : null;
}

/**
 * O-P2: a BOQ row as an order line: its item and size as the description; its variant when the
 * buyer confirmed the match; its unit where it is a GST unit code (else `NOS`); its cart quantity,
 * or its quantity rounded up (1 when it has none). Its rate and GST are typed afterwards.
 */
export function lineFromBoqRow(row: BoqRow): OutsideLineInput {
  const unit = (row.unit ?? '').trim().toUpperCase();
  const typed = row.quantity === null ? Number.NaN : Number(row.quantity);
  const quantity = row.cartQuantity ?? (Number.isFinite(typed) && typed > 0 ? Math.ceil(typed) : 1);
  const description = [row.item, row.size].filter(Boolean).join(' ').slice(0, DESCRIPTION_MAX);
  return {
    variantId: row.match.confirmed ? row.match.variantId : null,
    description: description || `BOQ row ${row.rowNo}`,
    unit: isPriceUnit(unit) ? unit : 'NOS',
    quantity: Math.min(QUANTITY_MAX, Math.max(1, quantity)),
    ratePaise: '0',
    gstRateBps: 1800,
    boqRowNo: row.rowNo,
  };
}

/**
 * O-P4: what an approval of the order is asked for (TD-05's placement): the site, the supplier's
 * city and PIN code, and per line its item key with the supplier as the seller, units and taxable
 * amount (the goods before GST, as every approval reads them).
 */
export function outsidePlacementLines(
  supplierId: string,
  lines: readonly Pick<OutsideLine, 'itemKey' | 'quantity' | 'taxablePaise'>[],
): PlacementLine[] {
  return lines.map((l) => ({
    variantId: l.itemKey,
    sellerOrgId: supplierId,
    quantity: l.quantity,
    amountPaise: l.taxablePaise,
  }));
}

// ---------------------------------------------------------------------------------------------
// The match (O-I2)

/** One confirmed document as the match reads it. */
export function matchDocumentOf(doc: {
  id: string;
  kind: string;
  number: string;
  lines: readonly KeptLine[];
  freightPaise: bigint | null;
  freightGstPaise: bigint | null;
}): MatchDocument {
  return {
    id: doc.id,
    set: 'supplier',
    kind: doc.kind === 'credit_note' ? 'credit_note' : 'invoice',
    number: doc.number,
    lines: doc.lines
      .filter((l) => l.lineNo !== null)
      .map((l) => ({
        lineNo: l.lineNo!,
        quantity: Math.floor(Number(l.quantity)),
        taxablePaise: BigInt(l.taxablePaise),
        gstRateBps: l.gstRateBps,
        gstPaise: BigInt(l.gstPaise),
      })),
    freightPaise: doc.freightPaise,
    freightGstPaise: doc.freightGstPaise,
  };
}

/**
 * O-I2: TD-15's match input for an outside order: ordered is its lines and freight, received is
 * accepted per line, the supplier's set its confirmed documents; nothing is issued by the
 * platform. The receipt leg is compared once anything was received (`lastReceivedAt`).
 */
export function outsideMatchInput(input: {
  lines: readonly OutsideLine[];
  freightPaise: bigint;
  freightGstPaise: bigint;
  received: readonly Pick<LineReceived, 'lineNo' | 'accepted' | 'held'>[];
  lastReceivedAt: Date | null;
  documents: readonly MatchDocument[];
  duplicates: ReadonlyMap<string, readonly string[]>;
  tolerances: Tolerances;
  now: Date;
}): MatchInput {
  return {
    ordered: input.lines.map((l) => ({
      lineNo: l.lineNo,
      quantity: l.quantity,
      taxablePaise: BigInt(l.taxablePaise),
      gstRateBps: l.gstRateBps,
      gstPaise: BigInt(l.gstPaise),
    })),
    freight: { paise: input.freightPaise, gstPaise: input.freightGstPaise },
    received: input.received.map((r) => ({
      lineNo: r.lineNo,
      accepted: r.accepted,
      held: r.held,
      returned: 0,
    })),
    deliveredAt: input.lastReceivedAt,
    receiptRecorded: input.lastReceivedAt !== null,
    issued: [],
    supplier: input.documents,
    issuedNumber: null,
    duplicates: input.duplicates,
    receiptWaitDays: 0,
    tolerances: input.tolerances,
    now: input.now,
  };
}

/** O-M2: what the confirmed documents bill, invoices less credit notes, with freight and GST. */
export const invoicedTotal = (docs: readonly { kind: string; totalPaise: bigint }[]): bigint =>
  docs.reduce((s, d) => s + (d.kind === 'credit_note' ? -d.totalPaise : d.totalPaise), 0n);

// ---------------------------------------------------------------------------------------------
// Payments (O-M1 to O-M3)

export const PAYMENT_MODES = ['neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'other'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const TDS_SECTIONS = ['none', '194Q', '194C', 'other'] as const;
export type TdsSection = (typeof TDS_SECTIONS)[number];
export const PAYMENT_STATUSES = ['recorded', 'voided'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_NOTE_MAX = 300;

/** A bank's UTR or a UPI reference: letters and digits; a cheque's number: six digits. */
const UTR_FORM = /^[A-Z0-9]{6,30}$/;
const CHEQUE_FORM = /^[0-9]{6}$/;
const OTHER_FORM = /^[A-Z0-9/ -]{1,40}$/;

export interface PaymentInput {
  paidOn: string;
  amountPaise: string;
  mode: PaymentMode;
  reference?: string | null | undefined;
  tdsSection: TdsSection;
  tdsPaise: string;
  note?: string | null | undefined;
}

export interface PaymentFields {
  paidOn: string;
  amountPaise: bigint;
  mode: PaymentMode;
  reference: string | null;
  tdsSection: TdsSection;
  tdsPaise: bigint;
  note: string | null;
}

const isDay = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * O-M1: a payment as kept, or what is wrong with it: a real day no later than today and no earlier
 * than `earliest`; an amount above nothing; the reference its mode needs (a UTR for a bank
 * transfer or UPI, a cheque's number, none for cash); TDS of nothing under `none`, something under
 * a section.
 */
export function paymentOf(
  input: PaymentInput,
  today: string,
  earliest: string,
): { fields: PaymentFields; problems: string[] } {
  const problems: string[] = [];
  const reference = code(input.reference);
  const amount = PAISE_FORM.test(input.amountPaise) ? BigInt(input.amountPaise) : -1n;
  const tds = PAISE_FORM.test(input.tdsPaise) ? BigInt(input.tdsPaise) : -1n;
  if (!isDay(input.paidOn) || input.paidOn > today || input.paidOn < earliest) {
    problems.push('the day it was paid: not in the future, nor before the order');
  }
  if (amount <= 0n) problems.push('an amount above nothing, in whole paise');
  if (tds < 0n) problems.push('TDS in whole paise');
  if (input.tdsSection === 'none' && tds > 0n) problems.push('a section for the TDS deducted');
  if (input.tdsSection !== 'none' && tds === 0n) problems.push('the TDS deducted under it');
  switch (input.mode) {
    case 'neft':
    case 'rtgs':
    case 'imps':
    case 'upi':
      if (reference === null || !UTR_FORM.test(reference)) {
        problems.push('the UTR or reference, letters and digits');
      }
      break;
    case 'cheque':
      if (reference === null || !CHEQUE_FORM.test(reference)) {
        problems.push('the cheque’s six-digit number');
      }
      break;
    case 'cash':
      if (reference !== null) problems.push('no reference for cash');
      break;
    case 'other':
      if (reference !== null && !OTHER_FORM.test(reference)) problems.push('a short reference');
      break;
  }
  const note = words(input.note);
  if (note !== null && note.length > PAYMENT_NOTE_MAX) {
    problems.push(`a note of at most ${PAYMENT_NOTE_MAX} characters`);
  }
  return {
    fields: {
      paidOn: input.paidOn,
      amountPaise: amount,
      mode: input.mode,
      reference,
      tdsSection: input.tdsSection,
      tdsPaise: tds < 0n ? 0n : tds,
      note,
    },
    problems,
  };
}

/** O-M2: the most the payments may settle: the larger of what is invoiced and what was ordered. */
export const owedCeiling = (invoicedPaise: bigint, orderedPaise: bigint): bigint =>
  invoicedPaise > orderedPaise ? invoicedPaise : orderedPaise;

/**
 * What the supplier is owed before payments: once an invoice is confirmed, what the confirmed
 * documents come to (net of credit notes), since a short receipt is billed short; before any,
 * what was ordered (an advance is paid against it). The ceiling above stays the larger of the two.
 */
export const amountOwed = (
  confirmed: readonly { kind: string; totalPaise: bigint }[],
  orderedPaise: bigint,
): bigint =>
  confirmed.some((d) => d.kind !== 'credit_note') ? invoicedTotal(confirmed) : orderedPaise;

/** O-M2: whether a payment would settle beyond what is owed (paid and TDS together). */
export const beyondOwed = (input: {
  settledPaise: bigint;
  paymentPaise: bigint;
  invoicedPaise: bigint;
  orderedPaise: bigint;
}): boolean =>
  input.settledPaise + input.paymentPaise > owedCeiling(input.invoicedPaise, input.orderedPaise);

/** What one payment settles: the money paid and the TDS deducted from it. */
export const settledBy = (p: { amountPaise: bigint; tdsPaise: bigint }) =>
  p.amountPaise + p.tdsPaise;

/**
 * O-M3 (an engineering reading of s.194Q; CA to confirm): the TDS a payment settling `grossPaise`
 * would bear, given what the supplier was already paid this financial year: the rate on what
 * passes the threshold with this payment, half up; the higher rate without a PAN.
 */
export function tdsSuggestion(input: {
  yearBeforePaise: bigint;
  grossPaise: bigint;
  thresholdPaise: bigint;
  rateBps: number;
  noPanRateBps: number;
  hasPan: boolean;
}): bigint {
  const above = (n: bigint) => (n > input.thresholdPaise ? n - input.thresholdPaise : 0n);
  const base = above(input.yearBeforePaise + input.grossPaise) - above(input.yearBeforePaise);
  if (base <= 0n) return 0n;
  return gstAt(base, input.hasPan ? input.rateBps : input.noPanRateBps);
}

/** The Indian financial year (April to March) of a day, as its first and last days. */
export function financialYearDays(day: string): { from: string; to: string } {
  const year = Number(day.slice(0, 4));
  const start = Number(day.slice(5, 7)) >= 4 ? year : year - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/** O-M3 (s.40A(3), CA to confirm): cash to one supplier in a day above the limit is warned. */
export const cashOverLimit = (input: {
  mode: PaymentMode;
  sameDayCashPaise: bigint;
  amountPaise: bigint;
  limitPaise: bigint;
}): boolean =>
  input.mode === 'cash' && input.sameDayCashPaise + input.amountPaise > input.limitPaise;

/** 422 for a body the rules refuse, its problems in words. */
export const invalid = (code: string, problems: readonly string[]) =>
  new AppError(code, 422, `Give ${problems.join('; ')}.`, { problems: [...problems] });
