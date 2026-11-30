// A business's budgets (docs/design/purchasing.md §10; plan TD-14): the pure rules of a
// budget for one site (a procurement context) and, optionally, one catalogue category under it;
// which purchase lines it covers; what each stage of a purchase counts against it (requested,
// approved, committed, received), so no stage is summed twice; what is left; and the states of a
// request to overspend it. Amounts are whole paise, as bigint; what a line is worth depends on the
// business's basis (Q20: its goods before GST, with its share of freight and approved extras, or
// all of that with GST). Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';
import { closedCredited } from './return-rules';

/**
 * Q20 (owner, 2026-11-13: each business's choice): what a budget counts of a line. `goods`: its
 * goods before GST, net of the seller's and the tier's discounts (TD-05's approvals' basis);
 * `delivered`: with its share of its order's freight (carriage and unloading, TD-09's frozen
 * figures) and approved extras, before GST; `delivered_with_gst`: all of that with GST and levies,
 * for a business that cannot claim input tax credit.
 */
export const BUDGET_BASES = ['goods', 'delivered', 'delivered_with_gst'] as const;
export type BudgetBasis = (typeof BUDGET_BASES)[number];

/** GST at a rate in basis points, half up to the paisa (as TD-09's unloading is taxed). */
export const gstOn = (amountPaise: bigint, rateBps: number): bigint =>
  amountPaise <= 0n || rateBps <= 0 ? 0n : (amountPaise * BigInt(rateBps) + 5_000n) / 10_000n;

export const BUDGET_STATUSES = ['open', 'closed'] as const;
export type BudgetStatus = (typeof BUDGET_STATUSES)[number];

/**
 * What a commitment line was written for: a request for approval, a placed seller order, or an
 * order issued to a supplier outside the platform (FG-23, off-platform-purchases.md O-B1).
 */
export const COMMITMENT_SOURCES = ['approval', 'order', 'outside'] as const;
export type CommitmentSource = (typeof COMMITMENT_SOURCES)[number];

export const OVERSPEND_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
  'stale',
] as const;
export type OverspendStatus = (typeof OVERSPEND_STATUSES)[number];

/**
 * B6: asked (`pending`), then approved or rejected by a member with the authority under TD-05's
 * policy; withdrawn by the one who asked or an owner; `stale` when the budget it was asked on was
 * revised or closed while it waited.
 */
export const BUDGET_OVERSPEND = stateMachine<OverspendStatus>('budget_overspend', {
  pending: ['approved', 'rejected', 'withdrawn', 'stale'],
  approved: [],
  rejected: [],
  withdrawn: [],
  stale: [],
});

/** `commerce.budgets.enforce`' default: a purchase over a budget is refused. */
export const BUDGETS_ENFORCED = true;
/** `commerce.budgets.max_open_per_site`' default: open budgets one site keeps at once. */
export const BUDGETS_PER_SITE = 50;
export const BUDGETS_PER_SITE_CEILING = 500;
/** `commerce.budgets.max_waiting_overspends`' default: overspend requests a business has waiting. */
export const OVERSPENDS_WAITING = 20;
export const OVERSPENDS_WAITING_CEILING = 500;
/** `commerce.budgets.changes_per_hour`' default: one person's budget writes an hour. */
export const BUDGET_CHANGES_DEFAULT = 60;
export const MAX_BUDGET_NOTE = 300;
export const MIN_OVERSPEND_REASON = 3;
/** Whole paise as digits, at most 16 of them (the routes' and the database's bound). */
export const BUDGET_PAISE = /^(0|[1-9][0-9]{0,15})$/;

/** Seller order states in which nothing more will be delivered: what was not received is free. */
export const ENDED_ORDER_STATES: readonly string[] = ['cancelled', 'refunding', 'refunded'];
/** Approval states that count against a budget while in time: waiting, and agreed but unplaced. */
const REQUESTED = 'pending';
const APPROVED = 'approved';

/** What a budget covers: a site of the business, and one category (with those below it) or all. */
export interface BudgetScope {
  contextId: string;
  /** Null: everything bought for the site. */
  categoryId: string | null;
}

/** B2: whether a line bought for a site, in this category path (nearest first), is the budget's. */
export const budgetCovers = (
  scope: BudgetScope,
  line: { contextId: string | null; categoryPath: readonly string[] },
): boolean =>
  line.contextId === scope.contextId &&
  (scope.categoryId === null || line.categoryPath.includes(scope.categoryId));

/** One line of a commitment as it is kept: written once, its state read from its source. */
export interface CommitmentLine {
  source: CommitmentSource;
  sourceId: string;
  lineNo: number;
  contextId: string;
  categoryPath: readonly string[];
  quantity: number;
  /** Its goods before GST, net of the seller's and the tier's discounts. */
  amountPaise: bigint;
  /** GST and levies on its goods: the order line's own; a request's at each product's rate. */
  taxPaise: bigint;
  /** Its share of its order's freight and approved extras, before GST; none for a request. */
  chargesPaise: bigint;
  /** The GST on that share. */
  chargesTaxPaise: bigint;
  /** Its source's state now: the approval's, or the seller order's. */
  sourceStatus: string;
  /** An approval's end; null for an order. */
  expiresAt: Date | null;
  /** When it was written: a request's asking, so held requests hold in the order asked (Q21). */
  createdAt: Date;
}

/** Q20: what a line is worth on a basis. */
export function lineValue(
  line: Pick<CommitmentLine, 'amountPaise' | 'taxPaise' | 'chargesPaise' | 'chargesTaxPaise'>,
  basis: BudgetBasis,
): bigint {
  if (basis === 'goods') return line.amountPaise;
  if (basis === 'delivered') return line.amountPaise + line.chargesPaise;
  return line.amountPaise + line.chargesPaise + line.taxPaise + line.chargesTaxPaise;
}

/** Q20: of what a line is worth on a basis, its share of the order's charges (and their GST). */
export function lineCharges(
  line: Pick<CommitmentLine, 'chargesPaise' | 'chargesTaxPaise'>,
  basis: BudgetBasis,
): bigint {
  if (basis === 'goods') return 0n;
  if (basis === 'delivered') return line.chargesPaise;
  return line.chargesPaise + line.chargesTaxPaise;
}

/**
 * Q20: an order's charges spread over its lines in proportion to their goods (equally when the
 * goods come to nothing), each share rounded down to the paisa and the rest given to the last
 * line, so the shares always add up to the whole and a category's budget takes its own part.
 */
export function spreadCharges(
  lines: readonly { lineNo: number; amountPaise: bigint }[],
  totalPaise: bigint,
): Map<number, bigint> {
  const sorted = [...lines].sort((x, y) => x.lineNo - y.lineNo);
  const out = new Map<number, bigint>(sorted.map((l) => [l.lineNo, 0n]));
  if (sorted.length === 0 || totalPaise <= 0n) return out;
  const goods = sorted.reduce((sum, l) => sum + l.amountPaise, 0n);
  const whole = goods > 0n ? goods : BigInt(sorted.length);
  let given = 0n;
  for (const [i, line] of sorted.entries()) {
    const weight = goods > 0n ? line.amountPaise : 1n;
    const share = i === sorted.length - 1 ? totalPaise - given : (totalPaise * weight) / whole;
    out.set(line.lineNo, share);
    given += share;
  }
  return out;
}

/** An order's charges as budgets read them (TD-09): its frozen freight and its approved extras. */
export interface OrderCharges {
  /** Carriage and unloading before GST, and their GST, as frozen when it was placed. */
  freightPaise: bigint;
  freightGstPaise: bigint;
  /** Extras the buyer approved, before GST, and their GST. */
  extrasPaise: bigint;
  extrasGstPaise: bigint;
}

/** Each order line with its share of its order's charges; a request's lines are as they are. */
export function chargedLines(
  lines: readonly CommitmentLine[],
  charges: ReadonlyMap<string, OrderCharges>,
): CommitmentLine[] {
  const byOrder = new Map<string, CommitmentLine[]>();
  for (const line of lines) {
    // A seller order's lines and an outside order's (FG-23) share their order's charges.
    if (line.source === 'approval') continue;
    byOrder.set(line.sourceId, [...(byOrder.get(line.sourceId) ?? []), line]);
  }
  const shares = new Map<string, { net: Map<number, bigint>; tax: Map<number, bigint> }>();
  for (const [orderId, own] of byOrder) {
    const c = charges.get(orderId);
    if (!c) continue;
    shares.set(orderId, {
      net: spreadCharges(own, c.freightPaise + c.extrasPaise),
      tax: spreadCharges(own, c.freightGstPaise + c.extrasGstPaise),
    });
  }
  return lines.map((line) => {
    const share = line.source !== 'approval' ? shares.get(line.sourceId) : undefined;
    if (!share) return line;
    return {
      ...line,
      chargesPaise: share.net.get(line.lineNo) ?? 0n,
      chargesTaxPaise: share.tax.get(line.lineNo) ?? 0n,
    };
  });
}

/** Q21 held: whether a request was asked before another (ties by id), so it holds first. */
export const askedBefore = (
  line: Pick<CommitmentLine, 'createdAt' | 'sourceId'>,
  mine: Pick<CommitmentLine, 'createdAt' | 'sourceId'>,
): boolean =>
  line.createdAt.getTime() < mine.createdAt.getTime() ||
  (line.createdAt.getTime() === mine.createdAt.getTime() && line.sourceId < mine.sourceId);

/**
 * B4: a line's value received, from the units accepted at the site (TD-10's receipts, through the
 * port): its amount in proportion, rounded down to the paisa, never more than the line; all of it
 * once every unit is accepted.
 */
export function receivedValue(amountPaise: bigint, quantity: number, accepted: number): bigint {
  if (quantity <= 0 || accepted <= 0) return 0n;
  if (accepted >= quantity) return amountPaise;
  return (amountPaise * BigInt(Math.floor(accepted))) / BigInt(quantity);
}

/** B3: what the lines a budget covers count against it now, stage by stage. */
export interface BudgetUsage {
  /** Waiting for approval: shown, never subtracted (a request holds nothing). */
  requestedPaise: bigint;
  /** Approved and not yet placed: held against what is left, so two approvals never share it. */
  approvedPaise: bigint;
  /** Placed: every live seller order's lines, and what an ended one delivered. */
  committedPaise: bigint;
  /** Of the committed, what was accepted at the site (TD-10); never added to it again. */
  receivedPaise: bigint;
  /**
   * FG-23 (off-platform-purchases.md O-B1): actuals, what confirmed invoices of outside orders
   * bill less their credit notes, beside committed and received (never added to them).
   */
  invoicedPaise: bigint;
}

export const NO_BUDGET_USAGE: BudgetUsage = {
  requestedPaise: 0n,
  approvedPaise: 0n,
  committedPaise: 0n,
  receivedPaise: 0n,
  invoicedPaise: 0n,
};

/** O-B1: what a line's confirmed invoices bill, less their credit notes, as budgets value it. */
export interface LineInvoiced {
  /** The goods before GST. */
  amountPaise: bigint;
  taxPaise: bigint;
  /** Its share of the invoices' freight, and that freight's GST. */
  chargesPaise: bigint;
  chargesTaxPaise: bigint;
}

/** B4: what TD-10's receipts say of an order line: units accepted, and units never to be sent. */
export interface LineReceipt {
  /** Accepted at receipt and released from inspection, by each receipt's current version. */
  accepted: number;
  /** The seller closed the rest (goods-receiving.md R2): these units will not come. */
  notShipped: number;
  /**
   * TD-11 (returns.md R8): units a refunded return or claim gave back (no longer received or
   * committed), and units a refunded shortfall credit paid back (beyond those closed unsent).
   */
  returned?: number;
  credited?: number;
  /** Short at receipt, and of the credited units those of the sweep's closed-rest credit. */
  short?: number;
  closedRestCredited?: number;
}

/**
 * B7 with returns.md R4: the seller orders among these lines of which nothing is kept, every
 * line's units refunded by returns, credits and claims (R8's `returned` and `credited`), as R4's
 * `keepsNothing` decides when the freight is refunded. Read from every line of each order: a
 * budget covering some of them is told from the whole order.
 */
export function ordersKeepingNothing(
  lines: readonly CommitmentLine[],
  received: ReadonlyMap<string, LineReceipt>,
): Set<string> {
  const keeps = new Map<string, boolean>();
  for (const line of lines) {
    if (line.source !== 'order') continue;
    const receipt = received.get(`${line.sourceId}:${line.lineNo}`);
    const back = Math.max(0, receipt?.returned ?? 0) + Math.max(0, receipt?.credited ?? 0);
    keeps.set(line.sourceId, (keeps.get(line.sourceId) ?? false) || back < line.quantity);
  }
  return new Set([...keeps].filter(([, kept]) => !kept).map(([orderId]) => orderId));
}

/**
 * B7: what a line's charges add beyond following its goods' units. A return or credit gives back
 * its units' goods (and their GST), but not the freight they travelled with (returns.md R4: the
 * freight is refunded only with the part after which nothing is kept), so while the order keeps
 * anything the line's charges stay counted for those units. A closed rest (TD-10) is not among
 * them: its charges leave with its units, as B4 counts it.
 */
function keptCharges(
  charges: bigint,
  quantity: number,
  units: { coming: number; chargedUnits: number; got: number; gotCharged: number },
): { committed: bigint; received: bigint } {
  const above = (a: bigint, b: bigint) => (a > b ? a - b : 0n);
  return {
    committed: above(
      receivedValue(charges, quantity, units.chargedUnits),
      receivedValue(charges, quantity, units.coming),
    ),
    received: above(
      receivedValue(charges, quantity, units.gotCharged),
      receivedValue(charges, quantity, units.got),
    ),
  };
}

/**
 * B3: each line counted at one stage only. A request waiting is requested; approved and in time,
 * approved; anything else of an approval (rejected, withdrawn, stale, expired, or `used` by the
 * checkout whose order now counts) nothing. A live order's line is committed less what its
 * seller closed and will not send (in proportion, rounded down as B4); an ended one's (cancelled
 * before payment, refunded) only what was received: cancellation releases just the open part.
 * Received is never more than committed. `received` gives each `sourceId:lineNo`'s receipt;
 * `asApproved` counts one waiting request as approved (the decision being made). Each line is
 * worth what the basis counts of it (Q20). Its goods and their GST follow its units; its charges
 * follow them too, except that what returns and credits gave back keeps its charges while the
 * order keeps anything (B7, returns.md R4). `keptNothing` names the orders of which nothing is
 * kept: by default from these lines, so a caller passing some of an order's lines (a budget's
 * scope) passes it from all of them (`ordersKeepingNothing`).
 */
export function budgetUsageOf(
  lines: readonly CommitmentLine[],
  now: Date,
  received: ReadonlyMap<string, LineReceipt> = new Map(),
  asApproved?: string,
  basis: BudgetBasis = 'goods',
  keptNothing: ReadonlySet<string> = ordersKeepingNothing(lines, received),
  invoiced: ReadonlyMap<string, LineInvoiced> = new Map(),
): BudgetUsage {
  let requestedPaise = 0n;
  let approvedPaise = 0n;
  let committedPaise = 0n;
  let receivedPaise = 0n;
  let invoicedPaise = 0n;
  for (const line of lines) {
    const worth = lineValue(line, basis);
    const billed = invoiced.get(`${line.sourceId}:${line.lineNo}`);
    if (billed && line.source !== 'approval') invoicedPaise += lineValue(billed, basis);
    if (line.source === 'approval') {
      const inTime = line.expiresAt !== null && line.expiresAt.getTime() > now.getTime();
      if (!inTime) continue;
      const status = line.sourceId === asApproved ? APPROVED : line.sourceStatus;
      if (status === REQUESTED) requestedPaise += worth;
      else if (status === APPROVED) approvedPaise += worth;
      continue;
    }
    const receipt = received.get(`${line.sourceId}:${line.lineNo}`);
    // TD-11 (R8): what a return took back or a credit paid back is no longer committed, and what
    // came back is no longer received; a credit counts only beyond the units of the closed rest
    // it credited (review L2: those closed unsent already left the commitment).
    const notShipped = Math.max(0, receipt?.notShipped ?? 0);
    const returned = Math.max(0, receipt?.returned ?? 0);
    const credited = Math.max(0, receipt?.credited ?? 0);
    const ofClosed = closedCredited({
      notShipped,
      short: receipt?.short ?? 0,
      credited,
      closedRestCredited: receipt?.closedRestCredited ?? 0,
    });
    const shortCredited = credited - ofClosed;
    const gone = notShipped + returned + shortCredited;
    const coming = line.quantity - Math.min(line.quantity, gone);
    const accepted = Math.max(0, receipt?.accepted ?? 0);
    // Charges leave only with the closed rest; those of returned and credited units stay,
    // received once their goods came or their credit said none will.
    const chargedUnits = line.quantity - Math.min(line.quantity, notShipped);
    const kept =
      returned + shortCredited > 0 && !keptNothing.has(line.sourceId)
        ? keptCharges(lineCharges(line, basis), line.quantity, {
            coming,
            chargedUnits,
            got: Math.max(0, accepted - returned),
            gotCharged: Math.min(chargedUnits, accepted + shortCredited),
          })
        : { committed: 0n, received: 0n };
    const live = receivedValue(worth, line.quantity, coming) + kept.committed;
    const got =
      receivedValue(worth, line.quantity, Math.max(0, accepted - returned)) + kept.received;
    const value = got < live ? got : live;
    receivedPaise += value;
    committedPaise += ENDED_ORDER_STATES.includes(line.sourceStatus) ? value : live;
  }
  return { requestedPaise, approvedPaise, committedPaise, receivedPaise, invoicedPaise };
}

/** B5: a budget's figures: its amount, overspends authorized on it, and what is left. */
export interface BudgetStanding extends BudgetUsage {
  amountPaise: bigint;
  /** Authorized on its version for anything bought (Q22 `version`), or for the purchase checked. */
  overspendPaise: bigint;
  /** Authorized on its version for named requests only (Q22 `request`): never in the ceiling. */
  namedOverspendPaise: bigint;
  /** The amount and the overspends that apply. */
  ceilingPaise: bigint;
  /** Committed, not yet received. */
  openPaise: bigint;
  /**
   * What is left to approve or place: the ceiling less approved and committed, and less what
   * waits for approval when waiting requests hold budget (Q21 `held`); may be negative.
   */
  availablePaise: bigint;
  /** What would be left were every waiting request approved: below nothing, the approver is warned. */
  afterWaitingPaise: bigint;
}

export function budgetStandingOf(
  amounts: { amountPaise: bigint; overspendPaise: bigint; namedOverspendPaise?: bigint },
  usage: BudgetUsage,
  waitingHeld = false,
): BudgetStanding {
  const ceilingPaise = amounts.amountPaise + amounts.overspendPaise;
  const held = usage.approvedPaise + usage.committedPaise;
  const availablePaise = ceilingPaise - held - (waitingHeld ? usage.requestedPaise : 0n);
  return {
    amountPaise: amounts.amountPaise,
    overspendPaise: amounts.overspendPaise,
    namedOverspendPaise: amounts.namedOverspendPaise ?? 0n,
    ...usage,
    ceilingPaise,
    openPaise: usage.committedPaise - usage.receivedPaise,
    availablePaise,
    afterWaitingPaise: waitingHeld ? availablePaise : availablePaise - usage.requestedPaise,
  };
}

/** The part of a placement a budget would take, and whether it fits what is left. */
export interface BudgetBreach {
  budgetId: string;
  contextId: string;
  categoryId: string | null;
  /** What this purchase adds to it. */
  chargePaise: bigint;
  /** What is left with this purchase counted; negative when over. */
  availablePaise: bigint;
}

/**
 * B5: the budgets a purchase goes over: each whose figures, with the purchase counted, leave less
 * than nothing, among those the purchase adds something to. A budget already over takes nothing
 * more, however small.
 */
export const budgetBreaches = (standings: readonly BudgetBreach[]): BudgetBreach[] =>
  standings.filter((s) => s.chargePaise > 0n && s.availablePaise < 0n);

/** What is wrong with an amount a member typed for a budget or an overspend, in words. */
export function budgetAmountProblem(paise: string, positive: boolean): string | null {
  if (!BUDGET_PAISE.test(paise)) return 'an amount is whole paise';
  if (positive && BigInt(paise) === 0n) return 'an overspend is more than nothing';
  return null;
}
