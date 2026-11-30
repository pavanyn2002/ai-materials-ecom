// A seller's price increase on an invoiced part, for the buyer (docs/design/gst-documents.md §3;
// FG-05): the view core-api answers and what the page shows of it. core-api decides every state
// and amount; these pick the words and which actions the buyer has. Pure.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type DebitNotesView = Ok<'/v1/checkouts/{id}/orders/{orderId}/debit-notes', 'get'>;
export type DebitNoteView = DebitNotesView['debitNotes'][number];

/** A price increase's id as core-api makes them. */
export const DEBIT_NOTE_ID = /^odn_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The message key of each state. */
export const DEBIT_STATE_KEYS = {
  proposed: 'stateProposed',
  accepted: 'stateAccepted',
  paid: 'statePaid',
  issued: 'stateIssued',
  declined: 'stateDeclined',
  withdrawn: 'stateWithdrawn',
  lapsed: 'stateLapsed',
  // FG-12 (money-edges.md M5): stuck paid, voided by our team; the money back to the buyer.
  voided: 'stateVoided',
} as const satisfies Record<DebitNoteView['status'], string>;

/** The buyer pays one proposed, or pays again one whose payment is open (it is replayed). */
export const canPay = (note: Pick<DebitNoteView, 'status'>) =>
  note.status === 'proposed' || note.status === 'accepted';

/** The buyer declines one only before a payment of it is open. */
export const canDecline = (note: Pick<DebitNoteView, 'status'>) => note.status === 'proposed';

/** What a part's increases show: those still open first, then the rest, newest first. */
export const shownNotes = (view: DebitNotesView | null): DebitNoteView[] => {
  const open = (n: DebitNoteView) => (['proposed', 'accepted', 'paid'].includes(n.status) ? 0 : 1);
  return [...(view?.debitNotes ?? [])].sort(
    (a, b) => open(a) - open(b) || Date.parse(b.proposedAt) - Date.parse(a.proposedAt),
  );
};
