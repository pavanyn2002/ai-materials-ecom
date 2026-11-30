// A business's off-platform purchases on the web (docs/design/off-platform-purchases.md §6;
// FG-23): the links that carry the business, each state's and mode's tone, what a member's role
// lets them do, and the forms read into core-api's bodies: a supplier, an order's lines (rupees
// as people write them, paise as the API takes them), a receipt's lines, a payment. Everything is
// checked again in core-api. Pure: unit-tested.
import { GST_STATES, PLACE_KINDS } from '@platform/contracts/gst-states';
import type { Tone } from './format';
import { percentToBps, rupeesToPaise } from './purchase-approvals';

export const SUPPLIER_ID = /^osp_[0-9A-HJKMNP-TV-Z]{26}$/;
export const OUTSIDE_PO_ID = /^opo_[0-9A-HJKMNP-TV-Z]{26}$/;
export const RECEIPT_ID = /^ogr_[0-9A-HJKMNP-TV-Z]{26}$/;
export const PAYMENT_ID = /^opy_[0-9A-HJKMNP-TV-Z]{26}$/;
const CONTEXT_ID = /^pcx_[0-9A-HJKMNP-TV-Z]{26}$/;
const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;
const BOQ_ID = /^boq_[0-9A-HJKMNP-TV-Z]{26}$/;

/** core-api's bounds (outside-purchase-rules.ts). */
export const MAX_LINES = 100;
export const MAX_DESCRIPTION = 300;
export const MAX_QUANTITY = 10_000_000;
export const MAX_TERMS = 1000;
export const MIN_REASON = 3;
export const MAX_REASON = 500;

/** The GST unit codes the price lists use. */
export const UNITS = [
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
export const PO_STATUSES = ['draft', 'issued', 'closed', 'cancelled'] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
export const PAYMENT_MODES = ['neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'other'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const TDS_SECTIONS = ['none', '194Q', '194C', 'other'] as const;
export type TdsSection = (typeof TDS_SECTIONS)[number];
/** GST states, as a supplier's address names them (code and name), from the shared list. */
export const STATE_CODES: readonly [string, string][] = GST_STATES.filter(
  (s) => PLACE_KINDS.includes(s.kind) && s.gstinPrefix !== undefined && !s.legacyOf,
).map((s) => [s.code, s.name]);

const forOrg = (orgId: string) => new URLSearchParams({ for: orgId }).toString();
/** The business's outside purchases, and one order. */
export const outsideHref = (orgId: string) => `/account/purchases/outside?${forOrg(orgId)}`;
export const outsideOrderHref = (orgId: string, poId: string) =>
  `/account/purchases/outside/${poId}?${forOrg(orgId)}`;

export const PO_TONE: Readonly<Record<PoStatus, Tone>> = {
  draft: 'waiting',
  issued: 'safe',
  closed: 'done',
  cancelled: 'neutral',
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const text = (v: FormDataEntryValue | null | undefined) => (typeof v === 'string' ? v.trim() : '');
const optional = (v: FormDataEntryValue | null | undefined) => text(v) || null;
const whole = (v: string, min: number): number | null => {
  if (!/^\d{1,8}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= MAX_QUANTITY ? n : null;
};
const oneOf = <T extends string>(values: readonly T[], v: string): T | null =>
  (values as readonly string[]).includes(v) ? (v as T) : null;

/** A supplier as core-api takes it (O-S1); GSTIN and the rest are checked there. */
export interface SupplierBody {
  name: string;
  gstin: string | null;
  udyam: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  addressLine: string | null;
  city: string;
  stateCode: string;
  pincode: string | null;
}

/** The supplier form read: a name, a city and a state at least. */
export function parseSupplier(form: FormData): Parsed<SupplierBody> {
  const name = text(form.get('name'));
  const city = text(form.get('city'));
  const stateCode = text(form.get('stateCode'));
  if (!name || name.length > 200 || !city || !/^\d{2}$/.test(stateCode)) {
    return { ok: false, error: 'SUPPLIER_INVALID' };
  }
  const gstin = optional(form.get('gstin'))?.toUpperCase() ?? null;
  return {
    ok: true,
    value: {
      name,
      gstin,
      udyam: optional(form.get('udyam'))?.toUpperCase() ?? null,
      contactName: optional(form.get('contactName')),
      phone: optional(form.get('phone')),
      email: optional(form.get('email')),
      addressLine: optional(form.get('addressLine')),
      city,
      stateCode,
      pincode: optional(form.get('pincode')),
    },
  };
}

/** A line as core-api takes it (O-P1). */
export interface LineBody {
  variantId?: string;
  description: string;
  hsn?: string;
  unit: (typeof UNITS)[number];
  quantity: number;
  ratePaise: string;
  gstRateBps: number;
  boqRowNo?: number;
}

/**
 * An order's lines from the form's rows (`line.<n>.<field>`): a row with no description is left
 * out; every other one needs a unit, a whole quantity, a rate in rupees and a GST rate in percent.
 */
export function parseLines(form: FormData, rows: number): Parsed<LineBody[]> {
  const lines: LineBody[] = [];
  for (let n = 0; n < Math.min(rows, MAX_LINES); n += 1) {
    const at = (field: string) => form.get(`line.${n}.${field}`);
    const description = text(at('description'));
    if (!description) continue;
    const unit = oneOf(UNITS, text(at('unit')).toUpperCase());
    const quantity = whole(text(at('quantity')), 1);
    const ratePaise = rupeesToPaise(text(at('rate')) || '0');
    const gstRateBps = percentToBps(text(at('gst')) || '0');
    const variantId = text(at('variantId'));
    const hsn = text(at('hsn'));
    const boqRowNo = text(at('boqRowNo'));
    if (
      description.length > MAX_DESCRIPTION ||
      !unit ||
      quantity === null ||
      ratePaise === null ||
      gstRateBps === null ||
      (variantId !== '' && !VARIANT_ID.test(variantId)) ||
      (hsn !== '' && !/^\d{4,8}$/.test(hsn))
    ) {
      return { ok: false, error: 'OUTSIDE_PO_INVALID' };
    }
    lines.push({
      description,
      unit,
      quantity,
      ratePaise,
      gstRateBps,
      ...(variantId ? { variantId } : {}),
      ...(hsn ? { hsn } : {}),
      ...(/^\d{1,6}$/.test(boqRowNo) ? { boqRowNo: Number(boqRowNo) } : {}),
    });
  }
  return lines.length > 0 ? { ok: true, value: lines } : { ok: false, error: 'OUTSIDE_PO_INVALID' };
}

/** A draft's terms: the supplier, the site, the freight and its GST, the date wanted, terms. */
export interface DraftTerms {
  supplierId: string;
  contextId: string;
  freightPaise: string;
  freightGstRateBps: number;
  wantedBy: string | null;
  termsNote: string | null;
}

export function parseDraftTerms(form: FormData): Parsed<DraftTerms> {
  const supplierId = text(form.get('supplierId'));
  const contextId = text(form.get('contextId'));
  const freightPaise = rupeesToPaise(text(form.get('freight')) || '0');
  const freightGstRateBps = percentToBps(text(form.get('freightGst')) || '0');
  const wantedBy = optional(form.get('wantedBy'));
  const termsNote = optional(form.get('termsNote'));
  if (
    !SUPPLIER_ID.test(supplierId) ||
    !CONTEXT_ID.test(contextId) ||
    freightPaise === null ||
    freightGstRateBps === null ||
    (wantedBy !== null && !/^\d{4}-\d{2}-\d{2}$/.test(wantedBy)) ||
    (termsNote !== null && termsNote.length > MAX_TERMS)
  ) {
    return { ok: false, error: 'OUTSIDE_PO_INVALID' };
  }
  return {
    ok: true,
    value: { supplierId, contextId, freightPaise, freightGstRateBps, wantedBy, termsNote },
  };
}

/** O-P2: a BOQ and its row numbers (`rows`: `3, 4, 7-9`). */
export function parseBoqRows(form: FormData): Parsed<{ boqId: string; rowNos: number[] }> {
  const boqId = text(form.get('boqId'));
  const rows = text(form.get('rows'));
  if (!BOQ_ID.test(boqId) || !rows) return { ok: false, error: 'OUTSIDE_PO_INVALID' };
  const out = new Set<number>();
  for (const part of rows.split(/[,\s]+/).filter(Boolean)) {
    const range = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(part);
    if (!range) return { ok: false, error: 'OUTSIDE_PO_INVALID' };
    const from = Number(range[1]);
    const to = Number(range[2] ?? range[1]);
    if (from < 1 || to < from || to - from > MAX_LINES)
      return { ok: false, error: 'OUTSIDE_PO_INVALID' };
    for (let n = from; n <= to; n += 1) out.add(n);
  }
  if (out.size === 0 || out.size > MAX_LINES) return { ok: false, error: 'OUTSIDE_PO_INVALID' };
  return { ok: true, value: { boqId, rowNos: [...out].sort((a, b) => a - b) } };
}

/** A receipt line as core-api takes it (O-R1). */
export interface ReceiptLineBody {
  lineNo: number;
  delivered?: number;
  counted: number;
  accepted: number;
  damaged: number;
  rejected: number;
  batch?: string;
}

/**
 * A receipt's lines from the form (`r.<lineNo>.<field>`): a line with nothing counted is left out;
 * accepted, damaged and rejected must add up to what was counted.
 */
export function parseReceiptLines(
  form: FormData,
  lineNos: readonly number[],
): Parsed<ReceiptLineBody[]> {
  const out: ReceiptLineBody[] = [];
  for (const lineNo of lineNos) {
    const at = (field: string) => text(form.get(`r.${lineNo}.${field}`));
    const counted = whole(at('counted') || '0', 0);
    const damaged = whole(at('damaged') || '0', 0);
    const rejected = whole(at('rejected') || '0', 0);
    const deliveredText = at('delivered');
    const delivered = deliveredText ? whole(deliveredText, 0) : undefined;
    if (counted === null || damaged === null || rejected === null || delivered === null) {
      return { ok: false, error: 'RECEIPT_INVALID' };
    }
    if (counted === 0) continue;
    const accepted = counted - damaged - rejected;
    if (accepted < 0) return { ok: false, error: 'RECEIPT_INVALID' };
    const batch = at('batch');
    out.push({
      lineNo,
      counted,
      accepted,
      damaged,
      rejected,
      ...(delivered !== undefined ? { delivered } : {}),
      ...(batch ? { batch: batch.slice(0, 60) } : {}),
    });
  }
  return out.length > 0 ? { ok: true, value: out } : { ok: false, error: 'RECEIPT_INVALID' };
}

/** A payment as core-api takes it (O-M1). */
export interface PaymentBody {
  paidOn: string;
  amountPaise: string;
  mode: PaymentMode;
  reference: string | null;
  tdsSection: TdsSection;
  tdsPaise: string;
  note: string | null;
}

export function parsePayment(form: FormData): Parsed<PaymentBody> {
  const paidOn = text(form.get('paidOn'));
  const amountPaise = rupeesToPaise(text(form.get('amount')));
  const mode = oneOf(PAYMENT_MODES, text(form.get('mode')));
  const tdsSection = oneOf(TDS_SECTIONS, text(form.get('tdsSection')) || 'none');
  const tdsPaise = rupeesToPaise(text(form.get('tds')) || '0');
  const reference = optional(form.get('reference'))?.toUpperCase() ?? null;
  const note = optional(form.get('note'));
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(paidOn) ||
    amountPaise === null ||
    BigInt(amountPaise) === 0n ||
    !mode ||
    !tdsSection ||
    tdsPaise === null
  ) {
    return { ok: false, error: 'PAYMENT_INVALID' };
  }
  return {
    ok: true,
    value: {
      paidOn,
      amountPaise,
      mode,
      reference: mode === 'cash' ? null : reference,
      tdsSection,
      tdsPaise,
      note,
    },
  };
}

/** A reason as core-api takes it: 3 to 500 characters. */
export function parseReason(form: FormData): string | null {
  const reason = text(form.get('reason'));
  return reason.length >= MIN_REASON && reason.length <= MAX_REASON ? reason : null;
}

/** What a member's role lets them do here, as core-api's permissions decide (O1). */
export const OUTSIDE_ROLES: Readonly<
  Record<string, { prepare: boolean; place: boolean; receive: boolean; approve: boolean }>
> = {
  owner: { prepare: true, place: true, receive: true, approve: true },
  purchaser: { prepare: true, place: false, receive: false, approve: false },
  receiver: { prepare: false, place: false, receive: true, approve: false },
};
export const mayOf = (role: string) =>
  OUTSIDE_ROLES[role] ?? { prepare: false, place: false, receive: false, approve: false };
