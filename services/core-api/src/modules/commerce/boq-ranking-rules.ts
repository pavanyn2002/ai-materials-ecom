// Whole-BOQ supplier ranking (docs/design/boq-ranking.md; TD-29), pure: a line's eligible
// candidates scored on cost, delivery against need-by, rating and stock under stated weights and
// put in order (R6); a location's freight shared over its lines by value, adding up exactly (R4);
// and each seller's reach across the BOQ, for "one seller for all" (R7).
import type { StockFreshness } from './stock-rules';

/** Why a BOQ line is not ranked (R1). */
export const LINE_STATES = [
  'ranked',
  'not_matched',
  'held_back',
  'ordered',
  'not_offered',
  'none_can_supply',
] as const;
export type LineState = (typeof LINE_STATES)[number];

export const FULL = 10_000;

export interface RankWeights {
  costBps: number;
  deliveryBps: number;
  ratingBps: number;
  stockBps: number;
}

/** What R6 weighs of one eligible candidate. */
export interface Weighed {
  offerId: string;
  /** Goods with GST and the freight share with GST, for the line's quantity. */
  landedPaise: bigint;
  /** Working days from today to the promise. */
  deliveryDays: number;
  /** Against the line's need-by: true on time, false late, null without one. */
  onTime: boolean | null;
  ratingTenths: number;
  stockFreshness: StockFreshness;
}

export interface ScoreParts {
  cost: number;
  delivery: number;
  rating: number;
  stock: number;
}

export type Scored<T extends Weighed> = T & { score: number; parts: ScoreParts };

/** A part out of 10,000, rounded down: `num ÷ den`, never above 10,000. */
const ratio = (num: bigint, den: bigint): number =>
  den <= 0n ? FULL : Math.min(FULL, Number((num * BigInt(FULL)) / den));

/** R6: a stock count fresh enough to trust scores in full; one not tracked or stale, half. */
export const stockPart = (freshness: StockFreshness): number =>
  freshness === 'confirmed' ? FULL : FULL / 2;

/**
 * R6: each candidate's parts and score, best first: score, then landed cost, then promise, then
 * offer id. Weights of nothing score every candidate 0 and the order falls to cost.
 */
export function scoreLine<T extends Weighed>(
  candidates: readonly T[],
  weights: RankWeights,
): Scored<T>[] {
  if (candidates.length === 0) return [];
  const cheapest = candidates.reduce(
    (m, c) => (c.landedPaise < m ? c.landedPaise : m),
    candidates[0]!.landedPaise,
  );
  const fastest = Math.min(...candidates.map((c) => c.deliveryDays));
  const total = weights.costBps + weights.deliveryBps + weights.ratingBps + weights.stockBps;
  const scored = candidates.map((c): Scored<T> => {
    const parts: ScoreParts = {
      cost: ratio(cheapest, c.landedPaise),
      delivery:
        c.onTime === null
          ? ratio(BigInt(fastest + 1), BigInt(c.deliveryDays + 1))
          : c.onTime
            ? FULL
            : 0,
      rating: Math.max(0, Math.min(FULL, c.ratingTenths * 200)),
      stock: stockPart(c.stockFreshness),
    };
    const score =
      total <= 0
        ? 0
        : Math.floor(
            (parts.cost * weights.costBps +
              parts.delivery * weights.deliveryBps +
              parts.rating * weights.ratingBps +
              parts.stock * weights.stockBps) /
              total,
          );
    return { ...c, score, parts };
  });
  return scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.landedPaise < b.landedPaise ? -1 : a.landedPaise > b.landedPaise ? 1 : 0) ||
      a.deliveryDays - b.deliveryDays ||
      (a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0),
  );
}

/**
 * R4: an amount shared over parts by their values, rounded down and the remainder given a paisa
 * at a time to the largest remainders (then the earlier part), so the shares add up exactly. Parts
 * of no value share equally.
 */
export function shareByValue(amountPaise: bigint, values: readonly bigint[]): bigint[] {
  if (values.length === 0) return [];
  const weights = values.some((v) => v > 0n)
    ? values.map((v) => (v > 0n ? v : 0n))
    : values.map(() => 1n);
  const sum = weights.reduce((a, b) => a + b, 0n);
  const shares = weights.map((w) => (amountPaise * w) / sum);
  let left = amountPaise - shares.reduce((a, b) => a + b, 0n);
  const order = weights
    .map((w, i) => ({ i, rem: (amountPaise * w) % sum }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (let k = 0; left > 0n; k = (k + 1) % order.length, left -= 1n) {
    shares[order[k]!.i]! += 1n;
  }
  return shares;
}

/** R7: a seller's reach across the BOQ. */
export interface SellerReach {
  sellerOrgId: string;
  /** The lines it can supply, by variant, with its best candidate on each. */
  lines: { variantId: string; offerId: string; landedPaise: bigint }[];
  landedPaise: bigint;
  coversAll: boolean;
}

/**
 * R7: per seller, its best-ranked candidate on each line it can supply and their landed total;
 * most lines first, then the lower total, then the seller's id.
 */
export function sellerReach(
  lines: readonly {
    variantId: string;
    ranked: readonly { offerId: string; sellerOrgId: string; landedPaise: bigint }[];
  }[],
): SellerReach[] {
  const ranked = lines.filter((l) => l.ranked.length > 0);
  const bySeller = new Map<string, SellerReach>();
  for (const line of ranked) {
    const seen = new Set<string>();
    for (const c of line.ranked) {
      if (seen.has(c.sellerOrgId)) continue;
      seen.add(c.sellerOrgId);
      const reach = bySeller.get(c.sellerOrgId) ?? {
        sellerOrgId: c.sellerOrgId,
        lines: [],
        landedPaise: 0n,
        coversAll: false,
      };
      reach.lines.push({
        variantId: line.variantId,
        offerId: c.offerId,
        landedPaise: c.landedPaise,
      });
      reach.landedPaise += c.landedPaise;
      bySeller.set(c.sellerOrgId, reach);
    }
  }
  return [...bySeller.values()]
    .map((r) => ({ ...r, coversAll: r.lines.length === ranked.length }))
    .sort(
      (a, b) =>
        b.lines.length - a.lines.length ||
        (a.landedPaise < b.landedPaise ? -1 : a.landedPaise > b.landedPaise ? 1 : 0) ||
        (a.sellerOrgId < b.sellerOrgId ? -1 : 1),
    );
}
