// The defect-liability holdback's rules (docs/design/defect-holdback.md H1–H8): how much of the
// handover's payment is held, how the handover's parts are shared between its own hold and the
// holdback's, when the period ends, and the moves a holdback may make. Pure: integer paise, no I/O.
import { stateMachine } from '@platform/kernel';
import { heldOf, scaleParts, type HoldParts } from './split';

/** The term a contract fixed when it was drawn up (H1): its share of the value and its period. */
export interface HoldbackTerm {
  /** Basis points of the contract value, 200–500. */
  shareBps: number;
  /** Months after handover, 6–12. */
  months: number;
}

export const HOLDBACK_SHARE_BPS = { min: 200, max: 500 } as const;
export const HOLDBACK_MONTHS = { min: 6, max: 12 } as const;

export const HOLDBACK_STATUSES = [
  'funding',
  'held',
  'deducting',
  'releasing',
  'released',
  'refunding',
  'refunded',
  'void',
] as const;
export type HoldbackStatus = (typeof HOLDBACK_STATUSES)[number];

/**
 * H6: `funding` while the handover's payment is open; `held` once paid; `deducting` while an
 * approved deduction's refund is on its way; `releasing` once its release (the whole, or what a
 * deduction left) was asked of Payments; `refunding` when the handover itself was refunded or the
 * project cancelled. `released`, `refunded` and `void` (the payment lapsed) are final; a new
 * payment of the handover opens the holdback again from `void`.
 */
export const HOLDBACK = stateMachine<HoldbackStatus>('defect_holdback', {
  funding: ['held', 'void'],
  held: ['deducting', 'releasing', 'refunding'],
  deducting: ['releasing', 'refunded'],
  releasing: ['released'],
  refunding: ['refunded'],
  released: [],
  refunded: [],
  void: ['funding'],
});

export const DEDUCTION_STATUSES = ['pending', 'approved', 'declined'] as const;
export type DeductionStatus = (typeof DEDUCTION_STATUSES)[number];

/**
 * H2: the holdback is the term's share of the contract value, rounded down to the paisa, and
 * never all of the handover: at least a paisa stays in the handover's own hold. Zero when the
 * share comes to nothing.
 */
export function holdbackAmount(
  contractValuePaise: bigint,
  handoverPaise: bigint,
  shareBps: number,
): bigint {
  if (contractValuePaise <= 0n || handoverPaise <= 1n || shareBps <= 0) return 0n;
  const share = (contractValuePaise * BigInt(shareBps)) / 10_000n;
  const most = handoverPaise - 1n;
  return share > most ? most : share;
}

/** The contract's part of a milestone (its taxable value and GST): never the platform fee. */
const workOf = (m: { taxablePaise: bigint; gstPaise: bigint }): HoldParts => ({
  taxablePaise: m.taxablePaise,
  gstPaise: m.gstPaise,
  feePaise: 0n,
  feeGstPaise: 0n,
});

/**
 * H3: the holdback's parts: its amount shared over the handover's taxable value and GST by
 * largest remainder, so tax falls on it in proportion. Zero parts without a holdback.
 */
export function holdbackParts(m: {
  taxablePaise: bigint;
  gstPaise: bigint;
  holdbackPaise: bigint;
}): HoldParts {
  return scaleParts(workOf(m), m.holdbackPaise);
}

/**
 * H3: what the handover's own hold took in, by part: the milestone's parts less the holdback's.
 * The fee and its GST stay whole in the handover's hold. With no holdback, the milestone's parts.
 */
export function ownParts(m: {
  taxablePaise: bigint;
  gstPaise: bigint;
  feePaise: bigint;
  feeGstPaise: bigint;
  holdbackPaise: bigint;
}): HoldParts {
  const held = holdbackParts(m);
  return {
    taxablePaise: m.taxablePaise - held.taxablePaise,
    gstPaise: m.gstPaise - held.gstPaise,
    feePaise: m.feePaise,
    feeGstPaise: m.feeGstPaise,
  };
}

/**
 * H5: the release of what is left after a deduction, by part: the holdback's parts scaled to
 * what is left. The whole holdback's parts when nothing was deducted.
 */
export function releaseParts(parts: HoldParts, deductedPaise: bigint): HoldParts {
  return scaleParts(parts, heldOf(parts) - deductedPaise);
}

/**
 * H4: the last day of the period: the day before the same day-of-month `months` after the
 * handover's IST date; when that month lacks the day, its last day (as warranties end, W2).
 */
export function holdbackEndsOn(handoverOn: string, months: number): string {
  const [y, m, d] = handoverOn.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const end =
    d > lastDay
      ? new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), lastDay))
      : new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), d - 1));
  return end.toISOString().slice(0, 10);
}

/** H5: a deduction takes more than ₹0 and at most what the holdback holds. */
export function deductionProblem(heldPaise: bigint, deductPaise: bigint): string | null {
  if (deductPaise <= 0n) return 'A deduction takes more than ₹0.';
  if (deductPaise > heldPaise) return 'A deduction takes at most what the holdback holds.';
  return null;
}

/**
 * H4: released automatically once its period is over (the day after `endsOn`, IST), unless a
 * warranty claim on the project is open or a deduction is asked for or under way.
 */
export function dueForRelease(input: {
  status: HoldbackStatus;
  endsOn: string | null;
  today: string;
  openClaims: number;
  deduction: DeductionStatus | null;
}): boolean {
  return (
    input.status === 'held' &&
    input.endsOn !== null &&
    input.today > input.endsOn &&
    input.openClaims === 0 &&
    input.deduction !== 'pending'
  );
}

/** The holdback's id for a handover milestone: one per milestone, known before it is paid (H6). */
export const holdbackIdOf = (milestoneId: string): string => `pdh_${milestoneId.slice(4)}`;
