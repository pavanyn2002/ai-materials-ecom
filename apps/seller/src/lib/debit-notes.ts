// A price increase after an order was invoiced (docs/design/gst-documents.md §3; FG-05): the
// seller's form read into core-api's body, what each state is called, and whether the seller may
// still withdraw one. The buyer pays it into the order's hold; only then is the debit note issued
// against the seller's invoice. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { paiseFromRupees } from './format';

type Json<Path extends keyof CoreApiPaths> = CoreApiPaths[Path] extends {
  get: { responses: { 200: { content: { 'application/json': infer Body } } } };
}
  ? Body
  : never;

export type SellerDebitNotes = Json<'/v1/orgs/{orgId}/seller-orders/{id}/debit-notes'>;
export type SellerDebitNote = SellerDebitNotes['debitNotes'][number];

export const DEBIT_NOTE_ID = /^odn_[0-9A-HJKMNP-TV-Z]{26}$/;

/** What the seller is told each state means. */
export const DEBIT_STATUS_TEXT: Record<SellerDebitNote['status'], string> = {
  proposed: 'Waiting for the buyer to pay it',
  accepted: 'The buyer is paying it',
  paid: 'Paid into the order; the debit note is being issued',
  issued: 'Debit note issued',
  declined: 'The buyer declined it',
  withdrawn: 'You withdrew it',
  lapsed: 'Ended with the order before it was issued',
  // FG-12 (money-edges.md M5): stuck paid, voided by our team; the buyer's money went back.
  voided: 'Voided by our team; the buyer’s payment was returned',
};

/** The order statuses an increase may be proposed in: invoiced, not yet delivered. */
export const mayPropose = (orderStatus: string, notes: readonly SellerDebitNote[]): boolean =>
  orderStatus === 'dispatched' &&
  !notes.some((n) => ['proposed', 'accepted', 'paid'].includes(n.status));

/** Only one the buyer has not started paying is withdrawn. */
export const mayWithdraw = (note: Pick<SellerDebitNote, 'status'>): boolean =>
  note.status === 'proposed';

interface FormLike {
  get(name: string): FormDataEntryValue | null;
  getAll(name: string): FormDataEntryValue[];
}

export type DebitBody = { reason: string; lines: { lineNo: number; taxablePaise: string }[] };
type Read = { ok: true; value: DebitBody } | { ok: false; error: string };

/**
 * The form: a reason, and for each line offered (`lineNo` fields) the further value before GST
 * in rupees (`more-<lineNo>`); a line left empty is not debited, at least one must be.
 */
export function debitNoteFrom(form: FormLike): Read {
  const reason = String(form.get('reason') ?? '').trim();
  if (reason.length < 3 || reason.length > 200) return { ok: false, error: 'debit_reason' };
  const lines: DebitBody['lines'] = [];
  for (const raw of form.getAll('lineNo')) {
    const lineNo = String(raw);
    if (!/^\d{1,4}$/.test(lineNo)) return { ok: false, error: 'DEBIT_NOTE_INVALID' };
    const typed = String(form.get(`more-${lineNo}`) ?? '').trim();
    if (typed === '') continue;
    const paise = paiseFromRupees(typed);
    if (!paise) return { ok: false, error: 'debit_amount' };
    lines.push({ lineNo: Number(lineNo), taxablePaise: paise });
  }
  if (lines.length === 0) return { ok: false, error: 'debit_amount' };
  return { ok: true, value: { reason, lines } };
}
