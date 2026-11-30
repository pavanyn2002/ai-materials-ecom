// Job costing's rules (docs/design/job-costing.md §2, §4; FG-21): heads, source rows, the figures
// per head and in total, margins, estimates, due dates and the cash-flow forecast. Pure: the
// service hands in the rows the ports read and the budget, costs and estimates it keeps; nothing
// here reads or writes. Money is bigint paise throughout.

export const HEADS = ['materials', 'labour', 'plant', 'subcontracts', 'overheads'] as const;
export type Head = (typeof HEADS)[number];

/** The heads a contractor enters costs against by hand (D8). */
export const MANUAL_HEADS = ['plant', 'overheads'] as const;
export type ManualHead = (typeof MANUAL_HEADS)[number];

export const COST_KINDS = [
  'platform_purchase',
  'outside_order',
  'stock_move',
  'wage_run',
  'rental',
  'owned_plant',
  'subcontract',
  'manual',
] as const;
export type CostKind = (typeof COST_KINDS)[number];

export const REVENUE_KINDS = [
  'ra_bill',
  'ra_advance',
  'ra_retention',
  'toolkit_invoice',
  'milestone',
] as const;
export type RevenueKind = (typeof REVENUE_KINDS)[number];

/** §4.3: which records bill a project, one basis each (J8, D5). */
export const REVENUE_BASES = ['ra', 'toolkit', 'milestones'] as const;
export type RevenueBasis = (typeof REVENUE_BASES)[number];

export const BUDGET_STATUSES = ['draft', 'active', 'superseded'] as const;
export type BudgetStatus = (typeof BUDGET_STATUSES)[number];
export const BUDGET_SOURCES = ['schedule', 'quote', 'manual'] as const;
export type BudgetSource = (typeof BUDGET_SOURCES)[number];
export const COST_STATUSES = ['recorded', 'voided'] as const;
export type CostStatus = (typeof COST_STATUSES)[number];
export const ESTIMATE_MODES = ['computed', 'manual'] as const;
export type EstimateMode = (typeof ESTIMATE_MODES)[number];
export const FORECAST_BY = ['week', 'month'] as const;
export type ForecastBy = (typeof FORECAST_BY)[number];

/** How a row's due date is found when its source has none (§4.1, §4.3, D11). */
export const DUE_RULES = ['client', 'supplier', 'wage', 'now'] as const;
export type DueRule = (typeof DUE_RULES)[number];

/** Upper bound on any amount typed in (₹1,000 crore), as other modules bound theirs. */
export const AMOUNT_MAX = 10_000_000_000_000n;
export const DESCRIPTION_MAX = 300;
export const ITEM_CODE_MAX = 20;
export const NOTE_MAX = 500;

/**
 * One source record's cost to a project (§5). Values are before GST; `cashPaise` is with GST,
 * `paidPaise` what of it was paid. `committedPaise ≥ actualPaise` (J4).
 */
export interface CostRow {
  projectId: string;
  head: Head;
  kind: CostKind;
  id: string;
  /** The document's number or the source's words (never a person's name). */
  label: string;
  /** The day it was bought, billed or worked (YYYY-MM-DD); null when unknown. */
  on: string | null;
  committedPaise: bigint;
  actualPaise: bigint;
  /** GST on the committed and the actual value (counted as cost only with `gst_in_cost`). */
  committedGstPaise: bigint;
  actualGstPaise: bigint;
  cashPaise: bigint;
  paidPaise: bigint;
  /** The source's own due date, when it has one. */
  dueOn: string | null;
  /** Otherwise how the due date is worked out from `on`; null: never forecast. */
  dueRule: DueRule | null;
  /** §4.2: stock of an item never bought at a price; listed at nothing. */
  unpriced?: boolean | undefined;
}

/** One record of what a project billed and was paid (§4.3). */
export interface RevenueRow {
  projectId: string;
  kind: RevenueKind;
  id: string;
  label: string;
  on: string | null;
  /** Before GST; 0 for an advance or a retention release (their value is in the bills). */
  billedPaise: bigint;
  /** What is payable with GST. */
  cashPaise: bigint;
  receivedPaise: bigint;
  dueOn: string | null;
  dueRule: DueRule | null;
}

export interface DueDays {
  client: number;
  supplier: number;
  wage: number;
}

const DAY_MS = 86_400_000;

/** A calendar day `n` days after `day` (both YYYY-MM-DD). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** D11: the day a row falls due, from its own date or its rule; null when it has neither. */
export function dueOf(
  row: { dueOn: string | null; dueRule: DueRule | null; on: string | null },
  days: DueDays,
  today: string,
): string | null {
  if (row.dueOn) return row.dueOn;
  if (row.dueRule === null) return null;
  if (row.dueRule === 'now') return today;
  if (!row.on) return null;
  return addDays(row.on, days[row.dueRule]);
}

/** Half-up division of non-negative or signed bigints (rounds half away from zero). */
export function divHalfUp(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError('division by zero');
  const negative = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const q = (a * 2n + b) / (2n * b);
  return negative ? -q : q;
}

/** A share of `total` in basis points, half-up; null when the total is 0. */
export function bpsOf(part: bigint, total: bigint): number | null {
  if (total === 0n) return null;
  return Number(divHalfUp(part * 10_000n, total));
}

const sum = <T>(rows: readonly T[], pick: (row: T) => bigint) =>
  rows.reduce((s, r) => s + pick(r), 0n);

/** The row's committed and actual cost, with its GST when GST is cost (J10, D4). */
export function costOf(row: CostRow, gstInCost: boolean): { committed: bigint; actual: bigint } {
  return gstInCost
    ? {
        committed: row.committedPaise + row.committedGstPaise,
        actual: row.actualPaise + row.actualGstPaise,
      }
    : { committed: row.committedPaise, actual: row.actualPaise };
}

export interface HeadFigures {
  head: Head;
  budgetPaise: bigint;
  committedPaise: bigint;
  actualPaise: bigint;
  /** J3: budget − actual; negative is over budget. */
  variancePaise: bigint;
  /** Cash paid against the head's rows. */
  paidPaise: bigint;
  estimateToCompletePaise: bigint;
  estimateMode: EstimateMode;
  /** J6: actual + estimate to complete. */
  estimateAtCompletionPaise: bigint;
  sources: number;
}

/** D9: the computed estimate to complete: the budget left, never below what is committed. */
export function computedEstimate(budget: bigint, committed: bigint, actual: bigint): bigint {
  const left = budget - actual;
  const open = committed - actual;
  const most = left > open ? left : open;
  return most > 0n ? most : 0n;
}

/** One head's figures (J2, J3, J6). */
export function headFigures(input: {
  head: Head;
  rows: readonly CostRow[];
  budgetPaise: bigint;
  manualEstimatePaise: bigint | null;
  gstInCost: boolean;
}): HeadFigures {
  const rows = input.rows.filter((r) => r.head === input.head);
  const costs = rows.map((r) => costOf(r, input.gstInCost));
  const committed = sum(costs, (c) => c.committed);
  const actual = sum(costs, (c) => c.actual);
  const manual = input.manualEstimatePaise;
  const etc = manual ?? computedEstimate(input.budgetPaise, committed, actual);
  return {
    head: input.head,
    budgetPaise: input.budgetPaise,
    committedPaise: committed,
    actualPaise: actual,
    variancePaise: input.budgetPaise - actual,
    paidPaise: sum(rows, (r) => r.paidPaise),
    estimateToCompletePaise: etc,
    estimateMode: manual === null ? 'computed' : 'manual',
    estimateAtCompletionPaise: actual + etc,
    sources: rows.length,
  };
}

export interface BudgetLineInput {
  head: Head;
  itemCode: string | null;
  description: string;
  amountPaise: bigint;
}

/** The budget's amount per head. */
export function budgetByHead(lines: readonly Pick<BudgetLineInput, 'head' | 'amountPaise'>[]) {
  const out = new Map<Head, bigint>(HEADS.map((h) => [h, 0n]));
  for (const line of lines) out.set(line.head, (out.get(line.head) ?? 0n) + line.amountPaise);
  return out;
}

/** §4.6: why a budget draft cannot be kept; empty when it can. */
export function budgetProblems(
  input: { revenuePaise: bigint; lines: readonly BudgetLineInput[] },
  maxLines: number,
): string[] {
  const problems: string[] = [];
  if (input.revenuePaise < 0n || input.revenuePaise > AMOUNT_MAX) {
    problems.push('The revenue is out of range.');
  }
  if (input.lines.length === 0) problems.push('Add at least one line.');
  if (input.lines.length > maxLines) problems.push(`At most ${maxLines} lines.`);
  input.lines.forEach((line, i) => {
    const at = `Line ${i + 1}`;
    if (!(HEADS as readonly string[]).includes(line.head)) problems.push(`${at}: no such head.`);
    const words = line.description.trim();
    if (words.length < 1 || words.length > DESCRIPTION_MAX) {
      problems.push(`${at}: a description of 1 to ${DESCRIPTION_MAX} characters.`);
    }
    if (line.itemCode !== null && (line.itemCode.length < 1 || line.itemCode.length > 20)) {
      problems.push(`${at}: an item code of 1 to ${ITEM_CODE_MAX} characters.`);
    }
    if (line.amountPaise < 0n || line.amountPaise > AMOUNT_MAX) {
      problems.push(`${at}: the amount is out of range.`);
    }
  });
  return problems;
}

export interface RevenueFigures {
  basis: RevenueBasis;
  billedPaise: bigint;
  cashPaise: bigint;
  receivedPaise: bigint;
  /** Cash billed and not yet received. */
  outstandingPaise: bigint;
  atCompletionPaise: bigint;
}

export interface Totals {
  budgetPaise: bigint;
  committedPaise: bigint;
  actualPaise: bigint;
  variancePaise: bigint;
  paidPaise: bigint;
  estimateToCompletePaise: bigint;
  estimateAtCompletionPaise: bigint;
}

export interface Margins {
  /** J7: billed − actual. */
  toDatePaise: bigint;
  toDateBps: number | null;
  /** J7: revenue at completion − Σ estimate at completion. */
  atCompletionPaise: bigint;
  atCompletionBps: number | null;
}

export interface ProjectFigures {
  heads: HeadFigures[];
  totals: Totals;
  revenue: RevenueFigures;
  margins: Margins;
}

/** Each head, their totals, revenue and margins (J2, J3, J6, J7). */
export function projectFigures(input: {
  rows: readonly CostRow[];
  revenue: readonly RevenueRow[];
  basis: RevenueBasis;
  budget: ReadonlyMap<Head, bigint>;
  revenueAtCompletionPaise: bigint;
  estimates: ReadonlyMap<Head, bigint>;
  gstInCost: boolean;
}): ProjectFigures {
  const heads = HEADS.map((head) =>
    headFigures({
      head,
      rows: input.rows,
      budgetPaise: input.budget.get(head) ?? 0n,
      manualEstimatePaise: input.estimates.get(head) ?? null,
      gstInCost: input.gstInCost,
    }),
  );
  const total = (pick: (h: HeadFigures) => bigint) => sum(heads, pick);
  const totals: Totals = {
    budgetPaise: total((h) => h.budgetPaise),
    committedPaise: total((h) => h.committedPaise),
    actualPaise: total((h) => h.actualPaise),
    variancePaise: total((h) => h.variancePaise),
    paidPaise: total((h) => h.paidPaise),
    estimateToCompletePaise: total((h) => h.estimateToCompletePaise),
    estimateAtCompletionPaise: total((h) => h.estimateAtCompletionPaise),
  };
  const billed = sum(input.revenue, (r) => r.billedPaise);
  const cash = sum(input.revenue, (r) => r.cashPaise);
  const received = sum(input.revenue, (r) => r.receivedPaise);
  const outstanding = sum(input.revenue, (r) => outstandingOf(r.cashPaise, r.receivedPaise));
  const toDate = billed - totals.actualPaise;
  const atCompletion = input.revenueAtCompletionPaise - totals.estimateAtCompletionPaise;
  return {
    heads,
    totals,
    revenue: {
      basis: input.basis,
      billedPaise: billed,
      cashPaise: cash,
      receivedPaise: received,
      outstandingPaise: outstanding,
      atCompletionPaise: input.revenueAtCompletionPaise,
    },
    margins: {
      toDatePaise: toDate,
      toDateBps: bpsOf(toDate, billed),
      atCompletionPaise: atCompletion,
      atCompletionBps: bpsOf(atCompletion, input.revenueAtCompletionPaise),
    },
  };
}

/** What is still to come in or go out on a row: never negative (J4). */
export const outstandingOf = (cash: bigint, settled: bigint): bigint =>
  cash > settled ? cash - settled : 0n;

// ---- the cash-flow forecast (§4.5) ----

export interface Period {
  start: string;
  /** The last day of the period, inclusive. */
  end: string;
}

/** The weekday of a day, Monday 0 to Sunday 6. */
const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** `count` weeks (Monday to Sunday) or calendar months, the first the one holding `today`. */
export function periodsFrom(today: string, by: ForecastBy, count: number): Period[] {
  const out: Period[] = [];
  if (by === 'week') {
    let start = addDays(today, -weekday(today));
    for (let i = 0; i < count; i += 1) {
      out.push({ start, end: addDays(start, 6) });
      start = addDays(start, 7);
    }
    return out;
  }
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  for (let i = 0; i < count; i += 1) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const next =
      month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    out.push({ start, end: addDays(next, -1) });
    year = month === 12 ? year + 1 : year;
    month = month === 12 ? 1 : month + 1;
  }
  return out;
}

/** One amount due: in (from a client) or out (to a supplier, worker or for an overhead). */
export interface DueItem {
  direction: 'in' | 'out';
  amountPaise: bigint;
  dueOn: string | null;
}

export interface ForecastPeriod extends Period {
  inPaise: bigint;
  outPaise: bigint;
  netPaise: bigint;
  /** The running balance from zero at the start of the first period. */
  balancePaise: bigint;
  /** Of `inPaise` and `outPaise`, what was already due before today (first period only). */
  overdueInPaise: bigint;
  overdueOutPaise: bigint;
}

export interface Forecast {
  by: ForecastBy;
  periods: ForecastPeriod[];
  /** Due after the last period. */
  laterInPaise: bigint;
  laterOutPaise: bigint;
  /** With no due date yet (a retention not yet due). */
  undatedInPaise: bigint;
  undatedOutPaise: bigint;
}

/** §4.5: each item in its period; overdue in the first; later and undated apart. */
export function forecast(
  items: readonly DueItem[],
  periods: readonly Period[],
  today: string,
  by: ForecastBy,
): Forecast {
  const rows = periods.map((p) => ({
    ...p,
    inPaise: 0n,
    outPaise: 0n,
    overdueInPaise: 0n,
    overdueOutPaise: 0n,
  }));
  const out: Forecast = {
    by,
    periods: [],
    laterInPaise: 0n,
    laterOutPaise: 0n,
    undatedInPaise: 0n,
    undatedOutPaise: 0n,
  };
  for (const item of items) {
    if (item.amountPaise <= 0n) continue;
    const incoming = item.direction === 'in';
    if (item.dueOn === null) {
      if (incoming) out.undatedInPaise += item.amountPaise;
      else out.undatedOutPaise += item.amountPaise;
      continue;
    }
    const first = rows[0];
    const overdue = item.dueOn < today;
    const at = overdue
      ? first
      : (rows.find((p) => p.start <= item.dueOn! && item.dueOn! <= p.end) ??
        (first && item.dueOn < first.start ? first : undefined));
    if (!at) {
      if (incoming) out.laterInPaise += item.amountPaise;
      else out.laterOutPaise += item.amountPaise;
      continue;
    }
    if (incoming) {
      at.inPaise += item.amountPaise;
      if (overdue) at.overdueInPaise += item.amountPaise;
    } else {
      at.outPaise += item.amountPaise;
      if (overdue) at.overdueOutPaise += item.amountPaise;
    }
  }
  let balance = 0n;
  out.periods = rows.map((p) => {
    const net = p.inPaise - p.outPaise;
    balance += net;
    return { ...p, netPaise: net, balancePaise: balance };
  });
  return out;
}

/** The items a project's rows leave to come in or go out, each on its due date (§4.5). */
export function dueItems(
  rows: readonly CostRow[],
  revenue: readonly RevenueRow[],
  days: DueDays,
  today: string,
): DueItem[] {
  return [
    ...revenue.map((r) => ({
      direction: 'in' as const,
      amountPaise: outstandingOf(r.cashPaise, r.receivedPaise),
      dueOn: dueOf(r, days, today),
    })),
    ...rows
      .filter((r) => r.dueRule !== null || r.dueOn !== null)
      .map((r) => ({
        direction: 'out' as const,
        amountPaise: outstandingOf(r.cashPaise, r.paidPaise),
        dueOn: dueOf(r, days, today),
      })),
  ].filter((i) => i.amountPaise > 0n);
}

/** §4.3: the basis a project is billed on (J8, D5). */
export function revenueBasis(facts: {
  itemRate: boolean;
  escrow: boolean;
  toolkitInvoices: number;
}): RevenueBasis {
  if (facts.itemRate) return 'ra';
  if (!facts.escrow && facts.toolkitInvoices > 0) return 'toolkit';
  return 'milestones';
}

/** J8: only the rows of the project's basis count as its revenue. */
export function revenueOfBasis(rows: readonly RevenueRow[], basis: RevenueBasis): RevenueRow[] {
  const kinds: Record<RevenueBasis, readonly RevenueKind[]> = {
    ra: ['ra_bill', 'ra_advance', 'ra_retention'],
    toolkit: ['toolkit_invoice'],
    milestones: ['milestone'],
  };
  return rows.filter((r) => kinds[basis].includes(r.kind));
}

/** Rupees as typed (up to two decimals) to paise; null when it is not an amount. */
export function rupeesToPaise(value: string): bigint | null {
  const m = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}
