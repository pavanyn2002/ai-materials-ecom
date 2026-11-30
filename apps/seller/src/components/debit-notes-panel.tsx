// A price increase on an invoiced order (docs/design/gst-documents.md §3; FG-05): each increase
// with its lines and where it stands, its debit note once issued; for an owner, while the order is
// on its way and none is open, the form to raise the price of its lines, and a withdraw button
// until the buyer starts paying. The buyer pays it into the order; then the debit note is issued.
import { proposeDebitNote, withdrawDebitNote } from '../app/(hub)/debit-note-actions';
import { day, rupees } from '../lib/format';
import {
  DEBIT_STATUS_TEXT,
  mayPropose,
  mayWithdraw,
  type SellerDebitNote,
} from '../lib/debit-notes';
import { FIELD, HUB_CONTROL, Muted, Panel, STEP_FORM, SUB_TITLE, hubCta } from './ds';

export function DebitNotesPanel({
  orderId,
  orderStatus,
  lines,
  notes,
  isOwner,
}: {
  orderId: string;
  orderStatus: string;
  lines: readonly { lineNo: number; description: string; levies?: readonly unknown[] }[];
  notes: readonly SellerDebitNote[];
  isOwner: boolean;
}) {
  const canPropose = isOwner && mayPropose(orderStatus, notes);
  if (notes.length === 0 && !canPropose) return null;
  // A line bearing a cess or other levy is not raised (D4).
  const raisable = lines.filter((l) => (l.levies ?? []).length === 0);
  return (
    <Panel id="price-increase" title="Price increase">
      <Muted>
        When the price of goods you have invoiced goes up, ask the buyer for the difference. Once
        they pay it into the order, a debit note is issued against your invoice and paid out with
        the order.
      </Muted>
      {notes.map((n) => (
        <div key={n.id} className="flex flex-col gap-1" data-status={n.status}>
          <h3 className={SUB_TITLE}>
            {rupees(n.amountPaise)} more, asked {day(n.proposedAt)}
          </h3>
          <p className="text-sm">{n.reason}</p>
          <ul className="text-sm" aria-label="Lines raised">
            {n.lines.map((l) => (
              <li key={l.lineNo}>
                {l.description}: {rupees(l.taxablePaise)} and GST {rupees(l.gstPaise)}
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink-muted">
            {DEBIT_STATUS_TEXT[n.status]}
            {n.debitNote ? `: ${n.debitNote.number}` : ''}.
          </p>
          {isOwner && mayWithdraw(n) ? (
            <form action={withdrawDebitNote}>
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="noteId" value={n.id} />
              <button type="submit" className={hubCta('outline')}>
                Withdraw
              </button>
            </form>
          ) : null}
        </div>
      ))}
      {canPropose && raisable.length > 0 ? (
        <form action={proposeDebitNote} className={STEP_FORM} aria-label="Raise the price">
          <input type="hidden" name="orderId" value={orderId} />
          {raisable.map((l) => (
            <label key={l.lineNo} className={FIELD}>
              <span>{l.description}: further value before GST (₹)</span>
              <input type="hidden" name="lineNo" value={l.lineNo} />
              <input name={`more-${l.lineNo}`} inputMode="decimal" className={HUB_CONTROL} />
            </label>
          ))}
          <label className={FIELD}>
            <span>Why the price went up</span>
            <input name="reason" minLength={3} maxLength={200} required className={HUB_CONTROL} />
          </label>
          <button type="submit" className={hubCta('brand')}>
            Ask the buyer to pay it
          </button>
        </form>
      ) : null}
    </Panel>
  );
}
