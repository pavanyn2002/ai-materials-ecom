// A dispute settled partly (docs/design/dispute-settlement.md P1, P3): what the hold took in is
// split into a refund to the customer and a release to the vendor; the release is priced on its
// own share of the hold's parts, so commission, TDS and TCS fall on the released part only.
import { AppError } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, desc, eq } from 'drizzle-orm';
import { projectDecisions } from './decision-schema';

/** What a milestone's or quick job's hold took in, by part. */
export interface HoldParts {
  taxablePaise: bigint;
  gstPaise: bigint;
  feePaise: bigint;
  feeGstPaise: bigint;
}

const KEYS = ['taxablePaise', 'gstPaise', 'feePaise', 'feeGstPaise'] as const;

export const heldOf = (parts: HoldParts): bigint =>
  parts.taxablePaise + parts.gstPaise + parts.feePaise + parts.feeGstPaise;

/** P1: a refund that leaves something to release and refunds something. */
export function assertSplit(parts: HoldParts, refundPaise: bigint): bigint {
  const held = heldOf(parts);
  if (refundPaise <= 0n || refundPaise >= held) {
    throw new AppError(
      'SPLIT_INVALID',
      422,
      `Refund more than ₹0 and less than the ₹${held / 100n} held; otherwise refund or release it in full.`,
    );
  }
  return held - refundPaise;
}

/**
 * P1: the parts scaled to `releasePaise` by largest remainder (Q2: the fee too, in proportion).
 * They sum to it exactly, and none exceeds its whole.
 */
export function scaleParts(parts: HoldParts, releasePaise: bigint): HoldParts {
  const held = heldOf(parts);
  if (releasePaise < 0n || releasePaise > held) throw new Error('release outside the hold');
  if (held === 0n) return { ...parts };
  const shares = KEYS.map((key) => {
    const product = parts[key] * releasePaise;
    return { key, floor: product / held, remainder: product % held };
  });
  let left = releasePaise - shares.reduce((sum, s) => sum + s.floor, 0n);
  // The paise left go to the largest remainders, the earlier part first on a tie.
  const order = shares
    .map((s, i) => ({ ...s, i }))
    .sort((a, b) => (b.remainder === a.remainder ? a.i - b.i : b.remainder > a.remainder ? 1 : -1));
  const scaled = Object.fromEntries(shares.map((s) => [s.key, s.floor])) as Record<
    (typeof KEYS)[number],
    bigint
  >;
  for (const s of order) {
    if (left === 0n) break;
    if (s.remainder === 0n) continue;
    scaled[s.key] += 1n;
    left -= 1n;
  }
  return scaled;
}

/**
 * The refund of the split approved for this subject, if its latest decision is one: a refunded
 * event may come before the approval's own commit moved the subject to `settling` (§7).
 */
export async function approvedSplitRefund(tx: Tx, subjectId: string): Promise<bigint | null> {
  const [d] = await tx
    .select({
      kind: projectDecisions.kind,
      status: projectDecisions.status,
      refund: projectDecisions.refundPaise,
    })
    .from(projectDecisions)
    .where(eq(projectDecisions.subjectId, subjectId))
    .orderBy(desc(projectDecisions.seq))
    .limit(1);
  const split = d?.kind === 'milestone_split' || d?.kind === 'quick_job_split';
  return split && d?.status === 'approved' ? d.refund : null;
}

/**
 * The approval being recorded is still the subject's live decision (approved, this request): a
 * failed refund's event may have ended it before the approval's own commit (§7).
 */
export async function isLiveSplit(tx: Tx, subjectId: string, seq: number): Promise<boolean> {
  const [d] = await tx
    .select({ seq: projectDecisions.seq, status: projectDecisions.status })
    .from(projectDecisions)
    .where(eq(projectDecisions.subjectId, subjectId))
    .orderBy(desc(projectDecisions.seq))
    .limit(1)
    .for('update');
  return d?.seq === seq && d.status === 'approved';
}

/**
 * Before the split's refund: the hold is as asked (untouched), or this refund was already taken
 * from it (a repeat of the same approval). Anything else (Finance refunded part meanwhile) would
 * refund the customer twice, so the split is refused and decided again.
 */
export function assertHoldForSplit(heldNow: bigint, parts: HoldParts, refundPaise: bigint) {
  const held = heldOf(parts);
  if (heldNow !== held && heldNow !== held - refundPaise) {
    throw new AppError(
      'SPLIT_INVALID',
      409,
      'Part of this hold was refunded meanwhile: decline this request and decide again.',
    );
  }
}

/** Payments' answer to the split's refund: one that already failed ends this approval. */
export function assertRefundAccepted(status: string) {
  if (status === 'failed' || status === 'rejected') {
    throw new AppError(
      'SPLIT_REFUND_FAILED',
      409,
      'The refund to the customer failed: decline this request and ask again.',
    );
  }
}

/** The release sweep's refusals that pass by themselves: the refund still on its way, Payments down. */
export const PASSING_REFUSALS = ['REFUND_IN_PROGRESS', 'PAYMENTS_UNAVAILABLE'];

/**
 * The money views (H2, V3): of a released split, how much of the milestone's amount (its fee
 * aside) went back to the customer.
 */
export function refundedOfAmount(
  m: { amountPaise: bigint; feePaise?: bigint | undefined; feeGstPaise?: bigint | undefined },
  splitRefundPaise: bigint | null | undefined,
): bigint {
  if (!splitRefundPaise) return 0n;
  const parts = {
    taxablePaise: m.amountPaise,
    gstPaise: 0n,
    feePaise: m.feePaise ?? 0n,
    feeGstPaise: m.feeGstPaise ?? 0n,
  };
  if (splitRefundPaise >= heldOf(parts)) return m.amountPaise;
  return scaleParts(parts, splitRefundPaise).taxablePaise;
}

/** §7: a split's refund failed, so its approval is over; Ops decide again. */
export async function endSplitApproval(tx: Tx, subjectId: string): Promise<void> {
  await tx
    .update(projectDecisions)
    .set({ status: 'stale' })
    .where(and(eq(projectDecisions.subjectId, subjectId), eq(projectDecisions.status, 'approved')));
}
