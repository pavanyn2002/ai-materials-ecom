// A business's site stock, its pure rules (docs/design/site-inventory.md; plan TD-26): the
// buckets a quantity moves between and the arithmetic that keeps every one at or above nothing;
// what receipts accepted per order line and lot, and what returns took and gave back, as targets
// the ledger posts the difference to; an issue's units still out; a count's difference; a
// transfer's receipt; and the keeping forms' checks. No database, no clock: unit-tested.
import { normalisedRef, type LineReceived } from './receiving-rules';

/**
 * S2: where a quantity is. `available`, `issued` and `in_transit` hold goods; `consumed`,
 * `wasted`, `returned` and `lost` count where they went; `supplier`, `count` and `site` are the
 * outside a quantity comes from or goes to (a supplier's delivery or return, a count's
 * difference, another site of the business).
 */
export const BUCKETS = [
  'supplier',
  'available',
  'issued',
  'in_transit',
  'consumed',
  'wasted',
  'returned',
  'lost',
  'count',
  'site',
] as const;
export type Bucket = (typeof BUCKETS)[number];

export const MOVEMENT_KINDS = [
  'receipt',
  'receipt_correction',
  'supplier_return',
  'supplier_return_cancelled',
  'replacement',
  'issue',
  'consumption',
  'crew_return',
  'waste',
  'count_gain',
  'count_loss',
  /** S7: a count that matched the store: nothing moves (quantity 0), but the key is kept. */
  'count_match',
  'transfer_out',
  'transfer_in',
  'transfer_delivered',
  'transfer_loss',
  'transfer_cancelled',
  'reversal',
  /** FG-23 (off-platform-purchases.md O-R3): what a site held before the ledger knew it. */
  'opening',
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/** S5 to S7: what a keeper records by hand. */
export const KEEP_KINDS = ['issue', 'consumption', 'crew_return', 'waste', 'count'] as const;
export type KeepKind = (typeof KEEP_KINDS)[number];

/** S8: movements a keeper may reverse; fed and transfer movements follow their own flows. */
export const REVERSIBLE: readonly MovementKind[] = [
  'issue',
  'consumption',
  'crew_return',
  'waste',
  'count_gain',
  'count_loss',
];

/** S6: why goods were wasted. */
export const WASTE_REASONS = ['breakage', 'offcut', 'spoiled', 'theft', 'other'] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];

export const TRANSFER_STATUSES = ['in_transit', 'received', 'cancelled'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

/** S11, S7, S12: the business's choices (settings). */
export const CUSTODIAN_SCOPES = ['any_site', 'assigned'] as const;
export type CustodianScope = (typeof CUSTODIAN_SCOPES)[number];
export const CORRECTORS = ['custodians', 'owners'] as const;
export type Correctors = (typeof CORRECTORS)[number];
export const SURPLUS_FROM = ['all_sites', 'closed_sites'] as const;
export type SurplusFrom = (typeof SURPLUS_FROM)[number];

export const MAX_QUANTITY = 10_000_000;
export const MAX_CREW = 80;
export const MAX_NOTE = 500;
export const MIN_REASON = 3;
export const MAX_LOT = 60;
export const MAX_TRANSFER_LINES = 50;
/** A keeper's clock may run a little ahead (as receiving's). */
export const CLOCK_SKEW_MS = 5 * 60_000;

/** A balance's figures (S2). Every one but `adjusted` stays at or above 0. */
export interface Buckets {
  available: number;
  issued: number;
  inTransit: number;
  consumed: number;
  wasted: number;
  returned: number;
  lost: number;
  /** Net of what suppliers delivered, corrected and took back by return, and replacements. */
  received: number;
  /** Net of counts: gains less losses (may be negative). */
  adjusted: number;
  transferredIn: number;
  transferredOut: number;
}

export const NO_STOCK: Buckets = {
  available: 0,
  issued: 0,
  inTransit: 0,
  consumed: 0,
  wasted: 0,
  returned: 0,
  lost: 0,
  received: 0,
  adjusted: 0,
  transferredIn: 0,
  transferredOut: 0,
};

/** The balance's field each bucket moves, and which way a quantity leaving it counts. */
const FIELD: Record<Bucket, { field: keyof Buckets; leaving: 1 | -1 }> = {
  available: { field: 'available', leaving: -1 },
  issued: { field: 'issued', leaving: -1 },
  in_transit: { field: 'inTransit', leaving: -1 },
  consumed: { field: 'consumed', leaving: -1 },
  wasted: { field: 'wasted', leaving: -1 },
  returned: { field: 'returned', leaving: -1 },
  lost: { field: 'lost', leaving: -1 },
  // From a supplier into the store adds to what was received; back to it takes away.
  supplier: { field: 'received', leaving: 1 },
  count: { field: 'adjusted', leaving: 1 },
  // Another site: what came in is counted as such, what went out as such.
  site: { field: 'transferredIn', leaving: 1 },
};

/** S2: the figures after `quantity` moved from one bucket to another (a new object). */
export function moved(b: Buckets, from: Bucket, to: Bucket, quantity: number): Buckets {
  const next = { ...b };
  const out = FIELD[from];
  next[out.field] += out.leaving * quantity;
  if (to === 'site') {
    next.transferredOut += quantity;
  } else {
    const into = FIELD[to];
    next[into.field] -= into.leaving * quantity;
  }
  return next;
}

/** The first figure below 0, if any (`adjusted` may be). */
export function belowNothing(b: Buckets): keyof Buckets | null {
  for (const key of Object.keys(b) as (keyof Buckets)[]) {
    if (key !== 'adjusted' && b[key] < 0) return key;
  }
  return null;
}

/**
 * S2: every unit is somewhere: what the store holds and where goods went add up to what came in
 * (received, counted up, sent from another site) less what was sent away.
 */
export const accountedFor = (b: Buckets): boolean =>
  b.available + b.issued + b.inTransit + b.consumed + b.wasted + b.returned + b.lost ===
  b.received + b.adjusted + b.transferredIn - b.transferredOut;

/** Each kind's way, given whether it settles an issue (consumption and waste may not). */
export function pathOf(kind: MovementKind, fromIssue = true): { from: Bucket; to: Bucket } {
  switch (kind) {
    case 'receipt':
    case 'replacement':
      return { from: 'supplier', to: 'available' };
    case 'receipt_correction':
      return { from: 'available', to: 'supplier' };
    case 'supplier_return':
      return { from: 'available', to: 'returned' };
    case 'supplier_return_cancelled':
      return { from: 'returned', to: 'available' };
    case 'issue':
      return { from: 'available', to: 'issued' };
    case 'consumption':
      return { from: fromIssue ? 'issued' : 'available', to: 'consumed' };
    case 'crew_return':
      return { from: 'issued', to: 'available' };
    case 'waste':
      return { from: fromIssue ? 'issued' : 'available', to: 'wasted' };
    case 'count_gain':
      return { from: 'count', to: 'available' };
    case 'count_loss':
    case 'count_match':
      return { from: 'available', to: 'count' };
    case 'transfer_out':
      return { from: 'available', to: 'in_transit' };
    case 'transfer_delivered':
      return { from: 'in_transit', to: 'site' };
    case 'transfer_loss':
      return { from: 'in_transit', to: 'lost' };
    case 'transfer_cancelled':
      return { from: 'in_transit', to: 'available' };
    case 'transfer_in':
      return { from: 'site', to: 'available' };
    case 'opening':
      return { from: 'count', to: 'available' };
    case 'reversal':
      throw new Error('a reversal takes the way of the movement it reverses, swapped');
  }
}

/** S1: the lot a receipt line's batch makes; none is `''`. */
export const lotOf = (batch: string | null | undefined): string => normalisedRef(batch) ?? '';

const lotKey = (lineNo: number, lot: string) => `${lineNo}|${lot}`;
export const splitLotKey = (key: string): { lineNo: number; lot: string } => {
  const at = key.indexOf('|');
  return { lineNo: Number(key.slice(0, at)), lot: key.slice(at + 1) };
};

/** What a current receipt version's lines and its inspection decisions say, as S3 reads them. */
export interface ReceiptSeen {
  rootId: string;
  lines: readonly { lineNo: number; accepted: number; batch: string | null }[];
}
export interface DecisionSeen {
  receiptRootId: string;
  lineNo: number;
  decision: 'accept' | 'reject';
  quantity: number;
}

/**
 * S3: accepted per order line and lot (`lineNo|lot`): each current receipt version's accepted
 * units in its line's batch, and each inspection's release in the batch the receipt's current
 * version names. Adds up per line to TD-10's `accepted`.
 */
export function acceptedByLot(
  current: readonly ReceiptSeen[],
  decisions: readonly DecisionSeen[],
): Map<string, number> {
  const out = new Map<string, number>();
  const add = (lineNo: number, lot: string, n: number) => {
    if (n === 0) return;
    const key = lotKey(lineNo, lot);
    out.set(key, (out.get(key) ?? 0) + n);
  };
  for (const receipt of current) {
    for (const line of receipt.lines) add(line.lineNo, lotOf(line.batch), line.accepted);
    for (const d of decisions) {
      if (d.receiptRootId !== receipt.rootId || d.decision !== 'accept') continue;
      const line = receipt.lines.find((l) => l.lineNo === d.lineNo);
      add(d.lineNo, lotOf(line?.batch), d.quantity);
    }
  }
  return out;
}

/**
 * S4 (review 1): what one customer's return takes from the store, fixed when it is asked and never
 * worked out again: the units it asks for, less those of the line that never entered the store
 * (counted but neither accepted nor held: damaged or rejected) and that earlier returns still open
 * did not already take. Held goods are neither: TD-11 does not return them. A line never received
 * takes nothing from the store.
 */
export function returnTake(
  line: Pick<LineReceived, 'counted' | 'accepted' | 'held'>,
  earlier: readonly { quantity: number; taken: number }[],
  quantity: number,
): number {
  if (line.counted <= 0 && line.accepted <= 0) return 0;
  const neverIn = Math.max(0, line.counted - line.accepted - line.held);
  const used = earlier.reduce((n, e) => n + Math.max(0, e.quantity - e.taken), 0);
  const free = Math.max(0, neverIn - used);
  return quantity - Math.min(quantity, free);
}

/** A lot's quantity, as allocation reads and answers it. */
export interface LotQuantity {
  lot: string;
  quantity: number;
}

/**
 * S4: `wanted` units taken from the lots in lot order, each no more than it has; null when the
 * lots together have fewer.
 */
export function takeFromLots(wanted: number, lots: readonly LotQuantity[]): LotQuantity[] | null {
  const out: LotQuantity[] = [];
  let left = wanted;
  for (const l of [...lots].sort((a, b) => a.lot.localeCompare(b.lot))) {
    if (left === 0) break;
    const n = Math.min(left, l.quantity);
    if (n > 0) out.push({ lot: l.lot, quantity: n });
    left -= n;
  }
  return left === 0 ? out : null;
}

/** S4: `wanted` units given back to the lots they were taken from, the last lot first. */
export function giveBackToLots(wanted: number, taken: readonly LotQuantity[]): LotQuantity[] {
  const out: LotQuantity[] = [];
  let left = wanted;
  for (const l of [...taken].sort((a, b) => b.lot.localeCompare(a.lot))) {
    if (left === 0) break;
    const n = Math.min(left, l.quantity);
    if (n > 0) out.push({ lot: l.lot, quantity: n });
    left -= n;
  }
  // More given back than was taken: the rest goes to no lot (it cannot happen while S4 holds).
  if (left > 0) out.push({ lot: '', quantity: left });
  return out;
}

/** What an issue's movements say, as S5 reads them. */
export interface MovementSeen {
  id: string;
  kind: MovementKind;
  issueId: string | null;
  fromBucket: Bucket;
  toBucket: Bucket;
  quantity: number;
}

/** S5: the units of an issue still with its crew: issued, less what was settled against it. */
export function outstanding(issueId: string, movements: readonly MovementSeen[]): number {
  let n = 0;
  for (const m of movements) {
    if (m.id !== issueId && m.issueId !== issueId) continue;
    if (m.toBucket === 'issued') n += m.quantity;
    if (m.fromBucket === 'issued') n -= m.quantity;
  }
  return n;
}

/**
 * S7 (review 2): a count is of the store its keeper saw: stale when the store holds another figure
 * now, or when anything moved on its line after the count was made (a draft sent later).
 */
export const countIsStale = (
  balance: { available: number },
  expected: number,
  movedSince: boolean,
): boolean => movedSince || balance.available !== expected;

/** S7: the movement a count makes, or null when it matches the store. */
export function countDifference(
  available: number,
  counted: number,
): { kind: 'count_gain' | 'count_loss'; quantity: number } | null {
  if (counted === available) return null;
  return counted > available
    ? { kind: 'count_gain', quantity: counted - available }
    : { kind: 'count_loss', quantity: available - counted };
}

/** A keeper's form, as the API takes it (S5 to S7, S9). */
export interface KeepInput {
  kind: KeepKind;
  balanceId: string;
  quantity?: number | null | undefined;
  counted?: number | null | undefined;
  /** S7 (review 2): what the keeper saw in the store when they counted. */
  expected?: number | null | undefined;
  issueId?: string | null | undefined;
  crew?: string | null | undefined;
  workPackage?: string | null | undefined;
  reason?: WasteReason | null | undefined;
  note?: string | null | undefined;
  occurredAt: string;
}

const whole = (n: number | null | undefined, min: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= MAX_QUANTITY;
const words = (s: string | null | undefined) => (s ?? '').trim();

/** S5 to S7: what is wrong with a keeper's form, in words; empty when nothing. */
export function keepProblems(input: KeepInput, directConsumption: boolean): string[] {
  const problems: string[] = [];
  const note = words(input.note);
  if (note.length > MAX_NOTE) problems.push(`A note is at most ${MAX_NOTE} characters.`);
  if (input.kind === 'count') {
    if (!whole(input.counted, 0)) problems.push('Count a whole quantity, 0 or more.');
    if (!whole(input.expected, 0)) problems.push('Say what the store showed when it was counted.');
    if (note.length < MIN_REASON) problems.push('Say why the count differs, or what was counted.');
    return problems;
  }
  if (!whole(input.quantity, 1)) problems.push('Give a whole quantity of at least 1.');
  if (input.kind === 'issue') {
    const crew = words(input.crew);
    if (crew.length < 1 || crew.length > MAX_CREW) {
      problems.push(`Name the crew in 1 to ${MAX_CREW} characters.`);
    }
    if (words(input.workPackage).length > MAX_CREW) {
      problems.push(`A work package is at most ${MAX_CREW} characters.`);
    }
    if (input.issueId) problems.push('An issue names no other issue.');
    return problems;
  }
  if (input.kind === 'crew_return' && !input.issueId) {
    problems.push('Name the issue the goods come back from.');
  }
  if (input.kind === 'consumption' && !input.issueId && !directConsumption) {
    problems.push('Record use against the issue that took the goods.');
  }
  if (input.kind === 'waste') {
    if (!input.reason) problems.push('Say why the goods were wasted.');
    if (input.reason === 'other' && note.length < MIN_REASON) {
      problems.push('Say what happened to the goods.');
    }
  }
  return problems;
}

/** S9: when it happened at the site: not ahead of the clock (beyond a skew), within the days back. */
export function occurredAtOk(at: Date, now: Date, backdateDays: number): boolean {
  if (Number.isNaN(at.getTime())) return false;
  if (at.getTime() > now.getTime() + CLOCK_SKEW_MS) return false;
  return at.getTime() >= now.getTime() - backdateDays * 86_400_000;
}

/** A transfer's line as kept on it (S10). */
export interface TransferLine {
  balanceId: string;
  variantId: string;
  unit: string;
  lot: string;
  name: string;
  sent: number;
  received: number | null;
}

/** S10: what is wrong with a transfer's lines; empty when nothing. */
export function transferProblems(
  lines: readonly { balanceId: string; quantity: number }[],
): string[] {
  const problems: string[] = [];
  if (lines.length < 1 || lines.length > MAX_TRANSFER_LINES) {
    problems.push(`Send 1 to ${MAX_TRANSFER_LINES} lines.`);
  }
  if (new Set(lines.map((l) => l.balanceId)).size !== lines.length) {
    problems.push('Name each stock line once.');
  }
  if (lines.some((l) => !whole(l.quantity, 1)))
    problems.push('Send a whole quantity of at least 1.');
  return problems;
}

/**
 * S10: the destination's receipt of a transfer: one received quantity per line sent, each 0 to
 * what was sent; a shortfall needs a reason. Answers what each line lost.
 */
export function receiptOfTransfer(
  sent: readonly Pick<TransferLine, 'sent'>[],
  received: readonly number[],
  note: string | null | undefined,
): { lost: number[] } | { problem: string } {
  if (received.length !== sent.length) return { problem: 'Say what arrived of every line sent.' };
  const lost: number[] = [];
  for (const [i, line] of sent.entries()) {
    const n = received[i]!;
    if (!Number.isInteger(n) || n < 0 || n > line.sent) {
      return { problem: `Line ${i + 1}: between 0 and the ${line.sent} sent arrived.` };
    }
    lost.push(line.sent - n);
  }
  if (lost.some((n) => n > 0) && words(note).length < MIN_REASON) {
    return { problem: 'Say why less arrived than was sent.' };
  }
  return { lost };
}

/** S11: whether a keeper keeps this site under the business's scope. Owners keep every site. */
export function keepsSite(
  who: { owner: boolean; userId: string },
  scope: CustodianScope,
  custodians: readonly string[],
): boolean {
  if (who.owner || scope === 'any_site') return true;
  return custodians.includes(who.userId);
}

/** S7, S8: whether a keeper may count or reverse under the business's choice. */
export const mayCorrect = (who: { owner: boolean }, by: Correctors): boolean =>
  who.owner || by === 'custodians';

/** S11: business roles that keep a site's stock (Identity's). */
export const KEEPING_ROLES: readonly string[] = ['owner', 'custodian'];
