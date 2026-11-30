// A seller's price increase on an invoiced marketplace order, as Ops read it (docs/design/
// gst-documents.md §3; FG-05): its state in words with a tone, and its lines. The seller proposes,
// the buyer pays or declines, and the debit note is issued by the platform's sweep; one stuck paid
// Ops clear with a reason, issuing it now or voiding it (money-edges.md M5, FG-12). Pure:
// unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type DebitNote = Ok<'/admin/seller-orders/{id}/debit-notes'>['debitNotes'][number];

/** Each state in words, with the tone its badge takes. */
export const DEBIT_STATE: Record<DebitNote['status'], { text: string; tone: Tone }> = {
  proposed: { text: 'Waiting for the buyer', tone: 'warning' },
  accepted: { text: 'Buyer paying', tone: 'info' },
  paid: { text: 'Paid, debit note being issued', tone: 'info' },
  issued: { text: 'Debit note issued', tone: 'success' },
  declined: { text: 'Declined by the buyer', tone: 'neutral' },
  withdrawn: { text: 'Withdrawn by the seller', tone: 'neutral' },
  lapsed: { text: 'Lapsed with the order', tone: 'neutral' },
  voided: { text: 'Voided, money back to the buyer', tone: 'neutral' },
};

/** A paid increase not yet issued holds the order's release back (D3): Ops are told so. */
export const holdsRelease = (note: Pick<DebitNote, 'status'>) =>
  note.status === 'accepted' || note.status === 'paid';

/** Ops clear a note stuck paid (M5): only a paid one, with the claims permission. */
export const CLEAR_PERMISSION = 'commerce:claims:resolve';
export const clearable = (note: Pick<DebitNote, 'status'>) => note.status === 'paid';

/**
 * A paid note Ops began voiding (its intent recorded, the refund not yet confirmed) is finished by
 * voiding it again; core-api refuses to issue it (DEBIT_NOTE_VOIDING).
 */
export const voiding = (note: Pick<DebitNote, 'status' | 'cleared'>) =>
  note.status === 'paid' && note.cleared !== null;

/** How Ops cleared a note, in words: issued now or voided, why, and a void's refund. */
export function clearedLine(note: Pick<DebitNote, 'status' | 'cleared'>): string | null {
  if (!note.cleared) return null;
  const how =
    note.status === 'voided'
      ? 'Voided by Ops'
      : note.status === 'issued'
        ? 'Issued by Ops'
        : 'Being voided by Ops';
  return `${how}: “${note.cleared.reason}”`;
}

const MIN_REASON = 3;
const MAX_REASON = 500;

/** The clear form as core-api takes it; null when the action or the reason is not one it takes. */
export function readClear(form: FormData): { action: 'issue' | 'void'; reason: string } | null {
  const action = String(form.get('action') ?? '');
  if (action !== 'issue' && action !== 'void') return null;
  const reason = String(form.get('reason') ?? '').trim();
  if (reason.length < MIN_REASON || reason.length > MAX_REASON) return null;
  return { action, reason };
}
