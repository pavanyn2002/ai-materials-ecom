// What an order's release reads of its price increases (docs/design/gst-documents.md D2, D3;
// FG-05): the issued debit notes' lines it adds, and a refusal while an increase is being paid or
// is paid without its document. Read from the notes' rows alone, so the order's own steps ask it
// without a service; an order without an increase has none.
import { AppError } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, inArray } from 'drizzle-orm';
import { debitedByLine, releaseWaits } from './debit-note-rules';
import { commerceOrderDebitNotes } from './schema-debit-notes';

/**
 * D2 and D3: the issued notes' additions by line; 409 `DEBIT_NOTE_PENDING` while a note is being
 * paid or is paid and not yet issued (the sweep issues it, then the release goes on).
 */
export async function debitedForRelease(exec: Db | Tx, orderId: string) {
  const notes = await exec
    .select()
    .from(commerceOrderDebitNotes)
    .where(
      and(
        eq(commerceOrderDebitNotes.orderId, orderId),
        inArray(commerceOrderDebitNotes.status, ['accepted', 'paid', 'issued']),
      ),
    );
  if (notes.some((n) => releaseWaits(n.status))) {
    throw new AppError(
      'DEBIT_NOTE_PENDING',
      409,
      'A price increase on this order is being paid or invoiced; it is released once that is done.',
    );
  }
  return debitedByLine(notes);
}

/**
 * FG-12 (money-edges.md M4): the issued notes' additions by line, for a refund's pricing. A note
 * being paid or paid without its document adds nothing yet (its money is not the line's price
 * until the note is issued).
 */
export async function issuedDebits(exec: Db | Tx, orderId: string) {
  const notes = await exec
    .select()
    .from(commerceOrderDebitNotes)
    .where(
      and(
        eq(commerceOrderDebitNotes.orderId, orderId),
        eq(commerceOrderDebitNotes.status, 'issued'),
      ),
    );
  return debitedByLine(notes);
}
