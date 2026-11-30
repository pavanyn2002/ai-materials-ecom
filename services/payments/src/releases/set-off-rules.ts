// Pure rules for set-offs (docs/design/money-edges.md M2): what a release's payout gives up to a
// payee's open set-offs. Property-tested: never more than the payout, never more than is owed.

export interface OpenSetOff {
  id: string;
  /** What the payee still owes on it. */
  outstandingPaise: bigint;
}

export interface SetOffTake {
  id: string;
  amountPaise: bigint;
}

/**
 * Oldest first (the order given), each set-off takes what is left of `availablePaise` up to what it
 * still owes. The takes never add up to more than `availablePaise`, so a payout never goes below
 * zero; a set-off owing nothing takes nothing.
 */
export function setOffTake(open: readonly OpenSetOff[], availablePaise: bigint): SetOffTake[] {
  let left = availablePaise > 0n ? availablePaise : 0n;
  const takes: SetOffTake[] = [];
  for (const owed of open) {
    if (left <= 0n) break;
    if (owed.outstandingPaise <= 0n) continue;
    const amountPaise = owed.outstandingPaise < left ? owed.outstandingPaise : left;
    takes.push({ id: owed.id, amountPaise });
    left -= amountPaise;
  }
  return takes;
}
