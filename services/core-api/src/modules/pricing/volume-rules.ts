// Trade tiers by volume (docs/design/trade-extras.md E5, trade-accounts.md Q2): Ops' rules "this
// 90-day spend earns that tier". A spend earns the tier with the largest default discount whose
// threshold it meets; a business moves only up to it, never down. Pure.

/** A tier's rule in force: the latest by `effectiveFrom` at the time asked. */
export interface VolumeRule {
  tier: string;
  minSpendPaise: bigint;
}

/** The latest rule per tier among those in force (`effectiveFrom <= at`). */
export function rulesInForce<T extends VolumeRule & { effectiveFrom: Date }>(
  rows: readonly T[],
  at: Date,
): VolumeRule[] {
  const latest = new Map<string, T>();
  for (const row of rows) {
    if (row.effectiveFrom.getTime() > at.getTime()) continue;
    const seen = latest.get(row.tier);
    if (!seen || seen.effectiveFrom < row.effectiveFrom) latest.set(row.tier, row);
  }
  return [...latest.values()].map((r) => ({ tier: r.tier, minSpendPaise: r.minSpendPaise }));
}

/**
 * E5: the tier a spend earns: of the rules it meets, the one whose tier has the largest default
 * discount (a tier without one has none to give); null when it meets none.
 */
export function earnedTier(
  rules: readonly VolumeRule[],
  defaultDiscountBps: ReadonlyMap<string, number>,
  spendPaise: bigint,
): string | null {
  let best: { tier: string; bps: number } | null = null;
  for (const rule of rules) {
    const bps = defaultDiscountBps.get(rule.tier);
    if (bps === undefined || spendPaise < rule.minSpendPaise) continue;
    if (!best || bps > best.bps || (bps === best.bps && rule.tier < best.tier)) {
      best = { tier: rule.tier, bps };
    }
  }
  return best?.tier ?? null;
}

/**
 * E5: the tier to move a business to, or null: only one whose default discount is larger than its
 * own tier's (no tier counts as below every tier); never lower. A tier of its own with no default
 * discount in force cannot be compared, so it is kept.
 */
export function tierMove(input: {
  rules: readonly VolumeRule[];
  defaultDiscountBps: ReadonlyMap<string, number>;
  spendPaise: bigint;
  currentTier: string | null;
}): string | null {
  const earned = earnedTier(input.rules, input.defaultDiscountBps, input.spendPaise);
  if (!earned || earned === input.currentTier) return null;
  const own = input.currentTier === null ? -1 : input.defaultDiscountBps.get(input.currentTier);
  if (own === undefined) return null;
  return input.defaultDiscountBps.get(earned)! > own ? earned : null;
}
