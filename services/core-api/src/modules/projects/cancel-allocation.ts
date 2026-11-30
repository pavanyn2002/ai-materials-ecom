// Paying the vendor for work done on cancellation (docs/design/milestones.md §3c; plan
// TF-14, Q-G5): on a request to cancel, Ops value the work done in each part-done held milestone
// from its evidence (the milestone's proof photos, the project's site updates), and a second
// staff member's approval cancels with it: the vendor is paid that much of the hold (priced as a
// split's release, so commission, TDS and TCS fall on it alone) and the customer is refunded the
// rest. Pure: the checks a request and its approval share.
import { AppError } from '@platform/kernel';
import { lessCredit } from './delay-rules';
import { ownParts } from './holdback-rules';
import { heldOf, type HoldParts } from './split';

/** One held milestone's work done, as Ops valued it. */
export interface WorkDone {
  milestoneId: string;
  /** Paid to the vendor from the hold; the rest of the hold is refunded to the customer. */
  releasePaise: bigint;
  /** How it was valued: what was done and against what (shown to the approver and audited). */
  basis: string;
  /** The photos it was valued from: the milestone's proof photos or the project's site updates. */
  evidenceIds: string[];
}

/** As kept on the request (`project_decisions.allocation`): amounts as paise strings. */
export interface WorkDoneWire {
  milestoneId: string;
  releasePaise: string;
  basis: string;
  evidenceIds: string[];
}

export const BASIS = { min: 10, max: 1000 } as const;
export const MAX_EVIDENCE = 10;

/** A held milestone as the checks read it. */
export interface AllocatedMilestone extends HoldParts {
  id: string;
  status: string;
  /** {Brand}'s inspection credit in its hold (TF-13): never the customer's to get back. */
  creditPaise: bigint;
  /** A handover's defect-liability holdback, in a hold of its own (defect-holdback.md H3). */
  holdbackPaise: bigint;
  /** A handover's delay credit, already refunded from its hold (delay-terms.md D5). */
  delayCreditPaise: bigint;
  position: number;
}

/**
 * What the milestone's own hold holds now: its parts less a holdback's (in a hold of its own) and
 * less a delay credit refunded from it, as `partsOf` prices its release.
 */
const heldIn = (m: HoldParts & { holdbackPaise: bigint; delayCreditPaise: bigint }): bigint =>
  heldOf(lessCredit(ownParts(m), m.delayCreditPaise));

/** Held and not on its way to the vendor: what a cancel refunds, and so may split (M6). */
const SPLITTABLE = ['funded', 'completed'];

const invalid = (message: string) => new AppError('WORK_DONE_INVALID', 422, message);

/**
 * Each entry names a held milestone of the project once, pays the vendor more than ₹0 and less
 * than the hold (all of it is a release, none of it a refund: neither is work done in part), at
 * least {Brand}'s credit in it (the customer is never refunded more than they paid), with its
 * basis and at least one photo of the project's own as evidence.
 */
export function checkAllocation(
  entries: readonly WorkDone[],
  milestones: readonly AllocatedMilestone[],
  evidence: ReadonlySet<string>,
): void {
  const seen = new Set<string>();
  for (const e of entries) {
    const m = milestones.find((row) => row.id === e.milestoneId);
    if (!m || !SPLITTABLE.includes(m.status)) {
      throw invalid('Work done is paid only from a milestone paid in and not yet released.');
    }
    if (seen.has(m.id)) throw invalid(`Milestone ${m.position} is valued twice.`);
    seen.add(m.id);
    const held = heldIn(m);
    if (e.releasePaise <= 0n || e.releasePaise >= held) {
      throw invalid(
        `Milestone ${m.position}: pay more than ₹0 and less than the ₹${held / 100n} held; for all of it, release it; for none, leave it out.`,
      );
    }
    if (e.releasePaise < m.creditPaise) {
      throw invalid(
        `Milestone ${m.position}: pay at least ₹${m.creditPaise / 100n}, the inspection credit in it, which goes back to the platform, not the customer.`,
      );
    }
    const basis = e.basis.trim();
    if (basis.length < BASIS.min || basis.length > BASIS.max) {
      throw invalid(
        `Milestone ${m.position}: say how the work was valued in 10 to 1000 characters.`,
      );
    }
    if (
      e.evidenceIds.length === 0 ||
      e.evidenceIds.length > MAX_EVIDENCE ||
      e.evidenceIds.some((id) => !evidence.has(id))
    ) {
      throw invalid(
        `Milestone ${m.position}: value it from 1 to ${MAX_EVIDENCE} of the project's own photos (proof or site updates).`,
      );
    }
  }
}

/** The customer's refund from a milestone whose work done is paid: the hold less the release. */
export const refundOf = (
  m: HoldParts & { holdbackPaise: bigint; delayCreditPaise: bigint },
  e: Pick<WorkDone, 'releasePaise'>,
): bigint => heldIn(m) - e.releasePaise;

export const allocationWire = (entries: readonly WorkDone[]): WorkDoneWire[] =>
  entries.map((e) => ({
    milestoneId: e.milestoneId,
    releasePaise: e.releasePaise.toString(),
    basis: e.basis.trim(),
    evidenceIds: [...e.evidenceIds],
  }));

export const allocationOf = (wire: readonly WorkDoneWire[] | null): WorkDone[] =>
  (wire ?? []).map((w) => ({ ...w, releasePaise: BigInt(w.releasePaise) }));

/** Two requests ask the same: the same entries, in any order. */
export const sameAllocation = (
  a: readonly WorkDoneWire[] | null,
  b: readonly WorkDoneWire[] | null,
): boolean => {
  // Canonical: jsonb gives the keys back in its own order, so each entry is rebuilt.
  const key = (list: readonly WorkDoneWire[] | null) =>
    JSON.stringify(
      [...(list ?? [])]
        .map((w) => [
          w.milestoneId,
          BigInt(w.releasePaise).toString(),
          w.basis.trim(),
          [...w.evidenceIds].sort(),
        ])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
  return key(a) === key(b);
};
