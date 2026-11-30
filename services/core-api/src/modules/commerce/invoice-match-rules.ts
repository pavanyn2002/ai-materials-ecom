// Invoice, purchase order and receipt matching's rules (docs/design/invoice-matching.md M2 to M5,
// M7, M8, M10 to M12; plan TD-15), pure: what was ordered, received and invoiced per purchase
// order line, each difference a finding of its own code with the figures and the tolerance it was
// measured against, which findings block, whether the supplier's payout is held or a refund is to
// be investigated, a finding's first sight carried from check to check, and overrides by the
// figures they were decided on. Nothing here reads or writes; every amount is whole paise.
import { createHash } from 'node:crypto';

/** M3: every check, each a finding of its own. */
export const FINDING_CODES = [
  'qty_over_ordered',
  'qty_over_received',
  'price',
  'tax',
  'freight',
  'duplicate_invoice',
  'issued_conflict',
  'receipt_missing',
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

/** M10: what blocks by default: everything but a receipt not yet recorded. */
export const DEFAULT_BLOCKING: readonly FindingCode[] = FINDING_CODES.filter(
  (c) => c !== 'receipt_missing',
);

export const MATCH_STATUSES = [
  'not_applicable',
  'awaiting_documents',
  'awaiting_receipt',
  'matched',
  'exceptions',
] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

/** M10: while the money is held, a blocking finding holds the payout; once paid, Ops investigate. */
export const REMEDIES = ['none', 'hold_payout', 'refund_investigation'] as const;
export type Remedy = (typeof REMEDIES)[number];

/** M11: who may override for a business. */
export const OVERRIDE_BY = ['ops', 'ops_or_buyer'] as const;
export type OverrideBy = (typeof OVERRIDE_BY)[number];
export const OVERRIDE_SIDES = ['ops', 'buyer'] as const;
export type OverrideSide = (typeof OVERRIDE_SIDES)[number];

/** M2: the platform's issued invoice and its credit notes, or the supplier's own documents. */
export const INVOICE_SETS = ['issued', 'supplier'] as const;
export type InvoiceSet = (typeof INVOICE_SETS)[number];

/** What a figure counts: units of a line, paise, or a GST rate in basis points. */
export const FIGURE_UNITS = ['units', 'paise', 'bps', 'text'] as const;
export type FigureUnit = (typeof FIGURE_UNITS)[number];

/** One purchase order line as the revision in force states it (P19: never amended). */
export interface OrderedLine {
  lineNo: number;
  quantity: number;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
}

/** One line's receipt leg (TD-10 §6, TD-11 R8). */
export interface ReceivedLine {
  lineNo: number;
  /** Accepted at receipt plus released by inspection. */
  accepted: number;
  /** Still held for inspection: not yet a difference (M5). */
  held: number;
  /** Taken back by refunded returns and the claim. */
  returned: number;
}

export interface DocumentLine {
  lineNo: number;
  quantity: number;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
}

/** An invoice or credit note of either set, as the match reads it. */
export interface MatchDocument {
  id: string;
  set: InvoiceSet;
  kind: 'invoice' | 'credit_note';
  number: string;
  lines: readonly DocumentLine[];
  /** Null: the document states no freight (M3: then it is not compared). */
  freightPaise: bigint | null;
  freightGstPaise: bigint | null;
}

export interface Tolerances {
  quantityBps: number;
  pricePaise: bigint;
  priceBps: number;
  taxPaise: bigint;
  freightPaise: bigint;
}

export interface MatchInput {
  ordered: readonly OrderedLine[];
  /** The order's freight and its GST, as the purchase order states them. */
  freight: { paise: bigint; gstPaise: bigint };
  received: readonly ReceivedLine[];
  /** Every part delivered (TD-10 R2), and when. */
  deliveredAt: Date | null;
  /** The business recorded at least one receipt of the order (M5). */
  receiptRecorded: boolean;
  issued: readonly MatchDocument[];
  /** The supplier's own confirmed invoices and credit notes (M6). */
  supplier: readonly MatchDocument[];
  /** The issued goods invoice's number, when the platform invoiced the order (M7). */
  issuedNumber: string | null;
  /** M8: the supplier's invoices whose number is on another of its orders, with those orders. */
  duplicates: ReadonlyMap<string, readonly string[]>;
  receiptWaitDays: number;
  tolerances: Tolerances;
  now: Date;
}

/** A difference as the check finds it (M3, M4). Figures are digits, as JSON keeps them. */
export interface Finding {
  /** Stable for the same subject: the code and what it is about. */
  key: string;
  code: FindingCode;
  set: InvoiceSet | null;
  lineNo: number | null;
  documentId: string | null;
  unit: FigureUnit;
  expected: string;
  actual: string;
  /** Actual less expected, for numbers; empty for text. */
  difference: string;
  tolerance: string;
  /** M8: the supplier's other orders bearing the number (Ops and the supplier only, I7). */
  otherOrderIds: string[];
}

/** A finding as kept on the match: when first seen, whether it blocks, its override (M11, M12). */
export interface StoredFinding extends Finding {
  fingerprint: string;
  firstSeen: string;
  blocks: boolean;
  overridden: { side: OverrideSide; by: string; at: string } | null;
}

export interface OverrideFact {
  findingKey: string;
  fingerprint: string;
  side: OverrideSide;
  decidedBy: string;
  decidedAt: Date;
}

const DAY_MS = 86_400_000;
const BPS = 10_000n;

/** A number key: letters and digits only, upper-cased (M6, M8). */
export const numberKeyOf = (number: string): string =>
  number.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** M8: the Indian financial year (April to March) of a date `YYYY-MM-DD`, as `2627`. */
export function financialYearOf(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Half up, as the order's own pricing rounds (paise never lost). */
export function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('division by a non-positive amount');
  const sign = numerator < 0n ? -1n : 1n;
  const n = numerator * sign;
  return sign * ((n * 2n + denominator) / (denominator * 2n));
}

const abs = (n: bigint) => (n < 0n ? -n : n);

/** M4: the units a quantity may differ by: a share of it, rounded down to whole units. */
export const quantityTolerance = (base: number, bps: number): number =>
  Math.max(0, Math.floor((Math.max(0, base) * bps) / 10_000));

/** M4: the paise a line's value may differ by: the larger of the floor and the share. */
export const priceTolerance = (
  expected: bigint,
  t: Pick<Tolerances, 'pricePaise' | 'priceBps'>,
) => {
  const share = (abs(expected) * BigInt(t.priceBps)) / BPS;
  return share > t.pricePaise ? share : t.pricePaise;
};

/** M2: a set's invoiced quantity per line: its invoices less its credit notes. */
export function netByLine(documents: readonly MatchDocument[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const d of documents) {
    const sign = d.kind === 'invoice' ? 1 : -1;
    for (const l of d.lines) out.set(l.lineNo, (out.get(l.lineNo) ?? 0) + sign * l.quantity);
  }
  return out;
}

/** M5: what each line counts as received: accepted and still held, less what came back. */
export function receivedByLine(lines: readonly ReceivedLine[]): Map<number, number> {
  return new Map(lines.map((l) => [l.lineNo, Math.max(0, l.accepted + l.held - l.returned)]));
}

/** M5: the receipt leg is compared once every part was delivered and something was received. */
export const receiptDue = (input: Pick<MatchInput, 'deliveredAt' | 'receiptRecorded'>) =>
  input.deliveredAt !== null && input.receiptRecorded;

function quantityFindings(input: MatchInput, set: InvoiceSet, docs: readonly MatchDocument[]) {
  const out: Finding[] = [];
  if (docs.length === 0) return out;
  const ordered = new Map(input.ordered.map((l) => [l.lineNo, l.quantity]));
  const received = receivedByLine(input.received);
  const due = receiptDue(input);
  const lineNos = [...netByLine(docs).entries()].sort(([a], [b]) => a - b);
  for (const [lineNo, billed] of lineNos) {
    const order = ordered.get(lineNo) ?? 0;
    const orderTol = quantityTolerance(order, input.tolerances.quantityBps);
    if (billed > order + orderTol) {
      out.push(units('qty_over_ordered', set, lineNo, order, billed, orderTol));
    }
    if (!due) continue;
    const got = received.get(lineNo) ?? 0;
    const gotTol = quantityTolerance(got, input.tolerances.quantityBps);
    if (billed > got + gotTol) {
      out.push(units('qty_over_received', set, lineNo, got, billed, gotTol));
    }
  }
  return out;
}

const units = (
  code: FindingCode,
  set: InvoiceSet,
  lineNo: number,
  expected: number,
  actual: number,
  tolerance: number,
): Finding => ({
  key: `${code}:${set}:${lineNo}`,
  code,
  set,
  lineNo,
  documentId: null,
  unit: 'units',
  expected: String(expected),
  actual: String(actual),
  difference: String(actual - expected),
  tolerance: String(tolerance),
  otherOrderIds: [],
});

/** M3: each invoice line's value and tax against the purchase order's rate (credit notes not). */
function lineFindings(input: MatchInput, doc: MatchDocument): Finding[] {
  if (doc.kind !== 'invoice') return [];
  const ordered = new Map(input.ordered.map((l) => [l.lineNo, l]));
  const out: Finding[] = [];
  for (const l of doc.lines) {
    const o = ordered.get(l.lineNo);
    // A line the order lacks is the quantity check's (`qty_over_ordered` against nothing).
    if (!o || o.quantity <= 0) continue;
    const base = {
      set: doc.set,
      lineNo: l.lineNo,
      documentId: doc.id,
      otherOrderIds: [],
    };
    const expected = divRound(o.taxablePaise * BigInt(l.quantity), BigInt(o.quantity));
    const tolerance = priceTolerance(expected, input.tolerances);
    if (abs(l.taxablePaise - expected) > tolerance) {
      out.push({
        ...base,
        key: `price:${doc.id}:${l.lineNo}`,
        code: 'price',
        unit: 'paise',
        expected: String(expected),
        actual: String(l.taxablePaise),
        difference: String(l.taxablePaise - expected),
        tolerance: String(tolerance),
      });
    }
    if (l.gstRateBps !== o.gstRateBps) {
      out.push({
        ...base,
        key: `tax:${doc.id}:${l.lineNo}`,
        code: 'tax',
        unit: 'bps',
        expected: String(o.gstRateBps),
        actual: String(l.gstRateBps),
        difference: String(l.gstRateBps - o.gstRateBps),
        tolerance: '0',
      });
      continue;
    }
    // The tax on the line's own value at the order's rate: a price difference is not a tax one.
    const tax = divRound(l.taxablePaise * BigInt(o.gstRateBps), BPS);
    if (abs(l.gstPaise - tax) > input.tolerances.taxPaise) {
      out.push({
        ...base,
        key: `tax:${doc.id}:${l.lineNo}`,
        code: 'tax',
        unit: 'paise',
        expected: String(tax),
        actual: String(l.gstPaise),
        difference: String(l.gstPaise - tax),
        tolerance: String(input.tolerances.taxPaise),
      });
    }
  }
  return out;
}

/** M3: the supplier's stated freight with its GST against the order's; only when stated. */
function freightFinding(input: MatchInput): Finding | null {
  const stated = input.supplier.filter((d) => d.freightPaise !== null);
  if (stated.length === 0) return null;
  let actual = 0n;
  for (const d of stated) {
    const sign = d.kind === 'invoice' ? 1n : -1n;
    actual += sign * ((d.freightPaise ?? 0n) + (d.freightGstPaise ?? 0n));
  }
  const expected = input.freight.paise + input.freight.gstPaise;
  if (abs(actual - expected) <= input.tolerances.freightPaise) return null;
  return {
    key: 'freight:supplier',
    code: 'freight',
    set: 'supplier',
    lineNo: null,
    documentId: null,
    unit: 'paise',
    expected: String(expected),
    actual: String(actual),
    difference: String(actual - expected),
    tolerance: String(input.tolerances.freightPaise),
    otherOrderIds: [],
  };
}

/**
 * M7: the supplier's invoices are the issued one (reconciled) or a second invoice (a conflict).
 * Only an invoice is either: a credit note, and a quotation (which bills nothing), is neither.
 */
export function reconciledWith(
  doc: { kind: MatchDocument['kind'] | 'quotation'; number: string },
  issuedNumber: string | null,
): 'reconciled' | 'conflict' | null {
  if (issuedNumber === null || doc.kind !== 'invoice') return null;
  return numberKeyOf(doc.number) === numberKeyOf(issuedNumber) ? 'reconciled' : 'conflict';
}

/** M2 to M8: every difference, in a fixed order; none counted twice. */
export function findingsOf(input: MatchInput): Finding[] {
  const out: Finding[] = [
    ...quantityFindings(input, 'issued', input.issued),
    ...quantityFindings(input, 'supplier', input.supplier),
    ...input.issued.flatMap((d) => lineFindings(input, d)),
    ...input.supplier.flatMap((d) => lineFindings(input, d)),
  ];
  const freight = freightFinding(input);
  if (freight) out.push(freight);
  for (const d of input.supplier) {
    if (d.kind !== 'invoice') continue;
    const others = input.duplicates.get(d.id);
    if (others && others.length > 0) {
      out.push({
        key: `duplicate_invoice:${d.id}`,
        code: 'duplicate_invoice',
        set: 'supplier',
        lineNo: null,
        documentId: d.id,
        unit: 'text',
        expected: '',
        actual: d.number,
        difference: '',
        tolerance: '',
        otherOrderIds: [...others].sort(),
      });
    }
    if (reconciledWith(d, input.issuedNumber) === 'conflict') {
      out.push({
        key: `issued_conflict:${d.id}`,
        code: 'issued_conflict',
        set: 'supplier',
        lineNo: null,
        documentId: d.id,
        unit: 'text',
        expected: input.issuedNumber!,
        actual: d.number,
        difference: '',
        tolerance: '',
        otherOrderIds: [],
      });
    }
  }
  const waited = input.deliveredAt
    ? input.now.getTime() - input.deliveredAt.getTime() >= input.receiptWaitDays * DAY_MS
    : false;
  if (input.deliveredAt && !input.receiptRecorded && waited) {
    out.push({
      key: 'receipt_missing',
      code: 'receipt_missing',
      set: null,
      lineNo: null,
      documentId: null,
      unit: 'text',
      expected: '',
      actual: input.deliveredAt.toISOString(),
      difference: '',
      tolerance: String(input.receiptWaitDays),
      otherOrderIds: [],
    });
  }
  return out;
}

/**
 * M11: what an override covers: the finding's figures, so a change needs a new decision. A digest,
 * so the other orders a duplicate names never reach a party through it (I7).
 */
export const fingerprintOf = (f: Finding): string =>
  createHash('sha256')
    .update(
      [f.code, f.unit, f.expected, f.actual, f.tolerance, f.otherOrderIds.join(',')].join('|'),
    )
    .digest('hex')
    .slice(0, 32);

/**
 * M12: findings with when each was first seen, carried from the previous check while the finding
 * (its key) stands; whether it blocks, and its override, as they stand now. Other figures are the
 * same trouble still standing, so its first sight is kept and a payout it holds stays held (I6):
 * were the grace to start again, a credit note for one unit would free the money for its length.
 * Only the new figures of a finding that was overridden are seen anew: the decision covered the
 * old ones (I5), and what replaces them may be on its way.
 */
export function carryForward(
  previous: readonly Pick<StoredFinding, 'key' | 'fingerprint' | 'firstSeen' | 'overridden'>[],
  found: readonly Finding[],
  now: Date,
  blocking: readonly FindingCode[],
  overrides: readonly OverrideFact[],
): StoredFinding[] {
  const before = new Map(previous.map((f) => [f.key, f]));
  return found.map((f) => {
    const fingerprint = fingerprintOf(f);
    const decided = overrides.find((o) => o.findingKey === f.key && o.fingerprint === fingerprint);
    const was = before.get(f.key);
    return {
      ...f,
      fingerprint,
      firstSeen:
        was !== undefined && (was.fingerprint === fingerprint || was.overridden === null)
          ? was.firstSeen
          : now.toISOString(),
      blocks: blocking.includes(f.code),
      overridden: decided
        ? { side: decided.side, by: decided.decidedBy, at: decided.decidedAt.toISOString() }
        : null,
    };
  });
}

/** M12: findings not overridden and seen for the grace: those that count. */
export const counted = (findings: readonly StoredFinding[], now: Date, graceMinutes: number) =>
  findings.filter(
    (f) =>
      f.overridden === null && Date.parse(f.firstSeen) <= now.getTime() - graceMinutes * 60_000,
  );

export interface Outcome {
  status: MatchStatus;
  holdsPayout: boolean;
  remedy: Remedy;
  /** Ops' exception is wanted: some finding counts (M12). */
  exception: boolean;
}

/** M10, M12: the match's state, whether it holds the payout, and the remedy. */
export function outcomeOf(input: {
  findings: readonly StoredFinding[];
  now: Date;
  graceMinutes: number;
  documents: number;
  receiptDue: boolean;
  /** The order's money was released to the supplier. */
  released: boolean;
  holdsPayout: boolean;
}): Outcome {
  const live = counted(input.findings, input.now, input.graceMinutes);
  const blocking = live.some((f) => f.blocks);
  const remedy: Remedy = !blocking
    ? 'none'
    : input.released
      ? 'refund_investigation'
      : input.holdsPayout
        ? 'hold_payout'
        : 'none';
  const open = input.findings.some((f) => f.overridden === null);
  const status: MatchStatus =
    input.documents === 0 && !open
      ? 'awaiting_documents'
      : open
        ? 'exceptions'
        : input.receiptDue
          ? 'matched'
          : 'awaiting_receipt';
  return { status, holdsPayout: remedy === 'hold_payout', remedy, exception: live.length > 0 };
}

/** The exception's note: the codes, never figures or anyone's words (M12). */
export const findingsNote = (findings: readonly StoredFinding[]): string => {
  const codes = [...new Set(findings.map((f) => f.code))];
  return `Invoice matching: ${codes.join(', ')}.`.slice(0, 500);
};

/**
 * When the exception's trouble began: the newest first sight among the findings that count, or
 * now. The newest, so that a finding that came after Ops closed the exception by hand (over a
 * finding that does not block) opens it again: an exception recurs only for trouble newer than its
 * last close (supplier-fulfilment.md F7).
 */
export const latestSeenOf = (findings: readonly StoredFinding[], now: Date): Date =>
  findings.length === 0 ? now : new Date(Math.max(...findings.map((f) => Date.parse(f.firstSeen))));

/**
 * M12: sweeps that raise one order's failure after the rest of their orders (this match's, and the
 * payment check's, payment-visibility.md Y6): each runs whatever the others did, what they did is
 * added, and the failures are raised after all of them.
 */
export async function eachThenRaise(sweeps: readonly (() => Promise<number>)[]): Promise<number> {
  let done = 0;
  const failed: unknown[] = [];
  for (const sweep of sweeps) {
    try {
      done += await sweep();
    } catch (error) {
      failed.push(error);
    }
  }
  if (failed.length === 1) throw failed[0];
  if (failed.length > 1) {
    throw new Error(failed.map((e) => (e instanceof Error ? e.message : String(e))).join('; '));
  }
  return done;
}
