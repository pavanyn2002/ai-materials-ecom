// A seller's price increase on an invoiced part, on the buyer's order page (docs/design/
// gst-documents.md §3; FG-05): the seller's reason, each line's further value and GST, the
// increase with GST, where it stands and, once issued, the debit note's number. While it may be
// paid, "Pay the increase" opens the aggregator's page as the balance does; before a payment is
// open, declining it is one more step behind a disclosure. Nothing shows for a part without one.
import { randomUUID } from 'node:crypto';
import { declineDebitNote, payDebitNote } from '../../app/account/(signed-in)/orders/actions';
import { accountDebitNotes } from '../../i18n/messages/account-debit-notes';
import { serverT } from '../../i18n/server';
import {
  canDecline,
  canPay,
  DEBIT_STATE_KEYS,
  shownNotes,
  type DebitNotesView,
  type DebitNoteView,
} from '../../lib/account/debit-notes';
import { moment, rupees } from '../../lib/account/format';
import { cta } from '../ds/styles';
import { Disclosure, Facts, FORM, Muted, Panel, SUBHEAD } from './ds';

function Note({
  checkoutId,
  orderId,
  note,
}: {
  checkoutId: string;
  orderId: string;
  note: DebitNoteView;
}) {
  const t = serverT(accountDebitNotes);
  const ids = (
    <>
      <input type="hidden" name="checkoutId" value={checkoutId} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="noteId" value={note.id} />
    </>
  );
  return (
    <div className="flex flex-col gap-2" data-slot="debit-note" data-status={note.status}>
      <h3 className={SUBHEAD}>
        {t(DEBIT_STATE_KEYS[note.status], {
          when: note.payBy ? moment(note.payBy) : '',
          number: note.debitNote?.number ?? '',
        })}
      </h3>
      <Muted>{t('reason', { reason: note.reason })}</Muted>
      <ul className="flex flex-col gap-1 text-sm text-ink">
        {note.lines.map((l) => (
          <li key={l.lineNo}>
            {t('lineItem', {
              description: l.description,
              taxable: rupees(l.taxablePaise),
              gst: rupees(l.gstPaise),
            })}
          </li>
        ))}
      </ul>
      <Facts items={[{ key: 'amount', label: t('amount'), value: rupees(note.amountPaise) }]} />
      {canPay(note) ? (
        <form action={payDebitNote}>
          {ids}
          <input type="hidden" name="attempt" value={randomUUID()} />
          <button type="submit" className={cta('signal', 'lg')}>
            {t('pay', { amount: rupees(note.amountPaise) })}
          </button>
        </form>
      ) : null}
      {canDecline(note) ? (
        <Disclosure summary={t('declineSummary')}>
          <form action={declineDebitNote} className={FORM}>
            {ids}
            <Muted>{t('declineHint')}</Muted>
            <button type="submit" className={cta('danger', 'md')}>
              {t('decline')}
            </button>
          </form>
        </Disclosure>
      ) : null}
    </div>
  );
}

export function OrderDebitNotes({
  checkoutId,
  orderId,
  view,
}: {
  checkoutId: string;
  orderId: string;
  view: DebitNotesView | null;
}) {
  const notes = shownNotes(view);
  if (notes.length === 0) return null;
  const t = serverT(accountDebitNotes);
  return (
    <Panel id={`price-increase-${orderId}`} title={t('title')}>
      <Muted>{t('intro')}</Muted>
      {notes.map((note) => (
        <Note key={note.id} checkoutId={checkoutId} orderId={orderId} note={note} />
      ))}
    </Panel>
  );
}
