// TD-03's pure rules (docs/design/rfqs.md §10): which BOQ rows an RFQ made from the BOQ asks for
// (rows of one variant on one line, each row kept as the line's source), why the others are not
// asked for, and the landed cost of a chosen combination of bids: the goods with GST as checkout
// prices them, and each consignment's freight shared among its lines, then a line's among its
// rows. Money in paise (bigint); every share is whole paise and the shares add up to the whole.
import type { BoqRow } from './boq-rules';
import { heldBack, type BoqLineSource, type RowProgress } from './boq-source-rules';

/**
 * Why a BOQ row is not asked for (§10.1): left out or unmatched by the buyer's review; held back
 * as the cart holds it back (B5, B7); already bought, in a cart or asked for in a live RFQ (so a
 * row is never bought twice); or its line would pass the line or quantity limit.
 */
export const RFQ_ROW_SKIPS = [
  'left_out',
  'unmatched',
  'unconfirmed',
  'needs_review',
  'unreviewed_draft',
  'unit_unclear',
  'ordered',
  'in_cart',
  'in_rfq',
  'above_maximum',
] as const;
export type RfqRowSkip = (typeof RFQ_ROW_SKIPS)[number];

/** One RFQ line made from a BOQ: a variant, its rows' units together, and the rows. */
export interface BoqRfqLine {
  variantId: string;
  quantity: number;
  sources: BoqLineSource[];
}

export interface BoqRfqPlan {
  lines: BoqRfqLine[];
  skipped: { rowNo: number; code: RfqRowSkip }[];
  /** Rows whose variant would pass the RFQ's line limit: a later RFQ asks for them. */
  remaining: number[];
}

/**
 * Why this row cannot be asked for now, or null when it can. A row already ordered is asked for
 * again only when the buyer names it (as the cart takes it, B5).
 */
export function rowSkip(
  row: BoqRow,
  progress: RowProgress | undefined,
  named: boolean,
): RfqRowSkip | null {
  if (row.match.status === 'left_out') return 'left_out';
  if (row.match.status !== 'matched' || !row.match.variantId) return 'unmatched';
  if (progress === 'in_cart') return 'in_cart';
  if (progress === 'in_rfq') return 'in_rfq';
  if (progress === 'ordered' && !named) return 'ordered';
  const held = heldBack(row);
  return held === null ? null : (held as RfqRowSkip);
}

/**
 * §10.1: the BOQ's rows (those named, or all) as RFQ lines: rows of one variant on one line in the
 * BOQ's order, the line's quantity their selling units together. Lines past `maxLines` leave their
 * rows `remaining`; a line past `maxQuantity` is not asked for (`above_maximum`).
 */
export function planRfqFromBoq(
  boqId: string,
  rows: readonly BoqRow[],
  progress: ReadonlyMap<number, RowProgress>,
  limits: { maxLines: number; maxQuantity: number; rowNos?: ReadonlySet<number> | undefined },
): BoqRfqPlan {
  const skipped: BoqRfqPlan['skipped'] = [];
  const groups = new Map<string, BoqRow[]>();
  for (const row of rows) {
    if (limits.rowNos && !limits.rowNos.has(row.rowNo)) continue;
    const code = rowSkip(row, progress.get(row.rowNo), limits.rowNos !== undefined);
    if (code) {
      skipped.push({ rowNo: row.rowNo, code });
      continue;
    }
    const variantId = row.match.variantId!;
    groups.set(variantId, [...(groups.get(variantId) ?? []), row]);
  }
  const lines: BoqRfqLine[] = [];
  const remaining: number[] = [];
  for (const [variantId, group] of groups) {
    const quantity = group.reduce((sum, r) => sum + r.cartQuantity!, 0);
    if (quantity > limits.maxQuantity) {
      group.forEach((r) => skipped.push({ rowNo: r.rowNo, code: 'above_maximum' }));
      continue;
    }
    if (lines.length >= limits.maxLines) {
      remaining.push(...group.map((r) => r.rowNo));
      continue;
    }
    lines.push({
      variantId,
      quantity,
      sources: group.map((r) => ({ boqId, rowNo: r.rowNo, quantity: r.cartQuantity! })),
    });
  }
  return {
    lines,
    skipped: skipped.sort((a, b) => a.rowNo - b.rowNo),
    remaining: remaining.sort((a, b) => a - b),
  };
}

/** Whether two plans ask for the same rows in the same lines (the BOQ unchanged since). */
export const samePlan = (a: BoqRfqPlan, b: BoqRfqPlan): boolean =>
  JSON.stringify(a.lines) === JSON.stringify(b.lines);

/**
 * `total` shared in proportion to `weights` by the largest remainder: each share is whole paise,
 * the shares add up to `total`, and a tie goes to the earlier weight. All weights zero share
 * equally.
 */
export function allocatePaise(total: bigint, weights: readonly bigint[]): bigint[] {
  if (weights.length === 0) return [];
  if (weights.some((w) => w < 0n)) throw new RangeError('A weight cannot be negative.');
  const used = weights.every((w) => w === 0n) ? weights.map(() => 1n) : weights;
  const sum = used.reduce((a, w) => a + w, 0n);
  const shares = used.map((w) => (total * w) / sum);
  let left = total - shares.reduce((a, s) => a + s, 0n);
  const order = used
    .map((w, i) => ({ i, rest: (total * w) % sum }))
    .sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (const { i } of order) {
    if (left <= 0n) break;
    shares[i] = shares[i]! + 1n;
    left -= 1n;
  }
  return shares;
}

/** A chosen line as checkout priced it. */
export interface PricedChoice {
  lineNo: number;
  /** Its seller order (seller and origin). */
  consignmentKey: string;
  quantity: number;
  /** Before GST: the weight its consignment's freight is shared by. */
  taxablePaise: bigint;
  /** The goods with GST and any levy (the order line's total). */
  goodsPaise: bigint;
  sources: readonly BoqLineSource[];
}

/** A consignment's freight and its GST, as Logistics quoted them for the combination. */
export interface ConsignmentCharge {
  key: string;
  freightPaise: bigint;
  freightGstPaise: bigint;
}

export interface LandedLine {
  lineNo: number;
  freightPaise: bigint;
  freightGstPaise: bigint;
  /** Goods with GST, plus its share of the freight with GST. */
  landedPaise: bigint;
  /** The landed cost of one unit, rounded half up (for reading only; the line's is exact). */
  unitLandedPaise: bigint;
  rows: { boqId: string; rowNo: number; quantity: number; landedPaise: bigint }[];
}

/**
 * §10.3: each chosen line's landed cost. A consignment's freight and its GST are shared among its
 * lines by their value before GST (owner to confirm the basis: value, not weight); a line's landed
 * cost among its BOQ rows by their units. The lines add up to the checkout's total.
 */
export function landedLines(
  lines: readonly PricedChoice[],
  charges: readonly ConsignmentCharge[],
): LandedLine[] {
  const share = new Map<number, { freight: bigint; gst: bigint }>();
  for (const charge of charges) {
    const group = lines.filter((l) => l.consignmentKey === charge.key);
    const weights = group.map((l) => l.taxablePaise);
    const freight = allocatePaise(charge.freightPaise, weights);
    const gst = allocatePaise(charge.freightGstPaise, weights);
    group.forEach((l, i) => share.set(l.lineNo, { freight: freight[i]!, gst: gst[i]! }));
  }
  return lines.map((l) => {
    const { freight, gst } = share.get(l.lineNo) ?? { freight: 0n, gst: 0n };
    const landed = l.goodsPaise + freight + gst;
    const q = BigInt(l.quantity);
    const byRow = allocatePaise(
      landed,
      l.sources.map((s) => BigInt(s.quantity)),
    );
    return {
      lineNo: l.lineNo,
      freightPaise: freight,
      freightGstPaise: gst,
      landedPaise: landed,
      unitLandedPaise: (landed * 2n + q) / (2n * q),
      rows: l.sources.map((s, i) => ({ ...s, landedPaise: byRow[i]! })),
    };
  });
}

/** A bid line's stock as its offer's count says, never a reservation (TD-08's freshness beside). */
export const AVAILABILITY = ['in_stock', 'short', 'untracked'] as const;
export type Availability = (typeof AVAILABILITY)[number];

export function availabilityOf(
  offer: { stockTracked: boolean; stockOnHand: number; stockReserved: number } | undefined,
  quantity: number,
): Availability {
  if (!offer?.stockTracked) return 'untracked';
  return offer.stockOnHand - offer.stockReserved >= quantity ? 'in_stock' : 'short';
}
