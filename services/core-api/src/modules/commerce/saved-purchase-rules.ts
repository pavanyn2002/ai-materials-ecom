// A business's saved purchases' pure rules (docs/design/purchasing.md §7, P5 to P9; plan
// TD-04): the states a purchase moves through from its preparer to one who places it, a
// revision's lines, what changed between two revisions, how a line stands at the site now (the
// offer it would take, or why none; whether its price moved since it was saved), and whether a
// BOQ row a line carries can still go with it. No I/O: the service, routes and tests share them.
import { stateMachine } from '@platform/kernel';
import type { BoqRow } from './boq-rules';
import { heldBack, type BoqLineSource, type RowProgress } from './boq-source-rules';
import type { BuyBox, BuyBoxCandidate, ExclusionReason, Ranked } from './offer-rules';

export const SAVED_PURCHASE_STATUSES = [
  'saved',
  'handed',
  'returned',
  'taken',
  'withdrawn',
] as const;
export type SavedPurchaseStatus = (typeof SAVED_PURCHASE_STATUSES)[number];

/**
 * P7: saved by its preparer, handed to those who place the business's purchases, then taken into
 * a placer's cart or returned with a note; a new revision brings it back to `saved` (a handoff
 * stands for one revision only). Taken and withdrawn are the end.
 */
export const SAVED_PURCHASE = stateMachine<SavedPurchaseStatus>('saved_purchase', {
  saved: ['saved', 'handed', 'withdrawn'],
  handed: ['saved', 'taken', 'returned', 'withdrawn'],
  returned: ['saved', 'withdrawn'],
  taken: [],
  withdrawn: [],
});

/** Those a business still works on: they count against `commerce.purchases.max_live`. */
export const LIVE_SAVED_PURCHASES = ['saved', 'handed', 'returned'] as const;

export const SAVED_PURCHASE_ORIGINS = ['cart', 'reorder'] as const;
export type SavedPurchaseOrigin = (typeof SAVED_PURCHASE_ORIGINS)[number];

/** P7: saved purchases a business keeps live at once; `commerce.purchases.max_live` moves it. */
export const MAX_LIVE_SAVED_PURCHASES = 50;
/** P7: lines one saved purchase holds; `commerce.purchases.max_lines` moves it. */
export const MAX_SAVED_PURCHASE_LINES = 50;
/** The database's bound on a revision's lines; the setting moves within it. */
export const SAVED_PURCHASE_LINES_CEILING = 200;
/**
 * `commerce.purchases.reads_per_hour`' default: one person's reads, saves and takes of saved
 * purchases an hour; each weighs a buy box per line (P8).
 */
export const SAVED_PURCHASE_READS_DEFAULT = 300;
export const MAX_SAVED_PURCHASE_NAME = 80;
/** A preparer's note with a revision, and a placer's reason for returning one. */
export const MAX_SAVED_PURCHASE_NOTE = 300;

/** One line of a revision: what to buy, never a price to pay (P8). */
export interface SavedLine {
  variantId: string;
  quantity: number;
  /** The seller's offer the preparer chose; null: whichever wins at the site when taken. */
  offerId: string | null;
  /**
   * Per unit before GST at the site when the revision was saved (string paise), only to show
   * whether the price moved since; null when nothing was offered there then. Never charged.
   */
  unitPaise: string | null;
  /** The business's BOQ rows the line carries (boq.md B8); units above their sum carry none. */
  sources: BoqLineSource[];
}

/** A revision's line before its price at the site is read. */
export type SavedLineDraft = Omit<SavedLine, 'unitPaise'>;

const sourceUnits = (sources: readonly BoqLineSource[]) =>
  sources.reduce((sum, s) => sum + s.quantity, 0);

/** A cart line as a revision reads it, with the BOQ rows it carries. */
export interface CartLineRead {
  variantId: string;
  offerId: string;
  quantity: number;
  sources: readonly BoqLineSource[];
}

/**
 * P7: the preparer's cart as a revision's lines, in the cart's order. Only rows of the business's
 * own BOQs stay as sources (`ownBoqIds`): a row of the preparer's personal BOQ, or another
 * business's, leaves its units on the line without a source.
 */
export function linesOfCart(
  cart: readonly CartLineRead[],
  ownBoqIds: ReadonlySet<string>,
): SavedLineDraft[] {
  return cart.map((line) => ({
    variantId: line.variantId,
    quantity: line.quantity,
    offerId: line.offerId,
    sources: line.sources
      .filter((s) => ownBoqIds.has(s.boqId))
      .map((s) => ({ boqId: s.boqId, rowNo: s.rowNo, quantity: s.quantity })),
  }));
}

/** An order line as a reorder reads it: what was bought, never what it cost (P8). */
export interface OrderedLineRead {
  variantId: string;
  priceItemId: string;
  quantity: number;
  sample?: true | undefined;
}

/**
 * P8: a paid checkout's goods as a new purchase's lines: one line per product with its units
 * together, the seller first bought from as the preference; samples left out; no BOQ row (the
 * old site's rows were bought) and no price.
 */
export function linesOfOrders(ordered: readonly OrderedLineRead[]): SavedLineDraft[] {
  const byVariant = new Map<string, SavedLineDraft>();
  for (const line of ordered) {
    if (line.sample) continue;
    const kept = byVariant.get(line.variantId);
    if (kept) kept.quantity += line.quantity;
    else {
      byVariant.set(line.variantId, {
        variantId: line.variantId,
        quantity: line.quantity,
        offerId: line.priceItemId,
        sources: [],
      });
    }
  }
  return [...byVariant.values()];
}

export const LINE_CHANGES = ['added', 'removed', 'quantity', 'seller'] as const;
export type LineChangeKind = (typeof LINE_CHANGES)[number];

/** One edit between two revisions, for the placer to see (P7). */
export interface LineChange {
  variantId: string;
  change: LineChangeKind;
  /** The units before and after; null where the line was not there. */
  from: number | null;
  to: number | null;
}

/**
 * P7: what the preparer changed from one revision to the next: lines added, removed, with other
 * units, or from another seller; in the new revision's order, the removed ones last. Nothing for
 * a first revision.
 */
export function changesBetween(
  before: readonly SavedLine[] | null,
  after: readonly SavedLine[],
): LineChange[] {
  if (before === null) return [];
  const was = new Map(before.map((l) => [l.variantId, l]));
  const now = new Set(after.map((l) => l.variantId));
  const changes: LineChange[] = [];
  for (const line of after) {
    const old = was.get(line.variantId);
    const { variantId, quantity } = line;
    if (!old) {
      changes.push({ variantId, change: 'added', from: null, to: quantity });
      continue;
    }
    if (old.quantity !== quantity) {
      changes.push({ variantId, change: 'quantity', from: old.quantity, to: quantity });
    }
    if (old.offerId !== line.offerId) {
      changes.push({ variantId, change: 'seller', from: old.quantity, to: quantity });
    }
  }
  for (const line of before) {
    if (now.has(line.variantId)) continue;
    changes.push({ variantId: line.variantId, change: 'removed', from: line.quantity, to: null });
  }
  return changes;
}

/** Why a line cannot be bought at the site now: the buy box's reasons, or nothing offered. */
export type SavedLineProblem = ExclusionReason | 'not_offered';

export const PRICE_CHANGES = ['same', 'up', 'down'] as const;
export type PriceChange = (typeof PRICE_CHANGES)[number];

/** P8: whether a line's price moved since it was saved; null when either is not known. */
export function priceChangeOf(saved: string | null, now: bigint | null): PriceChange | null {
  if (saved === null || now === null) return null;
  const was = BigInt(saved);
  if (now === was) return 'same';
  return now > was ? 'up' : 'down';
}

/** How a line stands at the site now. */
export interface LineStanding<T extends BuyBoxCandidate> {
  /** The offer the line would take: the seller chosen while it can serve, else the winner. */
  offer: Ranked<T> | null;
  /** The seller chosen cannot serve the site now, so another's offer stands in. */
  sellerChanged: boolean;
  /** Why nothing can be bought; null when an offer stands. */
  problem: SavedLineProblem | null;
  priceChange: PriceChange | null;
}

/**
 * P8: a line against the site's offers now (the buy box asked for its units there): the seller
 * the preparer chose keeps the line while its offer can serve; otherwise the winner takes it and
 * the change is said. With no offer able to serve, the reason is the chosen seller's first one,
 * else the first of any offer there, else `not_offered` (no one sells it there at all).
 */
export function standingOf<T extends BuyBoxCandidate>(
  line: Pick<SavedLine, 'offerId' | 'unitPaise'>,
  box: BuyBox<T>,
): LineStanding<T> {
  const able = box.winner ? [box.winner, ...box.others] : [];
  const chosen = line.offerId === null ? undefined : able.find((o) => o.offerId === line.offerId);
  const offer = chosen ?? box.winner;
  if (offer) {
    return {
      offer,
      sellerChanged: line.offerId !== null && offer.offerId !== line.offerId,
      problem: null,
      priceChange: priceChangeOf(line.unitPaise, offer.pricePaise),
    };
  }
  const refused =
    box.excluded.find((e) => e.offer.offerId === line.offerId) ?? box.excluded[0] ?? null;
  return {
    offer: null,
    sellerChanged: false,
    problem: refused?.reasons[0] ?? 'not_offered',
    priceChange: null,
  };
}

/** Why a BOQ row a line carries cannot go with it (P9). */
export const ROW_PROBLEMS = [
  'boq_gone',
  'row_changed',
  'ordered',
  'in_rfq',
  'in_other_cart',
] as const;
export type RowProblem = (typeof ROW_PROBLEMS)[number];

/** A BOQ row as it is now, for a saved line's source. */
export interface RowNow {
  /** The row in a BOQ the business still keeps; undefined when the BOQ or the row is gone. */
  row: BoqRow | undefined;
  progress: RowProgress | undefined;
  /** Whose cart line carries it now; null when none does. */
  heldBy: string | null;
  /** A checkout of the business that waits for payment froze it into an order line. */
  paying?: boolean | undefined;
}

/**
 * P9: whether a row saved with a line still goes with it: its BOQ kept by the business, the row
 * still matched to the line's product for the same units and not held back for review, not bought
 * already or asked for in a live RFQ, and on no cart but one of `mayHold` (the preparer's, whose
 * cart it leaves, and the taker's own). A row in a checkout that waits for payment stays on the
 * cart that is buying it (`in_other_cart`), whoever's it is: moved, it would be bought twice.
 */
export function rowProblemOf(
  source: BoqLineSource,
  variantId: string,
  now: RowNow,
  mayHold: ReadonlySet<string>,
): RowProblem | null {
  const { row } = now;
  if (!row) return 'boq_gone';
  const same =
    row.match.status === 'matched' &&
    row.match.variantId === variantId &&
    row.cartQuantity === source.quantity &&
    heldBack(row) === null;
  if (!same) return 'row_changed';
  if (now.paying) return 'in_other_cart';
  if (now.heldBy !== null) return mayHold.has(now.heldBy) ? null : 'in_other_cart';
  if (now.progress === 'ordered') return 'ordered';
  if (now.progress === 'in_rfq') return 'in_rfq';
  return null;
}

export const sourceKey = (s: Pick<BoqLineSource, 'boqId' | 'rowNo'>) => `${s.boqId}:${s.rowNo}`;

/** What a line brings when taken: its units less the rows that cannot come, and those that do. */
export interface LineTake {
  quantity: number;
  rows: BoqLineSource[];
  left: { boqId: string; rowNo: number; code: RowProblem }[];
}

/**
 * P9: a line's units when taken: each row that cannot come takes its units out of the line (it
 * is bought, asked for or carted elsewhere), so nothing is bought twice; the preparer's own units
 * above the rows' sum stay. A line left with no units is not taken.
 */
export function takeOf(line: SavedLine, problems: ReadonlyMap<string, RowProblem>): LineTake {
  const rows: BoqLineSource[] = [];
  const left: LineTake['left'] = [];
  for (const source of line.sources) {
    const code = problems.get(sourceKey(source));
    if (code) left.push({ boqId: source.boqId, rowNo: source.rowNo, code });
    else rows.push(source);
  }
  const own = Math.max(0, line.quantity - sourceUnits(line.sources));
  return { quantity: own + sourceUnits(rows), rows, left };
}

export type PurchaseRefusal = 'buyer_org_required' | 'place_not_allowed';

/**
 * P5, P6: a cart that carries rows of a business's BOQs, or is delivered to a business's site, is
 * bought for that one business, by a member who may place its purchases. A person's own cart
 * (no such row, no site) is theirs to buy as before, for themselves or a business they belong to.
 */
export function purchaseRefusal(purchase: {
  /** The businesses that own the BOQs the cart's lines carry. */
  boqOrgIds: readonly string[];
  /** The business the cart is bought for; null for the customer themselves. */
  buyerOrgId: string | null;
  /** The checkout delivers to a site of the business. */
  forSite: boolean;
  /** The businesses whose purchases the session may place. */
  placeOrgIds: readonly string[];
}): PurchaseRefusal | null {
  const { boqOrgIds, buyerOrgId, forSite, placeOrgIds } = purchase;
  if (boqOrgIds.length === 0 && !forSite) return null;
  if (buyerOrgId === null || boqOrgIds.some((orgId) => orgId !== buyerOrgId)) {
    return 'buyer_org_required';
  }
  return placeOrgIds.includes(buyerOrgId) ? null : 'place_not_allowed';
}
