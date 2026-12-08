// Two Ops members for the decisions that move money (milestones.md §3a, R1-52): a release after an
// issue, a split of the hold between the customer and the vendor (dispute-settlement.md, R2-06),
// and a cancel that refunds completed work. One asks; another approves or declines; the one who
// asked may only withdraw. Requests as Ops read them, and the split's amount as Ops type it.
// Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { paiseFromRupees, rupees } from './money';
import { moment } from './orders';

export type Decision =
  CoreApiPaths['/admin/projects/decisions']['get']['responses'][200]['content']['application/json']['decisions'][number];
export type DecisionKind = Decision['kind'];

/** The permission behind asking for, approving and declining these decisions. */
export const DECIDER = 'projects:disputes:resolve';

export const DECISION_KIND: Record<DecisionKind, string> = {
  milestone_release: 'Release the milestone to the vendor',
  quick_job_release: 'Pay the vendor for the job',
  milestone_split: 'Split the milestone: part back to the customer, the rest to the vendor',
  quick_job_split: 'Split the job’s money: part back to the customer, the rest to the vendor',
  project_cancel: 'Cancel the project, refunding the customer for completed work',
};

/** The kinds that split a hold (dispute-settlement.md P1). */
export const isSplit = (kind: DecisionKind) =>
  kind === 'milestone_split' || kind === 'quick_job_split';

/** What the signed-in staff member may do with a request. */
export type DecisionRole = 'decide' | 'own' | 'view';

export interface DecisionRow {
  subjectId: string;
  projectId: string | null;
  kind: DecisionKind;
  what: string;
  note: string;
  requestedBy: string;
  /** The asker's name where the screen could read it; null: the id is shown (FI-07). */
  requestedByName: string | null;
  requested: string;
  role: DecisionRole;
  /** A split's parts in rupees; the vendor's only when the screen knows what is held. */
  split: { refund: string; vendor: string | null } | null;
  /**
   * A cancel's work done paid to the vendor (milestones.md §3c, TF-14): per milestone, the amount,
   * how it was valued and how many photos it was valued from; empty: everything refunded.
   */
  workDone: { milestoneId: string; release: string; basis: string; photos: number }[];
}

/**
 * A split's parts in words: the refund as asked, and the vendor's part as what is held less the
 * refund, when `heldPaise` is known and leaves something.
 */
function splitParts(d: Decision, heldPaise: string | undefined): DecisionRow['split'] {
  if (!isSplit(d.kind) || d.refundPaise === null) return null;
  const refund = BigInt(d.refundPaise);
  const rest = heldPaise !== undefined ? BigInt(heldPaise) - refund : null;
  return { refund: rupees(refund), vendor: rest !== null && rest > 0n ? rupees(rest) : null };
}

/**
 * A request as Ops read it; `heldPaise` is what its subject holds, when the screen has it, and
 * `names` the people's names it could read, by user id.
 */
export function decisionRow(
  d: Decision,
  staffUserId: string,
  mayDecide: boolean,
  heldPaise?: string,
  names?: ReadonlyMap<string, string>,
): DecisionRow {
  return {
    subjectId: d.subjectId,
    projectId: d.projectId,
    kind: d.kind,
    what: DECISION_KIND[d.kind],
    note: d.note,
    requestedBy: d.requestedBy,
    requestedByName: names?.get(d.requestedBy) ?? null,
    requested: moment(d.requestedAt),
    role: !mayDecide ? 'view' : d.requestedBy === staffUserId ? 'own' : 'decide',
    split: splitParts(d, heldPaise),
    workDone: (d.allocation ?? []).map((w) => ({
      milestoneId: w.milestoneId,
      release: rupees(BigInt(w.releasePaise)),
      basis: w.basis,
      photos: w.evidenceIds.length,
    })),
  };
}

/** Pending requests by what they decide on (one each at most). */
export const bySubject = (decisions: readonly Decision[]) =>
  new Map(decisions.map((d) => [d.subjectId, d]));

/** A milestone's or quick job's money by part, as core-api sends it (paise as text). */
export interface HeldParts {
  taxablePaise: string;
  gstPaise: string;
  feePaise: string;
  feeGstPaise: string;
}

/** What the hold took in: the work, its GST, the platform fee and the fee's GST (§4). */
export const heldPaise = (parts: HeldParts): string =>
  String(
    BigInt(parts.taxablePaise) +
      BigInt(parts.gstPaise) +
      BigInt(parts.feePaise) +
      BigInt(parts.feeGstPaise),
  );

const PAISE = /^\d{1,15}$/;

export type SplitRefund =
  | { ok: true; refundPaise: string; vendorPaise: string | null }
  | { ok: false; error: 'split_amount' | 'split_range' };

/**
 * The part back to the customer as Ops type it ("1,500.50", "₹2000") against what is held:
 * rupees with at most two decimals, more than ₹0 and less than the hold (P1: a refund of all of
 * it is a refund, not a split). An unknown hold is left to core-api to check.
 */
export function splitRefund(input: string, held: string | undefined): SplitRefund {
  const refundPaise = paiseFromRupees(input);
  if (!refundPaise) return { ok: false, error: 'split_amount' };
  if (held === undefined || !PAISE.test(held)) return { ok: true, refundPaise, vendorPaise: null };
  const rest = BigInt(held) - BigInt(refundPaise);
  if (rest <= 0n) return { ok: false, error: 'split_range' };
  return { ok: true, refundPaise, vendorPaise: String(rest) };
}

export type ResolveBody =
  | { outcome: 'release' | 'refund'; note: string }
  | { outcome: 'split'; note: string; refundPaise: string };

const NOTE_MIN = 3;
const NOTE_MAX = 1000;

/**
 * A resolve form as core-api takes it: the outcome, the note (3 to 1000 characters) and, for a
 * split only, the part back to the customer checked against the form's `heldPaise`; else the
 * error to show.
 */
export function resolveBody(form: FormData): ResolveBody | { error: string } {
  const field = (name: string) => String(form.get(name) ?? '').trim();
  const outcome = field('outcome');
  if (outcome !== 'release' && outcome !== 'refund' && outcome !== 'split') {
    return { error: 'outcome' };
  }
  const note = field('note');
  if (note.length < NOTE_MIN || note.length > NOTE_MAX) return { error: 'resolve_note' };
  if (outcome !== 'split') return { outcome, note };
  const held = field('heldPaise');
  const refund = splitRefund(field('refundRupees'), held || undefined);
  return refund.ok ? { outcome, note, refundPaise: refund.refundPaise } : { error: refund.error };
}
