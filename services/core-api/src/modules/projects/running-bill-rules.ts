// The measurement book's and running-account bills' rules (docs/design/running-bills.md R1–R11):
// exact quantities in thousandths, a measurement's quantity from its dimensions, each item's
// position, a bill's lines and money, and the moves each record may make. Pure: integer paise and
// thousandths, no I/O, so every rule is unit- and property-tested.
import { AppError, stateMachine } from '@platform/kernel';

export const ITEM_CONTRACT_STATUSES = [
  'proposed',
  'active',
  'closed',
  'declined',
  'withdrawn',
] as const;
export type ItemContractStatus = (typeof ITEM_CONTRACT_STATUSES)[number];
/** R1: the statuses that make an item-rate contract the project's basis (one at a time). */
export const LIVE_ITEM_CONTRACT: readonly ItemContractStatus[] = ['proposed', 'active', 'closed'];

export const ITEM_CONTRACT = stateMachine<ItemContractStatus>('item_contract', {
  proposed: ['active', 'declined', 'withdrawn'],
  active: ['closed'],
  closed: [],
  declined: [],
  withdrawn: [],
});

export const MEASUREMENT_STATUSES = ['submitted', 'approved', 'disputed', 'withdrawn'] as const;
export type MeasurementStatus = (typeof MEASUREMENT_STATUSES)[number];
export const MEASUREMENT_KINDS = ['measure', 'correction'] as const;
export type MeasurementKind = (typeof MEASUREMENT_KINDS)[number];
/** R3: decided once; an approved measurement is put right only by a correction. */
export const MEASUREMENT = stateMachine<MeasurementStatus>('measurement', {
  submitted: ['approved', 'disputed', 'withdrawn'],
  approved: [],
  disputed: [],
  withdrawn: [],
});

export const VARIATION_STATUSES = ['proposed', 'accepted', 'rejected', 'withdrawn'] as const;
export type VariationStatus = (typeof VARIATION_STATUSES)[number];
export const VARIATION = stateMachine<VariationStatus>('variation', {
  proposed: ['accepted', 'rejected', 'withdrawn'],
  accepted: [],
  rejected: [],
  withdrawn: [],
});

export const BILL_STATUSES = ['submitted', 'approved', 'returned'] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];
export const BILL = stateMachine<BillStatus>('ra_bill', {
  submitted: ['approved', 'returned'],
  approved: [],
  returned: [],
});

export const ITEM_SOURCES = ['quote', 'boq', 'manual'] as const;
export type ItemSource = (typeof ITEM_SOURCES)[number];
export const TDS_SECTIONS = ['194C', '393'] as const;
export type TdsSection = (typeof TDS_SECTIONS)[number];
export const PAYMENT_KINDS = ['advance', 'bill', 'retention'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_METHODS = ['bank', 'upi', 'cheque', 'cash', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** R10: which item-rate payable an escrow milestone carries. */
export const RA_PARTS = ['advance', 'bill', 'retention'] as const;
export type RaPart = (typeof RA_PARTS)[number];

/** §4.1: the units an item is measured in (the toolkit's, plus volume and weight). */
export const ITEM_UNITS = [
  'sqm',
  'sqft',
  'cum',
  'cft',
  'rmt',
  'rft',
  'nos',
  'kg',
  'mt',
  'litre',
  'bag',
  'set',
  'lot',
  'point',
  'day',
  'hour',
  'job',
] as const;
export type ItemUnit = (typeof ITEM_UNITS)[number];
export const isItemUnit = (unit: string): unit is ItemUnit =>
  (ITEM_UNITS as readonly string[]).includes(unit);

/** GST slabs an item may carry, in basis points (as the toolkit's lines). */
export const GST_SLABS_BPS = [0, 500, 1200, 1800, 2800] as const;
/** Works contract services (construction), the SAC when an item names none. */
export const WORKS_SAC = '9954';
export const SAC = /^\d{4,8}$/;

export const MAX_ITEMS = 300;
export const MAX_MEASUREMENT_PHOTOS = 10;
export const MAX_RETENTION_BPS = 1000;
export const MAX_RATE_PAISE = 10_000_000_000n;
/** The largest quantity a measurement or item carries: 9,999,999.999. */
export const MAX_QTY_MILLI = 9_999_999_999n;
/** The largest schedule (₹10,000 crore with GST): every bill's money stays far inside `bigint`. */
export const MAX_SCHEDULE_PAISE = 1_000_000_000_000_000n;

/** A decimal quantity as written: up to 7 whole digits and 3 places, never a float. */
export const QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;
const MILLI = 1000n;

/** `"12.5"` → 12500n thousandths (R2). */
export function toMilli(quantity: string): bigint {
  if (!QUANTITY.test(quantity)) {
    throw new AppError('QUANTITY_INVALID', 422, 'A quantity has up to three decimal places.');
  }
  const [whole = '0', fraction = ''] = quantity.split('.');
  return BigInt(whole) * MILLI + BigInt(fraction.padEnd(3, '0'));
}

/** 12500n → `"12.5"`; a negative quantity (a correction) keeps its sign. */
export function fromMilli(milli: bigint): string {
  const negative = milli < 0n;
  const abs = negative ? -milli : milli;
  const whole = (abs / MILLI).toString();
  const fraction = (abs % MILLI).toString().padStart(3, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** Half-up division of a non-negative or negative numerator (away from zero at .5). */
function divHalfUp(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n ? -1n : 1n;
  const abs = numerator < 0n ? -numerator : numerator;
  return (sign * (abs * 2n + denominator)) / (denominator * 2n);
}

/** `amount × bps / 10000`, half-up (away from zero), as Pricing's percentages. */
export const pctOf = (amount: bigint, bps: number | bigint): bigint =>
  divHalfUp(amount * BigInt(bps), 10_000n);

/**
 * R2: a measurement's quantity in thousandths: `nos × L × B × D` over the factors given (each in
 * thousandths), rounded half-up once; with no dimension, the count entered.
 */
export function measuredMilli(input: {
  nos?: bigint | null | undefined;
  length?: bigint | null | undefined;
  breadth?: bigint | null | undefined;
  depth?: bigint | null | undefined;
}): bigint {
  const factors = [input.nos, input.length, input.breadth, input.depth].filter(
    (f): f is bigint => f !== null && f !== undefined,
  );
  if (factors.length === 0) throw measurementInvalid('Enter a count or the dimensions.');
  if (factors.some((f) => f <= 0n)) throw measurementInvalid('Each dimension is above zero.');
  const product = factors.reduce((p, f) => p * f, 1n);
  const quantity = divHalfUp(product, MILLI ** BigInt(factors.length - 1));
  if (quantity > MAX_QTY_MILLI) throw measurementInvalid('That quantity is too large.');
  return quantity;
}

const measurementInvalid = (message: string) => new AppError('MEASUREMENT_INVALID', 422, message);

/** `rate × quantity`, half-up to the paisa, signed (the toolkit's and Pricing's `lineAmount`). */
export const lineAmountPaise = (ratePaise: bigint, qtyMilli: bigint): bigint =>
  divHalfUp(ratePaise * qtyMilli, MILLI);

/** An item as billing sees it: its contract quantity includes accepted variations (R5). */
export interface BillItem {
  id: string;
  ratePaise: bigint;
  gstRateBps: number;
  contractQtyMilli: bigint;
}

/** Each item's quantities: approved to date (with corrections), billed before, and excess. */
export interface ItemPosition {
  itemId: string;
  contractQtyMilli: bigint;
  /** Σ approved measurements and corrections. */
  approvedQtyMilli: bigint;
  /** Σ submitted, not yet decided: shown, never billed. */
  pendingQtyMilli: bigint;
  /** What approved bills paid for: the last approved bill's cumulative. */
  billedQtyMilli: bigint;
  /** R5: approved quantity beyond the contract quantity. */
  excessQtyMilli: bigint;
}

export function itemPosition(
  item: Pick<BillItem, 'id' | 'contractQtyMilli'>,
  measurements: readonly { itemId: string; status: MeasurementStatus; quantityMilli: bigint }[],
  billedQtyMilli: bigint,
): ItemPosition {
  let approved = 0n;
  let pending = 0n;
  for (const m of measurements) {
    if (m.itemId !== item.id) continue;
    if (m.status === 'approved') approved += m.quantityMilli;
    else if (m.status === 'submitted') pending += m.quantityMilli;
  }
  const excess = approved - item.contractQtyMilli;
  return {
    itemId: item.id,
    contractQtyMilli: item.contractQtyMilli,
    approvedQtyMilli: approved,
    pendingQtyMilli: pending,
    billedQtyMilli: billedQtyMilli,
    excessQtyMilli: excess > 0n ? excess : 0n,
  };
}

/** R4, R5: what may be billed of an item to date. */
export const billableCumulative = (
  p: Pick<ItemPosition, 'approvedQtyMilli' | 'contractQtyMilli'>,
) =>
  p.approvedQtyMilli < p.contractQtyMilli
    ? p.approvedQtyMilli < 0n
      ? 0n
      : p.approvedQtyMilli
    : p.contractQtyMilli;

export interface BillTerms {
  retentionBps: number;
  advanceRecoveryBps: number;
  cessBps: number;
  escrow: boolean;
  /** R8: what of the advance was paid out (released, or recorded as received). */
  advancePaidPaise: bigint;
  /** What earlier approved bills recovered. */
  advanceRecoveredPaise: bigint;
  /** The most TDS a bill may record, in bps of its gross (`tds_max_bps`). */
  tdsMaxBps: number;
}

export interface BillLine {
  itemId: string;
  cumulativeQtyMilli: bigint;
  previousQtyMilli: bigint;
  thisQtyMilli: bigint;
  ratePaise: bigint;
  amountPaise: bigint;
  gstPaise: bigint;
}

export interface BillMoney {
  grossPaise: bigint;
  gstPaise: bigint;
  retentionPaise: bigint;
  advanceRecoveryPaise: bigint;
  tdsPaise: bigint;
  cessPaise: bigint;
  netPaise: bigint;
}

export interface PreparedBill extends BillMoney {
  lines: BillLine[];
  final: boolean;
}

const billProblem = (code: string, message: string) => new AppError(code, 409, message);

/**
 * §4.4: bill N from each item's position. Lines for every item with anything to date; this bill's
 * quantity is the billable cumulative less what was billed (negative only after a correction, R4).
 */
export function prepareBill(
  items: readonly BillItem[],
  positions: ReadonlyMap<string, ItemPosition>,
  terms: BillTerms,
  options: { final: boolean; tdsPaise: bigint },
): PreparedBill {
  const lines: BillLine[] = [];
  for (const item of items) {
    const p = positions.get(item.id);
    if (!p) continue;
    const cumulative = billableCumulative(p);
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
  const grossPaise = lines.reduce((s, l) => s + l.amountPaise, 0n);
  if (grossPaise <= 0n) {
    throw billProblem('BILL_EMPTY', 'Nothing new is measured and approved to bill.');
  }
  const gstPaise = lines.reduce((s, l) => s + l.gstPaise, 0n);
  // Corrections at a higher GST slab than the new work take back more GST than the bill charges:
  // that is a credit note's job, not a bill's (R6: every part of a bill is zero or more).
  if (gstPaise < 0n) {
    throw billProblem(
      'BILL_NEEDS_CREDIT_NOTE',
      'This bill takes back more GST than it charges; add work or issue a credit note.',
    );
  }
  const money = billMoney(grossPaise, gstPaise, terms, options);
  return { lines, final: options.final, ...money };
}

/** R6–R8 and §4.5: a bill's deductions and its net from its gross and GST. */
export function billMoney(
  grossPaise: bigint,
  gstPaise: bigint,
  terms: BillTerms,
  options: { final: boolean; tdsPaise: bigint },
): BillMoney {
  const tdsPaise = options.tdsPaise;
  if (tdsPaise < 0n) throw new AppError('TDS_INVALID', 422, 'TDS is zero or more.');
  if (terms.escrow && tdsPaise > 0n) {
    throw new AppError(
      'TDS_UNDER_ESCROW',
      422,
      'With escrow the platform withholds tax at release; the bill records none.',
    );
  }
  if (tdsPaise > (grossPaise * BigInt(terms.tdsMaxBps)) / 10_000n) {
    throw new AppError('TDS_INVALID', 422, 'That is more TDS than a works contract deducts.');
  }
  const retentionPaise = pctOf(grossPaise, terms.retentionBps);
  const cessPaise = terms.escrow ? 0n : pctOf(grossPaise, terms.cessBps);
  const room = grossPaise - retentionPaise - cessPaise - tdsPaise;
  if (room < 0n) throw billProblem('BILL_EMPTY', 'The deductions are more than the bill.');
  const left = terms.advancePaidPaise - terms.advanceRecoveredPaise;
  const outstanding = left > 0n ? left : 0n;
  const wanted = options.final
    ? outstanding
    : min(outstanding, pctOf(grossPaise, terms.advanceRecoveryBps));
  const advanceRecoveryPaise = min(wanted, room);
  if (options.final && advanceRecoveryPaise < outstanding) {
    throw billProblem(
      'ADVANCE_NOT_RECOVERED',
      'The final bill is too small to recover the rest of the advance.',
    );
  }
  const netPaise =
    grossPaise + gstPaise - retentionPaise - advanceRecoveryPaise - tdsPaise - cessPaise;
  return {
    grossPaise,
    gstPaise,
    retentionPaise,
    advanceRecoveryPaise,
    tdsPaise,
    cessPaise,
    netPaise,
  };
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** R6: the parts add up and none is negative; the database checks the same. */
export function reconciles(b: BillMoney): boolean {
  const parts = [b.retentionPaise, b.advanceRecoveryPaise, b.tdsPaise, b.cessPaise, b.gstPaise];
  return (
    parts.every((p) => p >= 0n) &&
    b.grossPaise > 0n &&
    b.grossPaise - b.retentionPaise - b.advanceRecoveryPaise - b.tdsPaise - b.cessPaise >= 0n &&
    b.netPaise ===
      b.grossPaise +
        b.gstPaise -
        b.retentionPaise -
        b.advanceRecoveryPaise -
        b.tdsPaise -
        b.cessPaise
  );
}

/** R10: the milestone an approved bill becomes with escrow (none when nothing is payable). */
export function billMilestoneMoney(
  b: BillMoney,
): { amountPaise: bigint; gstPaise: bigint; taxablePaise: bigint } | null {
  if (b.netPaise <= 0n) return null;
  return { amountPaise: b.netPaise, gstPaise: b.gstPaise, taxablePaise: b.netPaise - b.gstPaise };
}

/** §4.1: the schedule's value with GST (the advance's bound is a share of it). */
export function scheduleValue(
  items: readonly Pick<BillItem, 'ratePaise' | 'gstRateBps' | 'contractQtyMilli'>[],
): bigint {
  return items.reduce((sum, item) => {
    const amount = lineAmountPaise(item.ratePaise, item.contractQtyMilli);
    return sum + amount + pctOf(amount, item.gstRateBps);
  }, 0n);
}

/**
 * R3: a correction's quantity is signed and never takes the measurement it corrects (with its
 * earlier approved or pending corrections) below zero.
 */
export function correctionProblem(
  corrected: { quantityMilli: bigint; status: MeasurementStatus; kind: MeasurementKind },
  earlierCorrections: readonly { quantityMilli: bigint; status: MeasurementStatus }[],
  quantityMilli: bigint,
): string | null {
  if (corrected.kind !== 'measure' || corrected.status !== 'approved') {
    return 'Only an approved measurement is corrected.';
  }
  if (quantityMilli === 0n) return 'A correction changes the quantity.';
  const standing = earlierCorrections
    .filter((c) => c.status === 'approved' || c.status === 'submitted')
    .reduce((s, c) => s + c.quantityMilli, corrected.quantityMilli);
  if (standing + quantityMilli < 0n) return 'A correction cannot take the measurement below zero.';
  return null;
}

/** §4.6: what is still due of a kind of payment without escrow. */
export function paymentRoom(due: bigint, received: bigint): bigint {
  const left = due - received;
  return left > 0n ? left : 0n;
}

/** Each GST slab and SAC check of an item as written (§4.1). */
export function itemProblem(item: {
  description: string;
  unit: string;
  quantity: string;
  ratePaise: bigint;
  gstRateBps: number;
  sacCode: string;
}): string | null {
  if (item.description.trim().length === 0) return 'Each item has a description.';
  if (!isItemUnit(item.unit)) return `${item.unit} is not a unit.`;
  if (!QUANTITY.test(item.quantity) || toMilli(item.quantity) <= 0n) {
    return 'Each item has a contract quantity above zero.';
  }
  if (item.ratePaise < 0n || item.ratePaise > MAX_RATE_PAISE) return 'A rate is zero or more.';
  if (!(GST_SLABS_BPS as readonly number[]).includes(item.gstRateBps)) return 'Choose a GST slab.';
  if (!SAC.test(item.sacCode)) return 'A SAC is 4 to 8 digits.';
  return null;
}
