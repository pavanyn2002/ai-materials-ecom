// Design fees through escrow, the pure rules (docs/design/design-fees-escrow.md; TP-03): which
// fees may be paid, held or given back, which deliverables' working files are still locked, when a
// held fee is released by itself, and the checks on a reviewer's note. Nothing here reads the
// database or the settings.
import type { FeeStatus } from './rules';

export const REVIEWER_STATUSES = ['active', 'removed'] as const;
export type ReviewerStatus = (typeof REVIEWER_STATUSES)[number];
export const REVIEW_NOTE_STATUSES = ['open', 'resolved'] as const;
export type ReviewNoteStatus = (typeof REVIEW_NOTE_STATUSES)[number];

/** Fees whose money is in flight at Payments: an engagement does not end while one is (FE6). */
export const FEE_MONEY_IN_FLIGHT: readonly FeeStatus[] = ['funding', 'funded', 'refunding'];

/** FE7: the fee states that open a deliverable's working files to its customer. */
export const FEE_OPENS_FILES: readonly FeeStatus[] = ['funded', 'paid', 'waived'];

export const moneyInFlight = (fees: readonly { status: FeeStatus }[]): boolean =>
  fees.some((fee) => FEE_MONEY_IN_FLIGHT.includes(fee.status));

/**
 * FE7: the deliverables whose working files the customer may not have yet: those with a fee tied
 * to them that is not funded, paid or waived. Without escrow nothing is locked; a fee tied to no
 * deliverable locks nothing.
 */
export function lockedDeliverables(
  escrow: boolean,
  fees: readonly { deliverableId: string | null; status: FeeStatus }[],
): Set<string> {
  const locked = new Set<string>();
  if (!escrow) return locked;
  for (const fee of fees) {
    if (fee.deliverableId !== null && !FEE_OPENS_FILES.includes(fee.status)) {
      locked.add(fee.deliverableId);
    }
  }
  return locked;
}

/** FE7: whether this file of this deliverable is refused to the customer now. */
export const fileLocked = (
  file: { working?: boolean | undefined },
  deliverableId: string,
  locked: ReadonlySet<string>,
): boolean => file.working === true && locked.has(deliverableId);

/** FE2: why the customer may not pay this fee now; undefined when they may. */
export function payableProblem(
  engagement: { status: string; feeEscrow: boolean },
  fee: { status: FeeStatus },
): { code: string; message: string } | undefined {
  if (!engagement.feeEscrow) {
    return {
      code: 'FEE_NOT_ESCROWED',
      message: 'This engagement’s fees are settled between you and the designer, not paid here.',
    };
  }
  if (engagement.status !== 'active') {
    return { code: 'FEE_NOT_PAYABLE', message: 'Only fees of work under way are paid.' };
  }
  if (fee.status !== 'due' && fee.status !== 'funding') {
    return {
      code: 'FEE_NOT_PAYABLE',
      message:
        fee.status === 'planned'
          ? 'The designer has not asked for this fee yet.'
          : 'This fee is not waiting for payment.',
    };
  }
  return undefined;
}

const DAY_MS = 86_400_000;

/** FE4: when a fee funded at `fundedAt` is released by itself. */
export const releaseAfter = (fundedAt: Date, days: number): Date =>
  new Date(fundedAt.getTime() + days * DAY_MS);

export const NOTE_BODY_MAX = 1_000;

/** A reviewer's note: one to 1,000 characters of words, not only spaces. */
export function noteProblem(body: string): string | undefined {
  const text = body.trim();
  if (text.length === 0) return 'Write the note.';
  if (text.length > NOTE_BODY_MAX) return `A note has at most ${NOTE_BODY_MAX} characters.`;
  return undefined;
}

/** Payments' idempotency keys for a fee's money: one intent per attempt, one refund per fee. */
export const feeKeys = {
  intent: (feeId: string, attempt: number) => `design-fee:${feeId}:${attempt}`,
  refund: (feeId: string) => `design-fee-refund:${feeId}`,
};

/**
 * A GST-inclusive amount split into its taxable value and GST at `rateBps`, the taxable value
 * rounded to the nearest paisa; the two add up to the amount exactly (FE4).
 */
export function inclusiveSplit(
  amountPaise: bigint,
  rateBps: number,
): { taxablePaise: bigint; gstPaise: bigint } {
  if (amountPaise <= 0n) throw new RangeError('an amount to split is positive');
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new RangeError('a GST rate is 0 to 10,000 basis points');
  }
  const denominator = 10_000n + BigInt(rateBps);
  const taxable = (amountPaise * 20_000n + denominator) / (2n * denominator);
  return { taxablePaise: taxable, gstPaise: amountPaise - taxable };
}
