// Pure rules for part releases (docs/design/money-edges.md M1, FG-12): a hold releases its accepted
// part while the rest stays held. Property-tested: holds, part releases and refunds together never
// take more than the hold holds, and the final release takes exactly what is left.
import { AppError } from '@platform/kernel';

export interface HoldMoney {
  amountPaise: bigint;
  refundedPaise: bigint;
  releasedInPartsPaise: bigint;
}

/** What the hold still holds: to release (a part or the rest) or to refund. */
export const remainingOf = (h: HoldMoney): bigint =>
  h.amountPaise - h.refundedPaise - h.releasedInPartsPaise;

/**
 * A part takes something and leaves something held: the rest is what the caller's dispute keeps
 * back. Taking all that is left is the ordinary release (`PART_RELEASE_INVALID`, 422).
 */
export function assertPartFits(h: HoldMoney, partPaise: bigint): void {
  const remaining = remainingOf(h);
  if (partPaise <= 0n || partPaise >= remaining) {
    throw new AppError(
      'PART_RELEASE_INVALID',
      422,
      `A part release takes 1 to ${remaining > 1n ? remaining - 1n : 0n} paise of the ${remaining} the hold holds; the rest stays held.`,
      { remainingPaise: remaining.toString() },
    );
  }
}

/** What earlier releases of a goods-invoiced hold supplied (M1): subtracted from its invoice. */
export interface SuppliedSoFar {
  supplyPaise: bigint;
  supplyTaxablePaise: bigint;
  levies: ReadonlyMap<string, bigint>;
}

export const NOTHING_SUPPLIED: SuppliedSoFar = {
  supplyPaise: 0n,
  supplyTaxablePaise: 0n,
  levies: new Map(),
};

/** Earlier releases' supplies added up, levies by code. */
export function suppliedOf(
  parts: readonly {
    supplyPaise: bigint;
    supplyTaxablePaise: bigint;
    levies?: readonly { code: string; amountPaise: bigint }[] | undefined;
  }[],
): SuppliedSoFar {
  const levies = new Map<string, bigint>();
  let supplyPaise = 0n;
  let supplyTaxablePaise = 0n;
  for (const p of parts) {
    supplyPaise += p.supplyPaise;
    supplyTaxablePaise += p.supplyTaxablePaise;
    for (const l of p.levies ?? []) levies.set(l.code, (levies.get(l.code) ?? 0n) + l.amountPaise);
  }
  return { supplyPaise, supplyTaxablePaise, levies };
}

/** The hold after a part release of `partPaise`: the part counts as released, the hold stays held. */
export const afterPart = (h: HoldMoney, partPaise: bigint): HoldMoney => ({
  ...h,
  releasedInPartsPaise: h.releasedInPartsPaise + partPaise,
});
