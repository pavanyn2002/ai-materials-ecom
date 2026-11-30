// Supplier price levels (docs/design/price-levels.md; TD-28), pure: a seller's ladder of
// slabs for one product or one brand checked (L1); the slab that applies to a line's quantity and
// the buyer's spend with the seller (L2); a product's ladder before its brand's (L3); one price per
// line, the larger of the level and the buyer's trade price and never both (L4); and the next level
// by quantity with what reaching it saves, with GST (L7).
import { priceGoodsLine, type LevyCharge } from '../pricing';

export const LADDER_SCOPES = ['product', 'brand'] as const;
export type LadderScope = (typeof LADDER_SCOPES)[number];

/** Why a line costs what it does (L4), as the cart and the order line explain it. */
export const PRICE_BASIS_KINDS = [
  'list',
  'trade_tier',
  'b2b_list',
  'price_level',
  'agreed',
  'sample',
] as const;
export type PriceBasisKind = (typeof PRICE_BASIS_KINDS)[number];
/** The kinds a frozen order line keeps: those that discount the offer's price. */
export const FROZEN_BASIS_KINDS = ['trade_tier', 'b2b_list', 'price_level'] as const;
export type FrozenBasisKind = (typeof FROZEN_BASIS_KINDS)[number];

/** The most slabs a ladder may have, whatever the setting says. */
export const SLABS_CEILING = 20;
/** The largest discount a slab may give, whatever the setting says (B2B lists' ceiling). */
export const DISCOUNT_CEILING_BPS = 9000;
export const MAX_SLAB_NAME = 40;
export const MAX_MIN_QUANTITY = 1_000_000;
/** ₹100 crore, in paise. */
export const MAX_MIN_SPEND_PAISE = 10_000_000_000_000n;
export const MAX_BRAND_NAME = 80;

export interface Slab {
  name: string;
  /** The line's quantity from which it applies, in the offer's unit. */
  minQuantity: number;
  /** The buyer's spend with the seller in the window (L5) from which it applies; 0 for any. */
  minSpendPaise: bigint;
  discountBps: number;
}

export interface LadderLike {
  id: string;
  scope: LadderScope;
  slabs: readonly Slab[];
}

export type SlabProblemCode =
  'name' | 'min_quantity' | 'min_spend' | 'discount' | 'repeated' | 'count';
/** A problem with one slab (its place from 1), or with the ladder as a whole (`slab` null). */
export interface SlabProblem {
  slab: number | null;
  problem: SlabProblemCode;
}

/** Q11: a brand as products name it, without case or extra spaces. */
export const brandKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** L1: every problem with a ladder's slabs, in order; none when it may be saved. */
export function slabProblems(
  slabs: readonly Slab[],
  limits: { maxSlabs: number; maxDiscountBps: number },
): SlabProblem[] {
  const maxSlabs = Math.min(limits.maxSlabs, SLABS_CEILING);
  if (slabs.length === 0 || slabs.length > maxSlabs) return [{ slab: null, problem: 'count' }];
  const maxBps = Math.min(limits.maxDiscountBps, DISCOUNT_CEILING_BPS);
  const seen = new Set<string>();
  const problems: SlabProblem[] = [];
  slabs.forEach((s, i) => {
    const at = i + 1;
    const name = s.name.trim();
    if (name.length === 0 || name.length > MAX_SLAB_NAME) {
      problems.push({ slab: at, problem: 'name' });
    } else if (
      !Number.isSafeInteger(s.minQuantity) ||
      s.minQuantity < 1 ||
      s.minQuantity > MAX_MIN_QUANTITY
    ) {
      problems.push({ slab: at, problem: 'min_quantity' });
    } else if (s.minSpendPaise < 0n || s.minSpendPaise > MAX_MIN_SPEND_PAISE) {
      problems.push({ slab: at, problem: 'min_spend' });
    } else if (!Number.isInteger(s.discountBps) || s.discountBps < 1 || s.discountBps > maxBps) {
      problems.push({ slab: at, problem: 'discount' });
    } else {
      const key = `${s.minQuantity}|${s.minSpendPaise}`;
      if (seen.has(key)) problems.push({ slab: at, problem: 'repeated' });
      seen.add(key);
    }
  });
  return problems;
}

/** Of two slabs that give the same, the one reached first (L2's tie order). */
const before = (a: Slab, b: Slab) =>
  a.minQuantity !== b.minQuantity
    ? a.minQuantity < b.minQuantity
    : a.minSpendPaise !== b.minSpendPaise
      ? a.minSpendPaise < b.minSpendPaise
      : a.name < b.name;

/** L2: the slab with the largest discount among those the quantity and spend reach; else null. */
export function levelOf<S extends Slab>(
  slabs: readonly S[],
  quantity: number,
  spendPaise: bigint,
): S | null {
  let best: S | null = null;
  for (const s of slabs) {
    if (quantity < s.minQuantity || spendPaise < s.minSpendPaise) continue;
    if (
      !best ||
      s.discountBps > best.discountBps ||
      (s.discountBps === best.discountBps && before(s, best))
    ) {
      best = s;
    }
  }
  return best;
}

/** L3: a product's own ladder, else its brand's. */
export const ladderFor = <L extends LadderLike>(
  product: L | undefined,
  brand: L | undefined,
): L | undefined => product ?? brand;

/** The buyer's trade price on a line (supply-chain.md S6, trade-accounts.md T4). */
export interface TradePrice {
  kind: 'trade_tier' | 'b2b_list';
  /** The tier it was priced at; null when unnamed. */
  name: string | null;
  discountBps: number;
}

/** Why a goods line costs what it does (L4). */
export interface PriceBasis {
  kind: PriceBasisKind;
  /** The slab's name, or the tier's; null at list price. */
  name: string | null;
  discountBps: number;
  /** The ladder a level came from. */
  ladderId?: string;
}

/** L6: the basis an order line keeps, only for a discount off the offer's price. */
export interface FrozenPriceBasis extends PriceBasis {
  kind: FrozenBasisKind;
}

/**
 * L4 (3): the line's one discount: the larger of the seller's level and the buyer's trade price;
 * on a tie the trade price stands; neither (or nothing off) is the list price.
 */
export function choosePrice(
  level: { ladderId: string; slab: Slab } | null,
  trade: TradePrice | null,
): PriceBasis {
  const tradeBps = trade?.discountBps ?? 0;
  if (level && level.slab.discountBps > tradeBps) {
    return {
      kind: 'price_level',
      name: level.slab.name,
      discountBps: level.slab.discountBps,
      ladderId: level.ladderId,
    };
  }
  if (trade && tradeBps > 0) return { kind: trade.kind, name: trade.name, discountBps: tradeBps };
  return { kind: 'list', name: null, discountBps: 0 };
}

/** L7: the next level a line reaches by buying more, and what it saves. */
export interface NextLevel {
  /** The quantity it starts at. */
  quantity: number;
  /** How many more of the line's unit to reach it. */
  moreQuantity: number;
  name: string;
  discountBps: number;
  /** The line's total with GST at that quantity at today's discount, less at the slab's. */
  savingPaise: bigint;
}

/**
 * L7: of the slabs above the line's quantity whose spend is met and that beat its discount now,
 * the one reached first (the largest discount at that quantity), within the most it may buy.
 */
export function nextLevel(input: {
  slabs: readonly Slab[];
  quantity: number;
  spendPaise: bigint;
  /** The line's discount now (L4), the level's or the trade price's. */
  currentBps: number;
  /** The most the line may buy: the offer's maximum and the cart's limit. */
  maxQuantity: number;
  unitPaise: bigint;
  gstRateBps: number;
  levies?: readonly LevyCharge[] | undefined;
  unit?: string | undefined;
}): NextLevel | null {
  let next: Slab | null = null;
  for (const s of input.slabs) {
    if (s.minQuantity <= input.quantity || s.minQuantity > input.maxQuantity) continue;
    if (input.spendPaise < s.minSpendPaise || s.discountBps <= input.currentBps) continue;
    if (
      !next ||
      s.minQuantity < next.minQuantity ||
      (s.minQuantity === next.minQuantity && s.discountBps > next.discountBps)
    ) {
      next = s;
    }
  }
  if (!next) return null;
  const totalAt = (bps: number) =>
    priceGoodsLine({
      unitPaise: input.unitPaise,
      quantity: next.minQuantity,
      gstRateBps: BigInt(input.gstRateBps),
      tierDiscountBps: BigInt(bps),
      interstate: false,
      ...(input.levies?.length ? { levies: input.levies, uqc: input.unit } : {}),
    }).totalPaise;
  return {
    quantity: next.minQuantity,
    moreQuantity: next.minQuantity - input.quantity,
    name: next.name,
    discountBps: next.discountBps,
    savingPaise: totalAt(input.currentBps) - totalAt(next.discountBps),
  };
}
