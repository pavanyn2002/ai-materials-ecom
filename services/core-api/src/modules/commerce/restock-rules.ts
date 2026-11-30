// Restock suggestions (docs/design/restock-suggestions.md; plan TD-22): how many units of a
// product a supplier should order now, worked out from its own sales, stock, holds and what is
// already coming by a fixed formula (R3), with every figure it used (RS1). No forecast, no model:
// the same figures always give the same number. Also a draft purchase's states and input checks.
// Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';
import { MAX_STOCK } from './offer-rules';

export const RESTOCK_STATUSES = ['draft', 'placed', 'closed', 'discarded'] as const;
export type RestockStatus = (typeof RESTOCK_STATUSES)[number];

/** R9: a person places it themselves, then closes it; a draft or placed one may be discarded. */
export const RESTOCK_DRAFT = stateMachine<RestockStatus>('restock_draft', {
  draft: ['placed', 'discarded'],
  placed: ['closed', 'discarded'],
  closed: [],
  discarded: [],
});

/** Shipped defaults and bounds (restock-suggestions.md §5), each for the owner to confirm. */
export const WINDOW_DAYS = 30;
export const WINDOW_DAYS_FLOOR = 7;
export const WINDOW_DAYS_CEILING = 365;
export const LEAD_TIME_DAYS = 7;
export const LEAD_TIME_DAYS_CEILING = 180;
export const SAFETY_DAYS = 7;
export const SAFETY_DAYS_CEILING = 90;
export const COVER_DAYS = 14;
export const COVER_DAYS_CEILING = 180;
export const MIN_HISTORY_DAYS = 14;
export const MIN_HISTORY_DAYS_CEILING = 365;
export const MIN_SALE_DAYS = 3;
export const MIN_SALE_DAYS_CEILING = 90;
export const ONE_OFF_SHARE_PCT = 50;
export const ONE_OFF_SHARE_PCT_FLOOR = 10;
export const PLACED_COUNTS_DAYS = 30;
export const PLACED_COUNTS_DAYS_CEILING = 180;
export const RESTOCK_WRITES = 120;
export const OPEN_DRAFTS_MAX = 20;
export const OPEN_DRAFTS_MAX_CEILING = 100;

/** R12: the supplier's first tracked offers weighed, and its latest drafts listed. */
export const OFFERS_WEIGHED = 500;
export const DRAFTS_SHOWN = 100;
/** R8: a draft's bounds. */
export const LINES_MAX = 200;
export const SUPPLIER_NAME_MAX = 120;
export const REFERENCE_MAX = 60;
export const NOTE_MAX = 500;

/** The supplier's numbers the formula uses (§5). */
export interface RestockTerms {
  windowDays: number;
  leadTimeDays: number;
  safetyDays: number;
  coverDays: number;
  minHistoryDays: number;
  minSaleDays: number;
  /** R5: 100 never leaves a day out. */
  oneOffSharePct: number;
}

/** One India day of an offer's `sold` and `restocked` movements inside the window (R2). */
export interface DaySales {
  /** `YYYY-MM-DD`. */
  day: string;
  sold: number;
  returned: number;
}

/** What is known of one offer now. */
export interface RestockFacts {
  onHand: number;
  /** Units checkouts hold (O2). */
  held: number;
  /** R4: units of branch transfers on the way to this offer. */
  inTransit: number;
  /** R4: this offer's units on drafts placed and still counted. */
  placed: number;
  /** Whole days since the offer's first stock movement; null when it has none. */
  historyDays: number | null;
  days: readonly DaySales[];
  /** R7: net sales of the window before this one. */
  previousNetSold: number;
}

/**
 * `order`: units suggested. `enough`: the position is above the reorder point. `no_history`,
 * `no_sales`, `sparse`: too little to go on (R6).
 */
export const RESTOCK_VERDICTS = ['order', 'enough', 'no_history', 'no_sales', 'sparse'] as const;
export type RestockVerdict = (typeof RESTOCK_VERDICTS)[number];

/** RS1: every figure a suggestion was computed from. */
export interface RestockBasis {
  windowDays: number;
  leadTimeDays: number;
  safetyDays: number;
  coverDays: number;
  historyDays: number;
  /** The days the rate is over: the window or the history when shorter, less a one-off day. */
  daysCounted: number;
  /** In the window, the one-off day included. */
  sold: number;
  returned: number;
  /** Sold less returned over the days counted, never below 0. */
  netSold: number;
  /** Different days with a sale in the window. */
  saleDays: number;
  /** R5: the day left out of the rate, with its units sold. */
  oneOff: { day: string; units: number } | null;
  previousNetSold: number;
  onHand: number;
  held: number;
  available: number;
  inTransit: number;
  placed: number;
  /** On hand less held, plus what is coming. */
  position: number;
  safetyStock: number;
  reorderPoint: number;
  orderUpTo: number;
  /** Whole days the available units last at the rate; null with no sales. */
  daysOfStock: number | null;
}

export interface Suggestion {
  verdict: RestockVerdict;
  /** Units to order now; 0 unless the verdict is `order`. */
  suggested: number;
  basis: RestockBasis;
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
/** ⌈a ÷ b⌉ for whole a ≥ 0 and b ≥ 1. */
const ceilDiv = (a: number, b: number) => Math.floor((a + b - 1) / b);

/** R5: the day that alone is more than the share of the window's sales, if any. */
function oneOffDay(days: readonly DaySales[], sharePct: number): DaySales | undefined {
  if (sharePct >= 100) return undefined;
  const total = sum(days.map((d) => d.sold));
  // The earliest of equal days, so the answer does not depend on the order they were read in.
  const top = [...days].sort((a, b) => b.sold - a.sold || a.day.localeCompare(b.day))[0];
  return top && top.sold > 0 && top.sold * 100 > total * sharePct ? top : undefined;
}

/** R3, R5, R6: the suggestion for one offer, with the figures it came from. */
export function suggest(facts: RestockFacts, terms: RestockTerms): Suggestion {
  const historyDays = facts.historyDays ?? 0;
  const sold = sum(facts.days.map((d) => d.sold));
  const returned = sum(facts.days.map((d) => d.returned));
  const saleDays = facts.days.filter((d) => d.sold > 0).length;
  const enoughHistory = historyDays >= terms.minHistoryDays;
  const enoughSales = saleDays >= terms.minSaleDays;
  // A one-off day is only weighed when the rest is enough to go on.
  const left =
    enoughHistory && enoughSales ? oneOffDay(facts.days, terms.oneOffSharePct) : undefined;
  const daysCounted = Math.max(1, Math.min(terms.windowDays, historyDays) - (left ? 1 : 0));
  // R5: with a day left out, units that came back are set against its units first (a project's
  // order returned or cancelled on a later day must not wipe out the everyday sales).
  const returnedOfRest = left ? Math.max(0, returned - left.sold) : returned;
  const netSold = Math.max(0, sold - (left?.sold ?? 0) - returnedOfRest);

  const available = Math.max(0, facts.onHand - facts.held);
  const position = available + facts.inTransit + facts.placed;
  const safetyStock = ceilDiv(netSold * terms.safetyDays, daysCounted);
  const reorderPoint = ceilDiv(netSold * terms.leadTimeDays, daysCounted) + safetyStock;
  const orderUpTo =
    ceilDiv(netSold * (terms.leadTimeDays + terms.coverDays), daysCounted) + safetyStock;

  const basis: RestockBasis = {
    windowDays: terms.windowDays,
    leadTimeDays: terms.leadTimeDays,
    safetyDays: terms.safetyDays,
    coverDays: terms.coverDays,
    historyDays,
    daysCounted,
    sold,
    returned,
    netSold,
    saleDays,
    oneOff: left ? { day: left.day, units: left.sold } : null,
    previousNetSold: facts.previousNetSold,
    onHand: facts.onHand,
    held: facts.held,
    available,
    inTransit: facts.inTransit,
    placed: facts.placed,
    position,
    safetyStock,
    reorderPoint,
    orderUpTo,
    daysOfStock: netSold > 0 ? Math.floor((available * daysCounted) / netSold) : null,
  };
  const none = (verdict: RestockVerdict): Suggestion => ({ verdict, suggested: 0, basis });
  if (!enoughHistory) return none('no_history');
  if (sold === 0 || netSold === 0) return none('no_sales');
  if (!enoughSales) return none('sparse');
  const suggested = position <= reorderPoint ? Math.min(MAX_STOCK, orderUpTo - position) : 0;
  return suggested > 0 ? { verdict: 'order', suggested, basis } : none('enough');
}

/** To order first: the fewest days of stock left; then the rest, in the order given. */
export function byUrgency<T extends { verdict: RestockVerdict; basis: RestockBasis }>(
  rows: readonly T[],
): T[] {
  const rank = (row: T) => (row.verdict === 'order' ? 0 : 1);
  const left = (row: T) => row.basis.daysOfStock ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? left(a) - left(b) : 0));
}

export interface Refusal {
  code: string;
  status: number;
  message: string;
}
const invalid = (message: string): Refusal => ({
  code: 'RESTOCK_DRAFT_INVALID',
  status: 422,
  message,
});

/** Characters as the database's `char_length` counts them (code points). */
export const chars = (text: string) => [...text].length;
const fits = (value: string | null | undefined, max: number) => chars(value?.trim() ?? '') <= max;

export interface DraftInput {
  lines: readonly { offerId: string; quantity: number }[];
  supplierName?: string | null | undefined;
  reference?: string | null | undefined;
  note?: string | null | undefined;
}

/** R8: 1 to 200 lines, one per offer, whole units of 1 or more, and short words (blank is none). */
export function draftProblem(input: DraftInput): Refusal | undefined {
  if (input.lines.length < 1 || input.lines.length > LINES_MAX) {
    return invalid(`A draft has 1 to ${LINES_MAX} products.`);
  }
  if (new Set(input.lines.map((l) => l.offerId)).size !== input.lines.length) {
    return invalid('A draft names each product once.');
  }
  const whole = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_STOCK;
  if (!input.lines.every((l) => whole(l.quantity))) {
    return invalid(`Order 1 to ${MAX_STOCK} whole units of each product.`);
  }
  return wordsProblem(input);
}

/** The supplier's name, a reference and a note: short, and blank is none. */
export function wordsProblem(
  input: Pick<DraftInput, 'supplierName' | 'reference' | 'note'>,
): Refusal | undefined {
  if (
    !fits(input.supplierName, SUPPLIER_NAME_MAX) ||
    !fits(input.reference, REFERENCE_MAX) ||
    !fits(input.note, NOTE_MAX)
  ) {
    return invalid(
      `A supplier name is at most ${SUPPLIER_NAME_MAX} characters, a reference ${REFERENCE_MAX} and a note ${NOTE_MAX}.`,
    );
  }
  return undefined;
}

/** A draft's line: the person's units beside what was suggested and from which figures (RS5). */
export interface DraftLine {
  offerId: string;
  variantId: string;
  /** The product and its address as they were named when the line was added. */
  title: string;
  sku: string;
  locationCode: string | null;
  quantity: number;
  verdict: RestockVerdict;
  suggested: number;
  basis: RestockBasis;
}

/**
 * R8: an edit changes units and removes lines; it never adds a product (its figures would not be
 * those of the day the draft was started). The lines as they will be kept, or why not.
 */
export function editedLines(
  kept: readonly DraftLine[],
  asked: DraftInput['lines'],
): DraftLine[] | Refusal {
  const known = new Map(kept.map((line) => [line.offerId, line]));
  const next: DraftLine[] = [];
  for (const line of asked) {
    const was = known.get(line.offerId);
    if (!was) return invalid('Start a new draft to add a product.');
    next.push({ ...was, quantity: line.quantity });
  }
  return next;
}

export const isRefusal = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && 'code' in value && 'status' in value;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days between two moments, never below 0. */
export const wholeDays = (from: Date, to: Date) =>
  Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY_MS));

/** R4: whether a placed draft still counts as coming. */
export const stillComing = (placedAt: Date, countsDays: number, now: Date) =>
  now.getTime() - placedAt.getTime() <= countsDays * DAY_MS;
