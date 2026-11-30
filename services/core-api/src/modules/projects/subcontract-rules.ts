// Subcontract work orders' rules (docs/design/subcontracts.md S1–S12): the bases, a bill's lines
// from each item's position (FG-20's measurement-book rules: thousandths, half-up per line, the
// cumulative cap), its deductions in order (retention, recorded TDS, advance recovery,
// back-charges) and its net, the TDS bound and section by payee and date, the outside party's
// identity checks, and pay-when-paid's dates. Pure: integer paise and thousandths, no I/O.
import { AppError, stateMachine } from '@platform/kernel';
import {
  GST_SLABS_BPS,
  isItemUnit,
  lineAmountPaise,
  MAX_QTY_MILLI,
  MAX_RATE_PAISE,
  MAX_SCHEDULE_PAISE,
  pctOf,
  QUANTITY,
  SAC,
  toMilli,
  type ItemUnit,
  type MeasurementStatus,
} from './running-bill-rules';

export const WORK_ORDER_STATUSES = ['issued', 'active', 'closed', 'declined', 'withdrawn'] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];
export const WORK_ORDER = stateMachine<WorkOrderStatus>('work_order', {
  issued: ['active', 'declined', 'withdrawn'],
  active: ['closed'],
  closed: [],
  declined: [],
  withdrawn: [],
});

export const PARTY_KINDS = ['platform', 'outside'] as const;
export type PartyKind = (typeof PARTY_KINDS)[number];
export const BASES = ['item_rate', 'piece_rate', 'lump_sum', 'gang'] as const;
export type Basis = (typeof BASES)[number];
/** §4.6: whose TDS rate bounds a bill: an individual or HUF, anyone else, or no PAN given. */
export const PAYEES = ['individual_huf', 'other', 'no_pan'] as const;
export type Payee = (typeof PAYEES)[number];
export const MEASUREMENT_SOURCES = ['site', 'attendance'] as const;
export type MeasurementSource = (typeof MEASUREMENT_SOURCES)[number];
export const BACKCHARGE_KINDS = ['material', 'damage', 'rework', 'other'] as const;
export type BackchargeKind = (typeof BACKCHARGE_KINDS)[number];
export const BACKCHARGE_STATUSES = ['open', 'deducted', 'withdrawn'] as const;
export type BackchargeStatus = (typeof BACKCHARGE_STATUSES)[number];
export const SUB_TDS_SECTIONS = ['194C', '393'] as const;
export type SubTdsSection = (typeof SUB_TDS_SECTIONS)[number];

export const MAX_WORK_ORDER_ITEMS = 300;
export const MAX_GANG = 50;
/** The longest period one attendance measurement covers. */
export const MAX_ATTENDANCE_DAYS = 31;

/** A work order's item as billing sees it; a piece rate has no cap (`null`). */
export interface SubItem {
  id: string;
  ratePaise: bigint;
  gstRateBps: number;
  qtyMilli: bigint | null;
}

export interface SubPosition {
  itemId: string;
  approvedQtyMilli: bigint;
  pendingQtyMilli: bigint;
  billedQtyMilli: bigint;
  excessQtyMilli: bigint;
}

/** Each item's quantities: approved (with corrections), pending, billed before and excess (S4). */
export function subPosition(
  item: Pick<SubItem, 'id' | 'qtyMilli'>,
  measurements: readonly { itemId: string; status: MeasurementStatus; quantityMilli: bigint }[],
  billedQtyMilli: bigint,
): SubPosition {
  let approved = 0n;
  let pending = 0n;
  for (const m of measurements) {
    if (m.itemId !== item.id) continue;
    if (m.status === 'approved') approved += m.quantityMilli;
    else if (m.status === 'submitted') pending += m.quantityMilli;
  }
  const excess = item.qtyMilli === null ? 0n : approved - item.qtyMilli;
  return {
    itemId: item.id,
    approvedQtyMilli: approved,
    pendingQtyMilli: pending,
    billedQtyMilli,
    excessQtyMilli: excess > 0n ? excess : 0n,
  };
}

/** S4: what may be billed of an item to date (no cap for a piece rate). */
export function subBillable(approvedQtyMilli: bigint, qtyMilli: bigint | null): bigint {
  const floor = approvedQtyMilli < 0n ? 0n : approvedQtyMilli;
  return qtyMilli !== null && floor > qtyMilli ? qtyMilli : floor;
}

export interface SubLine {
  itemId: string;
  cumulativeQtyMilli: bigint;
  previousQtyMilli: bigint;
  thisQtyMilli: bigint;
  ratePaise: bigint;
  amountPaise: bigint;
  gstPaise: bigint;
}

export interface OpenBackcharge {
  id: string;
  amountPaise: bigint;
}

export interface SubTerms {
  retentionBps: number;
  advanceRecoveryBps: number;
  /** S7: what of the advance the contractor recorded as paid. */
  advancePaidPaise: bigint;
  /** What earlier approved bills recovered. */
  advanceRecoveredPaise: bigint;
  /** §4.6: the most TDS this payee suffers, in bps of the gross. */
  tdsMaxBps: number;
}

export interface SubMoney {
  grossPaise: bigint;
  gstPaise: bigint;
  retentionPaise: bigint;
  tdsPaise: bigint;
  advanceRecoveryPaise: bigint;
  backchargePaise: bigint;
  netPaise: bigint;
}

export interface PreparedSubBill extends SubMoney {
  lines: SubLine[];
  final: boolean;
  /** S8: the back-charges this bill deducts, whole. */
  backchargeIds: string[];
}

const problem = (code: string, message: string) => new AppError(code, 409, message);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** §4.4: the lines of bill N from each item's position. */
export function subLines(
  items: readonly SubItem[],
  positions: ReadonlyMap<string, SubPosition>,
): SubLine[] {
  const lines: SubLine[] = [];
  for (const item of items) {
    const p = positions.get(item.id);
    if (!p) continue;
    const cumulative = subBillable(p.approvedQtyMilli, item.qtyMilli);
    const previous = p.billedQtyMilli;
    if (cumulative === 0n && previous === 0n) continue;
    const thisQty = cumulative - previous;
    const amount = lineAmountPaise(item.ratePaise, thisQty);
    lines.push({
      itemId: item.id,
      cumulativeQtyMilli: cumulative,
      previousQtyMilli: previous,
      thisQtyMilli: thisQty,
      ratePaise: item.ratePaise,
      amountPaise: amount,
      gstPaise: pctOf(amount, item.gstRateBps),
    });
  }
  return lines;
}

/** §4.4: bill N with its deductions in order and its net (S5–S8). */
export function prepareSubBill(
  items: readonly SubItem[],
  positions: ReadonlyMap<string, SubPosition>,
  terms: SubTerms,
  backcharges: readonly OpenBackcharge[],
  options: { final: boolean; tdsPaise: bigint },
): PreparedSubBill {
  const lines = subLines(items, positions);
  const grossPaise = lines.reduce((s, l) => s + l.amountPaise, 0n);
  if (grossPaise <= 0n) {
    throw problem('BILL_EMPTY', 'Nothing new is measured and approved to bill.');
  }
  if (grossPaise > MAX_SCHEDULE_PAISE) {
    throw problem('BILL_TOO_LARGE', 'This bill is larger than one may be.');
  }
  const gstPaise = lines.reduce((s, l) => s + l.gstPaise, 0n);
  if (gstPaise < 0n) {
    throw problem(
      'BILL_NEEDS_CREDIT_NOTE',
      'This bill takes back more GST than it charges; add work or settle it with a credit note.',
    );
  }
  const money = subBillMoney(grossPaise, gstPaise, terms, backcharges, options);
  return { lines, final: options.final, ...money };
}

/** S5–S8: deductions in order (retention, TDS, advance recovery, back-charges) and the net. */
export function subBillMoney(
  grossPaise: bigint,
  gstPaise: bigint,
  terms: SubTerms,
  backcharges: readonly OpenBackcharge[],
  options: { final: boolean; tdsPaise: bigint },
): SubMoney & { backchargeIds: string[] } {
  const tdsPaise = options.tdsPaise;
  if (tdsPaise < 0n) throw new AppError('TDS_INVALID', 422, 'TDS is zero or more.');
  if (tdsPaise > (grossPaise * BigInt(terms.tdsMaxBps)) / 10_000n) {
    throw new AppError('TDS_INVALID', 422, 'That is more TDS than this payee suffers.');
  }
  const retentionPaise = pctOf(grossPaise, terms.retentionBps);
  let room = grossPaise - retentionPaise - tdsPaise;
  if (room < 0n) throw problem('BILL_EMPTY', 'The deductions are more than the bill.');
  const left = terms.advancePaidPaise - terms.advanceRecoveredPaise;
  const outstanding = left > 0n ? left : 0n;
  const wanted = options.final
    ? outstanding
    : min(outstanding, pctOf(grossPaise, terms.advanceRecoveryBps));
  const advanceRecoveryPaise = min(wanted, room);
  if (options.final && advanceRecoveryPaise < outstanding) {
    throw problem(
      'ADVANCE_NOT_RECOVERED',
      'The final bill is too small to recover the rest of the advance.',
    );
  }
  room -= advanceRecoveryPaise;
  const backchargeIds: string[] = [];
  let backchargePaise = 0n;
  for (const charge of backcharges) {
    if (charge.amountPaise <= 0n) continue;
    if (charge.amountPaise <= room) {
      backchargeIds.push(charge.id);
      backchargePaise += charge.amountPaise;
      room -= charge.amountPaise;
    } else if (options.final) {
      throw problem(
        'BACKCHARGES_EXCEED_BILL',
        'The final bill is too small to take the open back-charges; settle or withdraw them first.',
      );
    }
  }
  const netPaise =
    grossPaise + gstPaise - retentionPaise - tdsPaise - advanceRecoveryPaise - backchargePaise;
  return {
    grossPaise,
    gstPaise,
    retentionPaise,
    tdsPaise,
    advanceRecoveryPaise,
    backchargePaise,
    netPaise,
    backchargeIds,
  };
}

/** S5: the parts add up and none is negative; the database checks the same. */
export function subReconciles(b: SubMoney): boolean {
  const deductions = b.retentionPaise + b.tdsPaise + b.advanceRecoveryPaise + b.backchargePaise;
  return (
    [b.gstPaise, b.retentionPaise, b.tdsPaise, b.advanceRecoveryPaise, b.backchargePaise].every(
      (p) => p >= 0n,
    ) &&
    b.grossPaise > 0n &&
    b.grossPaise - deductions >= 0n &&
    b.netPaise === b.grossPaise + b.gstPaise - deductions
  );
}

/** §4.1: a work order's value with GST (items without a quantity count nothing). */
export function workOrderValue(
  items: readonly Pick<SubItem, 'ratePaise' | 'gstRateBps' | 'qtyMilli'>[],
): bigint {
  return items.reduce((sum, item) => {
    if (item.qtyMilli === null) return sum;
    const amount = lineAmountPaise(item.ratePaise, item.qtyMilli);
    return sum + amount + pctOf(amount, item.gstRateBps);
  }, 0n);
}

/** An item as the contractor writes it. */
export interface SubItemInput {
  code: string;
  description: string;
  unit: string;
  /** Required except for a piece rate. */
  quantity?: string | undefined;
  ratePaise: bigint;
  gstRateBps: number;
  sacCode: string;
}

/** §4.1: an item's checks under its basis; null when it is sound. */
export function subItemProblem(basis: Basis, item: SubItemInput): string | null {
  if (item.description.trim().length === 0) return 'Each item has a description.';
  if (!isItemUnit(item.unit)) return `${item.unit} is not a unit.`;
  const quantity = item.quantity?.trim();
  if (quantity !== undefined && quantity !== '') {
    if (!QUANTITY.test(quantity) || toMilli(quantity) <= 0n || toMilli(quantity) > MAX_QTY_MILLI) {
      return 'A quantity is above zero, with up to three decimal places.';
    }
  } else if (basis !== 'piece_rate') {
    return 'Each item has a quantity.';
  }
  if (item.ratePaise < 0n || item.ratePaise > MAX_RATE_PAISE) return 'A rate is zero or more.';
  if (!(GST_SLABS_BPS as readonly number[]).includes(item.gstRateBps)) return 'Choose a GST slab.';
  if (!SAC.test(item.sacCode)) return 'A SAC is 4 to 8 digits.';
  if (basis === 'lump_sum' && (item.unit !== 'job' || quantity !== '1')) {
    return 'A lump sum is one job of quantity 1.';
  }
  if (basis === 'gang' && item.unit !== 'day') return 'A gang is paid by the man-day.';
  return null;
}

/** §4.1: the items of a work order together. */
export function subItemsProblem(basis: Basis, items: readonly SubItemInput[]): string | null {
  if (items.length === 0 || items.length > MAX_WORK_ORDER_ITEMS) {
    return `A work order has 1 to ${MAX_WORK_ORDER_ITEMS} items.`;
  }
  if (basis === 'lump_sum' && items.length !== 1) return 'A lump sum is one item.';
  for (const [i, item] of items.entries()) {
    const p = subItemProblem(basis, item);
    if (p) return `Item ${i + 1}: ${p}`;
  }
  return null;
}

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
/** An Indian mobile, as kept: ten digits starting 6–9. */
export const MOBILE = /^[6-9]\d{9}$/;

/** `+91 98450-12345` → `9845012345`; null when it is not a mobile. */
export function mobileOf(phone: string): string | null {
  const digits = phone.replace(/[\s\-()]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0)/, '');
  return MOBILE.test(digits) ? digits : null;
}

/**
 * D5: what an outside party's tax identity keeps: a GSTIN whole (a public register), the PAN only
 * as its fourth letter (the holder's type) and last four characters. The GSTIN's PAN is its 3rd–12th
 * characters.
 */
export function outsideIdentity(input: { gstin?: string | undefined; pan?: string | undefined }): {
  gstin: string | null;
  panKind: string | null;
  panLast4: string | null;
} {
  const gstin = input.gstin?.trim().toUpperCase() || null;
  const pan = input.pan?.trim().toUpperCase() || null;
  if (gstin && !GSTIN.test(gstin)) throw partyInvalid('That is not a GSTIN.');
  if (pan && !PAN.test(pan)) throw partyInvalid('That is not a PAN.');
  const holder = pan ?? (gstin ? gstin.slice(2, 12) : null);
  if (pan && gstin && gstin.slice(2, 12) !== pan) {
    throw partyInvalid('The PAN is not the GSTIN’s.');
  }
  return {
    gstin,
    panKind: holder ? holder[3]! : null,
    panLast4: holder ? holder.slice(6) : null,
  };
}

const partyInvalid = (message: string) => new AppError('PARTY_INVALID', 422, message);

/** §4.6: the payee for TDS from a PAN's fourth letter (P individual, H HUF) or its absence. */
export function payeeOf(panKind: string | null): Payee {
  if (!panKind) return 'no_pan';
  return panKind === 'P' || panKind === 'H' ? 'individual_huf' : 'other';
}

/** §4.6: the section a bill dated `day` records under: s.393 from the new Act's day, else 194C. */
export const tdsSectionOn = (day: string, newActFrom: string): SubTdsSection =>
  day >= newActFrom ? '393' : '194C';

/** `YYYY-MM-DD` plus `days`, in the calendar (UTC arithmetic on a date only). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`, inclusive of both. */
export function daysInclusive(from: string, to: string): number {
  return (
    Math.round(
      (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) /
        86_400_000,
    ) + 1
  );
}

export const DUE_STATES = ['not_approved', 'waiting', 'due', 'settled'] as const;
export type DueState = (typeof DUE_STATES)[number];

/**
 * §4.8, S11: when an approved bill falls due. Linked to the client's payment, it waits until that
 * is paid; then (or from approval, unlinked) `payDays` later. The MSMED latest date is shown beside
 * it, and a due date past it is flagged.
 */
export function dueOf(input: {
  approvedOn: string | null;
  linked: boolean;
  clientPaidOn: string | null;
  payDays: number;
  msmeMaxDays: number;
  settled: boolean;
}): { state: DueState; dueOn: string | null; latestOn: string | null; pastLatest: boolean } {
  if (!input.approvedOn)
    return { state: 'not_approved', dueOn: null, latestOn: null, pastLatest: false };
  const latestOn = addDays(input.approvedOn, input.msmeMaxDays);
  const from = input.linked ? input.clientPaidOn : input.approvedOn;
  const dueOn = from
    ? addDays(from > input.approvedOn ? from : input.approvedOn, input.payDays)
    : null;
  const state: DueState = input.settled ? 'settled' : dueOn ? 'due' : 'waiting';
  return { state, dueOn, latestOn, pastLatest: dueOn !== null && dueOn > latestOn };
}

/** S7: what of a kind of payment is still due. */
export function roomOf(due: bigint, paid: bigint): bigint {
  const left = due - paid;
  return left > 0n ? left : 0n;
}

export type { ItemUnit };
