// Goods receiving's rules (docs/design/goods-receiving.md; plan TD-10), pure: a seller order
// dispatched in parts, the buyer's measured receipt of each part by line (counted, accepted,
// damaged, rejected, held, short), weighbridge tickets and other measurements checked without
// guessing a conversion, quantities held for inspection and decided, what each order line has
// received and still has open, and whether a business's sample/specification approval allows a
// line to go out.
import { AppError } from '@platform/kernel';
import type { OrderLine, PriceUnit } from './rules';

const refused = (code: string, message: string, status = 422) =>
  new AppError(code, status, message);

// ---------------------------------------------------------------------------------------------
// Dispatch in parts (R1, R2)

/** A part of an order that left the seller (`shipment`), or what the seller will not send (`closure`). */
export const DISPATCH_KINDS = ['shipment', 'closure'] as const;
export type DispatchKind = (typeof DISPATCH_KINDS)[number];

/** The database's bounds. */
export const BATCH_MAX = 60;
export const TEXT_MAX = 500;
export const PARTS_CEILING = 100;

export interface PartLine {
  lineNo: number;
  /** In the line's selling unit. */
  quantity: number;
  /** The batch, lot or shade the seller says it sent; null when it does not say. */
  batch?: string | null | undefined;
}

export interface DispatchedPart {
  kind: DispatchKind;
  lines: readonly PartLine[];
}

type QuantityLine = Pick<OrderLine, 'lineNo' | 'quantity'>;

/** Each order line's quantity not yet sent nor closed. */
export function remainingToDispatch(
  lines: readonly QuantityLine[],
  parts: readonly DispatchedPart[],
): Map<number, number> {
  const left = new Map(lines.map((l) => [l.lineNo, l.quantity]));
  for (const part of parts) {
    for (const l of part.lines) left.set(l.lineNo, (left.get(l.lineNo) ?? 0) - l.quantity);
  }
  return left;
}

/** Trimmed, upper-cased, or null: batches and tickets compare without case or spaces. */
export const normalisedRef = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim().replace(/\s+/g, ' ').toUpperCase();
  return trimmed ? trimmed : null;
};

/**
 * R1: a part's lines as they may be kept: each line of the order once, a whole positive quantity
 * no more than is left of it. 422 `PART_INVALID` says which line is wrong.
 */
export function partLinesOf(
  lines: readonly QuantityLine[],
  parts: readonly DispatchedPart[],
  requested: readonly PartLine[],
): PartLine[] {
  if (requested.length === 0) throw refused('PART_INVALID', 'Name at least one line and quantity.');
  const left = remainingToDispatch(lines, parts);
  const seen = new Set<number>();
  const out: PartLine[] = [];
  for (const r of requested) {
    if (seen.has(r.lineNo)) throw refused('PART_INVALID', `Line ${r.lineNo} is named twice.`);
    seen.add(r.lineNo);
    const remaining = left.get(r.lineNo);
    if (remaining === undefined)
      throw refused('PART_INVALID', `The order has no line ${r.lineNo}.`);
    if (!Number.isInteger(r.quantity) || r.quantity < 1) {
      throw refused('PART_INVALID', `Line ${r.lineNo}: give a whole quantity of at least 1.`);
    }
    if (r.quantity > remaining) {
      throw refused(
        'PART_INVALID',
        `Line ${r.lineNo}: only ${remaining} ${remaining === 1 ? 'is' : 'are'} left to send.`,
      );
    }
    const batch = normalisedRef(r.batch);
    if (batch && batch.length > BATCH_MAX) {
      throw refused(
        'PART_INVALID',
        `Line ${r.lineNo}: a batch is at most ${BATCH_MAX} characters.`,
      );
    }
    out.push({ lineNo: r.lineNo, quantity: r.quantity, batch });
  }
  return out.sort((a, b) => a.lineNo - b.lineNo);
}

/** What is left to send, as a closure's lines: none when everything was sent. */
export function closureLines(
  lines: readonly QuantityLine[],
  parts: readonly DispatchedPart[],
): PartLine[] {
  return [...remainingToDispatch(lines, parts)]
    .filter(([, quantity]) => quantity > 0)
    .map(([lineNo, quantity]) => ({ lineNo, quantity, batch: null }))
    .sort((a, b) => a.lineNo - b.lineNo);
}

/** Whether every unit of the order was sent or closed. */
export const allAccountedFor = (
  lines: readonly QuantityLine[],
  parts: readonly DispatchedPart[],
): boolean => [...remainingToDispatch(lines, parts).values()].every((q) => q <= 0);

/**
 * A part's value (with GST and levies), each line's share of its total by quantity, rounded
 * down: the e-way bill threshold is compared with it (R2).
 */
export function partValuePaise(
  lines: readonly Pick<OrderLine, 'lineNo' | 'quantity' | 'totalPaise'>[],
  part: readonly PartLine[],
): bigint {
  let sum = 0n;
  for (const p of part) {
    const line = lines.find((l) => l.lineNo === p.lineNo);
    if (!line) continue;
    sum += (BigInt(line.totalPaise) * BigInt(p.quantity)) / BigInt(line.quantity);
  }
  return sum;
}

// ---------------------------------------------------------------------------------------------
// Measurement (R6)

/** How a category's goods are received (a setting per category): counted, or measured. */
export const RECEIVING_PROFILES = ['count', 'length', 'weight', 'volume'] as const;
export type ReceivingProfile = (typeof RECEIVING_PROFILES)[number];

export const MEASURE_METHODS = ['count', 'weighbridge', 'scale', 'tape', 'volume'] as const;
export type MeasureMethod = (typeof MEASURE_METHODS)[number];
export const MEASURE_UNITS = ['pcs', 'kg', 't', 'm', 'm3', 'l', 'cft'] as const;
export type MeasureUnit = (typeof MEASURE_UNITS)[number];

/** The methods each profile accepts. */
export const PROFILE_METHODS: Record<ReceivingProfile, readonly MeasureMethod[]> = {
  count: ['count'],
  weight: ['weighbridge', 'scale'],
  length: ['tape'],
  volume: ['volume'],
};
const PROFILE_UNITS: Record<ReceivingProfile, readonly MeasureUnit[]> = {
  count: ['pcs'],
  weight: ['kg', 't'],
  length: ['m'],
  volume: ['m3', 'l', 'cft'],
};

/** A decimal with at most three places, as kept: `"1234.5"`. */
export const DECIMAL = /^\d{1,9}(\.\d{1,3})?$/;
/** A decimal in thousandths. */
export const milli = (value: string): bigint => {
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole!) * 1000n + BigInt(frac.padEnd(3, '0'));
};

export interface Measurement {
  method: MeasureMethod;
  unit: MeasureUnit;
  /** A weighing's gross and tare; both or neither. */
  gross?: string | null | undefined;
  tare?: string | null | undefined;
  /** What was measured: the net weight, the length, the volume or the count. */
  net: string;
  /** A weighbridge's ticket: its number, when it was weighed and where (required for one). */
  ticketRef?: string | null | undefined;
  ticketAt?: string | null | undefined;
  source?: string | null | undefined;
  /** The basis agreed with the supplier, e.g. "theoretical weight" or "loose, brass"; words only. */
  basis?: string | null | undefined;
  /** Steel and the like: the grade, the bar's diameter and length as specified. */
  grade?: string | null | undefined;
  diameterMm?: number | null | undefined;
  lengthM?: string | null | undefined;
}

/**
 * R6: a measurement as it may be kept, or 422 saying what is wrong: `MEASURE_REQUIRED` when the
 * profile measures and none was given, `MEASURE_METHOD` for a method or unit the profile does not
 * use, `MEASURE_ARITHMETIC` when net is not gross less tare (or the figures cannot be),
 * `TICKET_REQUIRED` for a weighbridge without its ticket's number and time, `TICKET_INVALID` for
 * a ticket weighed after it was recorded or before the goods left.
 */
export function measurementOf(
  input: Measurement | null | undefined,
  profile: ReceivingProfile,
  window: { notBefore: Date | null; notAfter: Date },
): Measurement | null {
  if (!input) {
    if (profile === 'count') return null;
    throw refused(
      'MEASURE_REQUIRED',
      `These goods are received by ${profile}: give the measurement.`,
    );
  }
  if (
    !PROFILE_METHODS[profile].includes(input.method) ||
    !PROFILE_UNITS[profile].includes(input.unit)
  ) {
    throw refused(
      'MEASURE_METHOD',
      `These goods are received by ${profile}: measure with ${PROFILE_METHODS[profile].join(' or ')} in ${PROFILE_UNITS[profile].join(' or ')}.`,
    );
  }
  const decimals = [input.net, input.gross, input.tare].filter((v) => v != null) as string[];
  if (decimals.some((v) => !DECIMAL.test(v))) {
    throw refused(
      'MEASURE_ARITHMETIC',
      'Give each figure as a number with at most three decimals.',
    );
  }
  const hasGross = input.gross != null;
  if (hasGross !== (input.tare != null)) {
    throw refused('MEASURE_ARITHMETIC', 'Give the gross and the tare weight together.');
  }
  if (input.method === 'weighbridge' && !hasGross) {
    throw refused('MEASURE_ARITHMETIC', 'A weighbridge ticket has a gross and a tare weight.');
  }
  if (hasGross) {
    const gross = milli(input.gross!);
    const tare = milli(input.tare!);
    if (tare >= gross || gross - tare !== milli(input.net)) {
      throw refused(
        'MEASURE_ARITHMETIC',
        'The net weight must be the gross less the tare, and the gross more than the tare.',
      );
    }
  }
  if (milli(input.net) <= 0n)
    throw refused('MEASURE_ARITHMETIC', 'The measurement must be above 0.');
  const ticketRef = normalisedRef(input.ticketRef);
  let ticketAt: string | null = null;
  if (input.method === 'weighbridge') {
    if (!ticketRef || !input.ticketAt) {
      throw refused(
        'TICKET_REQUIRED',
        'Give the weighbridge ticket’s number and when it was weighed.',
      );
    }
    const at = new Date(input.ticketAt);
    if (
      Number.isNaN(at.getTime()) ||
      at > window.notAfter ||
      (window.notBefore !== null && at < window.notBefore)
    ) {
      throw refused(
        'TICKET_INVALID',
        'The ticket must be weighed after the goods left and before it was recorded.',
      );
    }
    ticketAt = at.toISOString();
  }
  if (ticketRef && ticketRef.length > BATCH_MAX) {
    throw refused('TICKET_INVALID', `A ticket number is at most ${BATCH_MAX} characters.`);
  }
  const words = (v: string | null | undefined) => {
    const t = v?.trim();
    if (t && t.length > BATCH_MAX) {
      throw refused('MEASURE_INVALID', `Each word field is at most ${BATCH_MAX} characters.`);
    }
    return t ? t : null;
  };
  if (input.lengthM != null && !DECIMAL.test(input.lengthM)) {
    throw refused('MEASURE_INVALID', 'Give the length as a number with at most three decimals.');
  }
  if (
    input.diameterMm != null &&
    (!Number.isInteger(input.diameterMm) || input.diameterMm < 1 || input.diameterMm > 1000)
  ) {
    throw refused('MEASURE_INVALID', 'Give the diameter in whole millimetres.');
  }
  return {
    method: input.method,
    unit: input.unit,
    gross: input.gross ?? null,
    tare: input.tare ?? null,
    net: input.net,
    ticketRef,
    ticketAt,
    source: words(input.source),
    basis: words(input.basis),
    grade: words(input.grade),
    diameterMm: input.diameterMm ?? null,
    lengthM: input.lengthM ?? null,
  };
}

/** Selling units counted in pieces. */
const COUNTED_UNITS: readonly PriceUnit[] = ['NOS', 'PCS', 'BOX', 'BAG', 'ROL', 'SET'];

/**
 * R6: the measurement in the line's selling unit, in thousandths, when the two are the same
 * kind of quantity (kilograms and tonnes for `KGS`, metres for `MTR`, litres and cubic metres
 * for `LTR`, a count for counted units); null otherwise: no density, weight-per-length or
 * weight-to-volume factor is ever guessed.
 */
export function measuredInSellingUnit(m: Measurement, unit: PriceUnit): bigint | null {
  const net = milli(m.net);
  if (unit === 'KGS') return m.unit === 'kg' ? net : m.unit === 't' ? net * 1000n : null;
  if (unit === 'MTR') return m.unit === 'm' ? net : null;
  if (unit === 'LTR') return m.unit === 'l' ? net : m.unit === 'm3' ? net * 1000n : null;
  if (COUNTED_UNITS.includes(unit)) return m.unit === 'pcs' ? net : null;
  return null;
}

// ---------------------------------------------------------------------------------------------
// A receipt (R3 to R5)

export interface Certificate {
  issuer: string;
  reference: string;
}

/** What the receiver says of one line of what arrived. */
export interface ReceiptLineInput {
  lineNo: number;
  /** How many arrived, in the selling unit. */
  counted: number;
  accepted: number;
  damaged: number;
  rejected: number;
  /** Kept aside for inspection: neither accepted nor rejected yet (R7). */
  held: number;
  batch?: string | null | undefined;
  shade?: string | null | undefined;
  calibre?: string | null | undefined;
  certificate?: Certificate | null | undefined;
  measurement?: Measurement | null | undefined;
}

/** A receipt's line as kept: what was sent with it, and short and excess worked out. */
export interface ReceiptLine {
  lineNo: number;
  shipped: number;
  counted: number;
  accepted: number;
  damaged: number;
  rejected: number;
  held: number;
  short: number;
  excess: number;
  batch: string | null;
  shade: string | null;
  calibre: string | null;
  /** As the receiver typed it: never verified by being uploaded or typed (R7). */
  certificate: Certificate | null;
  measurement: Measurement | null;
}

/** What validating a receipt needs to know of each line beyond the input. */
export interface ReceiptContext {
  lines: readonly Pick<OrderLine, 'lineNo' | 'quantity' | 'unit' | 'categoryId'>[];
  /** What this part (or the whole order) sent, by line. */
  shipped: ReadonlyMap<number, number>;
  profileOf: (categoryId: string) => ReceivingProfile;
  /** The tolerance on a measured quantity, in basis points of what was sent. */
  toleranceBpsOf: (categoryId: string) => number;
  /** Accepted already on the line by other receipts (and their inspections). */
  acceptedElsewhere: (lineNo: number) => number;
  /** Decided already from what this receipt's earlier versions held. */
  decidedFromHeld: (lineNo: number) => number;
  /** A line whose goods differ from the business's approved specification (R9). */
  specMismatch: (line: ReceiptLineInput) => boolean;
  /** When the goods left (a ticket weighed before it is refused), and now. */
  window: { notBefore: Date | null; notAfter: Date };
}

const whole = (n: number) => Number.isInteger(n) && n >= 0 && n <= 10_000_000;

/**
 * R3 to R6, R9: a receipt's lines as they may be kept. Every line the part sent is stated once;
 * accepted, damaged, rejected and held add up to what was counted; the line never accepts more
 * than it ordered; a measured line counts no more than was measured (within the tolerance); a
 * line whose goods differ from the approved specification accepts nothing of them. 422
 * `RECEIPT_INVALID`, `MEASURE_SHORT`, `OVER_ORDERED`, `SPEC_MISMATCH`, `HELD_DECIDED` or a
 * measurement's own code.
 */
export function receiptLinesOf(
  input: readonly ReceiptLineInput[],
  ctx: ReceiptContext,
): ReceiptLine[] {
  const seen = new Set<number>();
  const out: ReceiptLine[] = [];
  for (const r of input) {
    if (seen.has(r.lineNo)) throw refused('RECEIPT_INVALID', `Line ${r.lineNo} is stated twice.`);
    seen.add(r.lineNo);
    const shipped = ctx.shipped.get(r.lineNo);
    const line = ctx.lines.find((l) => l.lineNo === r.lineNo);
    if (shipped === undefined || !line) {
      throw refused('RECEIPT_INVALID', `Line ${r.lineNo} was not sent with this delivery.`);
    }
    const parts = [r.counted, r.accepted, r.damaged, r.rejected, r.held];
    if (!parts.every(whole)) {
      throw refused('RECEIPT_INVALID', `Line ${r.lineNo}: give whole quantities of 0 or more.`);
    }
    if (r.accepted + r.damaged + r.rejected + r.held !== r.counted) {
      throw refused(
        'RECEIPT_INVALID',
        `Line ${r.lineNo}: accepted, damaged, rejected and held must add up to what was counted.`,
      );
    }
    const measurement = measurementOf(r.measurement, ctx.profileOf(line.categoryId), ctx.window);
    if (measurement) {
      const measured = measuredInSellingUnit(measurement, line.unit);
      if (measured !== null) {
        const tolerance =
          (BigInt(shipped) * 1000n * BigInt(ctx.toleranceBpsOf(line.categoryId))) / 10_000n;
        if (BigInt(r.counted) * 1000n > measured + tolerance) {
          throw refused(
            'MEASURE_SHORT',
            `Line ${r.lineNo}: more was counted than was measured; record the difference as short.`,
          );
        }
      }
    }
    if (r.accepted > 0 && ctx.specMismatch(r)) {
      throw refused(
        'SPEC_MISMATCH',
        `Line ${r.lineNo}: these goods differ from the approved specification; hold or reject them.`,
      );
    }
    if (ctx.acceptedElsewhere(r.lineNo) + r.accepted > line.quantity) {
      throw refused('OVER_ORDERED', `Line ${r.lineNo}: more would be accepted than was ordered.`);
    }
    if (r.held < ctx.decidedFromHeld(r.lineNo)) {
      throw refused(
        'HELD_DECIDED',
        `Line ${r.lineNo}: ${ctx.decidedFromHeld(r.lineNo)} of the held goods were decided already.`,
      );
    }
    const text = (v: string | null | undefined) => {
      const t = normalisedRef(v);
      if (t && t.length > BATCH_MAX) {
        throw refused('RECEIPT_INVALID', `Line ${r.lineNo}: at most ${BATCH_MAX} characters.`);
      }
      return t;
    };
    const certificate = r.certificate
      ? { issuer: r.certificate.issuer.trim(), reference: r.certificate.reference.trim() }
      : null;
    if (
      certificate &&
      (!certificate.issuer ||
        !certificate.reference ||
        certificate.issuer.length > BATCH_MAX ||
        certificate.reference.length > BATCH_MAX)
    ) {
      throw refused(
        'RECEIPT_INVALID',
        `Line ${r.lineNo}: a certificate has its issuer and number.`,
      );
    }
    out.push({
      lineNo: r.lineNo,
      shipped,
      counted: r.counted,
      accepted: r.accepted,
      damaged: r.damaged,
      rejected: r.rejected,
      held: r.held,
      short: Math.max(0, shipped - r.counted),
      excess: Math.max(0, r.counted - shipped),
      batch: text(r.batch),
      shade: text(r.shade),
      calibre: text(r.calibre),
      certificate,
      measurement,
    });
  }
  const missing = [...ctx.shipped.keys()].filter((lineNo) => !seen.has(lineNo));
  if (missing.length > 0) {
    throw refused(
      'RECEIPT_INVALID',
      `State every line of the delivery: line ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing (0 when none arrived).`,
    );
  }
  return out.sort((a, b) => a.lineNo - b.lineNo);
}

/** Whether a receipt's lines leave anything the supplier must make good (R5). */
export const shortfallOf = (lines: readonly ReceiptLine[]) =>
  lines.reduce((sum, l) => sum + l.short + l.damaged + l.rejected, 0);
export const heldOf = (lines: readonly ReceiptLine[]) => lines.reduce((sum, l) => sum + l.held, 0);

// ---------------------------------------------------------------------------------------------
// Inspection (R7)

export const INSPECTION_DECISIONS = ['accept', 'reject'] as const;
export type InspectionDecision = (typeof INSPECTION_DECISIONS)[number];

export interface Inspection {
  lineNo: number;
  decision: InspectionDecision;
  quantity: number;
}

/** What each line still holds: the current version's held less every decision on the receipt. */
export function heldRemaining(
  lines: readonly Pick<ReceiptLine, 'lineNo' | 'held'>[],
  decisions: readonly Inspection[],
): Map<number, number> {
  const left = new Map(lines.map((l) => [l.lineNo, l.held]));
  for (const d of decisions) left.set(d.lineNo, (left.get(d.lineNo) ?? 0) - d.quantity);
  return left;
}

/** Decided so far on each line of a receipt. */
export function decidedByLine(decisions: readonly Inspection[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const d of decisions) out.set(d.lineNo, (out.get(d.lineNo) ?? 0) + d.quantity);
  return out;
}

// ---------------------------------------------------------------------------------------------
// What each order line received (R8): the read TD-14's budgets and TD-15's matching use

export interface LineReceived {
  lineNo: number;
  variantId: string;
  unit: PriceUnit;
  ordered: number;
  /** Sent in parts, or the whole order once it left in one. */
  dispatched: number;
  /** The seller said it will not send these. */
  notShipped: number;
  /** Counted at the site, by the current version of each receipt. */
  counted: number;
  /** Accepted at receipt, plus released from inspection. */
  accepted: number;
  damaged: number;
  /** Rejected at receipt, plus rejected at inspection. */
  rejected: number;
  /** Still held for inspection. */
  held: number;
  short: number;
  excess: number;
  /** Ordered, less not shipped, accepted and held: what the supplier has yet to make good. */
  open: number;
}

export interface ReceiptForTotals {
  lines: readonly ReceiptLine[];
  inspections: readonly Inspection[];
}

/** R8: per order line, every current receipt and inspection added up; nothing counted twice. */
export function lineTotals(
  lines: readonly Pick<OrderLine, 'lineNo' | 'variantId' | 'unit' | 'quantity'>[],
  parts: readonly DispatchedPart[],
  /** The order left whole, outside parts: everything counts as dispatched. */
  dispatchedWhole: boolean,
  receipts: readonly ReceiptForTotals[],
): LineReceived[] {
  return lines.map((line) => {
    const t: LineReceived = {
      lineNo: line.lineNo,
      variantId: line.variantId,
      unit: line.unit,
      ordered: line.quantity,
      dispatched: dispatchedWhole ? line.quantity : 0,
      notShipped: 0,
      counted: 0,
      accepted: 0,
      damaged: 0,
      rejected: 0,
      held: 0,
      short: 0,
      excess: 0,
      open: 0,
    };
    for (const part of parts) {
      for (const p of part.lines) {
        if (p.lineNo !== line.lineNo) continue;
        if (part.kind === 'shipment') t.dispatched += p.quantity;
        else t.notShipped += p.quantity;
      }
    }
    for (const receipt of receipts) {
      const r = receipt.lines.find((l) => l.lineNo === line.lineNo);
      if (!r) continue;
      const decided = receipt.inspections.filter((d) => d.lineNo === line.lineNo);
      const released = decided
        .filter((d) => d.decision === 'accept')
        .reduce((s, d) => s + d.quantity, 0);
      const refusedHere = decided
        .filter((d) => d.decision === 'reject')
        .reduce((s, d) => s + d.quantity, 0);
      t.counted += r.counted;
      t.accepted += r.accepted + released;
      t.damaged += r.damaged;
      t.rejected += r.rejected + refusedHere;
      t.held += r.held - released - refusedHere;
      t.short += r.short;
      t.excess += r.excess;
    }
    t.open = Math.max(0, t.ordered - t.notShipped - t.accepted - t.held);
    return t;
  });
}

// ---------------------------------------------------------------------------------------------
// Sample and specification approval (R9)

export const SPEC_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'revision_required',
  'withdrawn',
] as const;
export type SpecStatus = (typeof SPEC_STATUSES)[number];
export const SPEC_DECISIONS = ['approved', 'rejected', 'revision_required'] as const;
export type SpecDecision = (typeof SPEC_DECISIONS)[number];

export interface SpecApprovalFacts {
  id: string;
  variantId: string;
  /** The site it is for; null for every site of the business. */
  procurementContextId: string | null;
  boqImportId: string | null;
  boqRowNo: number | null;
  /** The batch, lot or shade approved; null approves the variant in any batch. */
  batch: string | null;
  status: SpecStatus;
  requestedAt: Date;
}

/** Where an order line stands against the business's approvals. */
export type SpecVerdict =
  | { state: 'none' }
  | { state: 'approved'; approvalId: string; batch: string | null }
  | { state: 'waiting'; approvalId: string; status: Exclude<SpecStatus, 'approved' | 'withdrawn'> }
  | { state: 'substituted'; approvalId: string };

/**
 * R9: an order line against the business's approvals for its site (or every site). The latest
 * request for the line's own variant decides; with none, a request for the line's BOQ row naming
 * another variant makes the line a substitute, unapproved when the policy says a substitution
 * voids the approval. No request at all: nothing was asked, nothing waits.
 */
export function specVerdict(
  line: Pick<OrderLine, 'variantId' | 'sources'>,
  approvals: readonly SpecApprovalFacts[],
  contextId: string | null,
  substitutionVoids: boolean,
): SpecVerdict {
  const live = approvals
    .filter((a) => a.status !== 'withdrawn')
    .filter((a) => a.procurementContextId === null || a.procurementContextId === contextId)
    .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
  const own = live.find((a) => a.variantId === line.variantId);
  if (own) {
    return own.status === 'approved'
      ? { state: 'approved', approvalId: own.id, batch: own.batch }
      : { state: 'waiting', approvalId: own.id, status: own.status as 'pending' };
  }
  const rows = new Set((line.sources ?? []).map((s) => `${s.boqId}#${s.rowNo}`));
  const forRow = live.find(
    (a) =>
      a.boqImportId !== null && a.boqRowNo !== null && rows.has(`${a.boqImportId}#${a.boqRowNo}`),
  );
  if (forRow && substitutionVoids) return { state: 'substituted', approvalId: forRow.id };
  return { state: 'none' };
}

/** Whether goods of `batch` may go out (or be accepted) under a verdict. */
export function specAllows(verdict: SpecVerdict, batch: string | null | undefined): boolean {
  if (verdict.state === 'none') return true;
  if (verdict.state !== 'approved') return false;
  return verdict.batch === null || verdict.batch === normalisedRef(batch);
}
