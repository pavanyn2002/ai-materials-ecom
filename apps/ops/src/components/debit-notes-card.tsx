// A marketplace order's price increases in Ops (docs/design/gst-documents.md §3; FG-05): each with
// the seller's reason, its lines' further value and GST, the amount the buyer pays into the hold,
// its state and, once issued, the debit note's number. One stuck paid (money-edges.md M5, FG-12)
// Ops with the claims permission clear with a reason: issue it now, or void it (its money back to
// the buyer from the hold); the forms post to the action the page passes in. A cleared note shows
// why and, voided, its refund. Nothing for an order without one; a note when they cannot be read.
import { CODE, DecisionStep, HINT, STEP_FORM } from './ds';
import { Badge, Button, Card, TextArea } from './kit';
import {
  clearable,
  clearedLine,
  DEBIT_STATE,
  holdsRelease,
  voiding,
  type DebitNote,
} from '../lib/debit-notes';
import { rupees } from '../lib/money';
import { moment } from '../lib/orders';

// i18n-ignore: class names
const PLAIN_LIST = 'flex flex-col gap-2 text-sm';

type Action = (form: FormData) => void | Promise<void>;

/** Clearing stuck notes: the order, and the action the forms post to. */
export interface DebitNoteClearing {
  orderId: string;
  action: Action;
}

function ClearForm({
  clearing,
  note,
  kind,
}: {
  clearing: DebitNoteClearing;
  note: DebitNote;
  kind: 'issue' | 'void';
}) {
  const issue = kind === 'issue';
  return (
    <DecisionStep
      id={`debit-${kind}-${note.id}`}
      title={issue ? 'Issue now' : 'Void'}
      hint={
        issue
          ? 'Ask Payments to issue the debit note now; the order’s release then goes ahead.'
          : `No debit note: ${rupees(note.amountPaise)} goes back to the buyer from the order’s hold.`
      }
    >
      <form action={clearing.action} className={STEP_FORM}>
        <input type="hidden" name="orderId" value={clearing.orderId} />
        <input type="hidden" name="noteId" value={note.id} />
        <input type="hidden" name="action" value={kind} />
        <TextArea
          label="Why (kept in the audit)"
          name="reason"
          required
          minLength={3}
          maxLength={500}
          rows={2}
          fieldClassName="w-full"
        />
        <Button type="submit" variant={issue ? 'primary' : 'secondary'} size="sm">
          {issue ? 'Issue the debit note now' : 'Void the increase'}
        </Button>
      </form>
    </DecisionStep>
  );
}

function Cleared({ note }: { note: DebitNote }) {
  const line = clearedLine(note);
  if (!line || !note.cleared) return null;
  return (
    <span className={HINT}>
      {line} · {moment(note.cleared.at)}
      {note.cleared.refundId ? (
        <>
          {' '}
          · refund <code className={CODE}>{note.cleared.refundId}</code>
        </>
      ) : null}
    </span>
  );
}

export function DebitNotesCard({
  notes,
  clearing = null,
}: {
  notes: readonly DebitNote[] | null;
  /** Null for staff without the claims permission: no forms. */
  clearing?: DebitNoteClearing | null;
}) {
  if (notes === null) {
    return (
      <Card id="price-increases" title="Price increases">
        <p className={HINT}>The order’s price increases cannot be read just now.</p>
      </Card>
    );
  }
  if (notes.length === 0) return null;
  return (
    <Card
      id="price-increases"
      title="Price increases"
      description="The seller’s increases on goods already invoiced: paid by the buyer into the order’s hold, then a debit note against the invoice."
    >
      <ul className={PLAIN_LIST}>
        {notes.map((n) => (
          <li key={n.id} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={DEBIT_STATE[n.status].tone}>{DEBIT_STATE[n.status].text}</Badge>
              {rupees(n.amountPaise)} with GST · proposed {moment(n.proposedAt)}
              {n.debitNote ? (
                <>
                  {' '}
                  · <code className={CODE}>{n.debitNote.number}</code>
                </>
              ) : null}
            </span>
            <span>“{n.reason}”</span>
            <span className={HINT}>
              {n.lines
                .map(
                  (l) =>
                    `${l.description}: ${rupees(l.taxablePaise)} more with ${rupees(l.gstPaise)} GST`,
                )
                .join('; ')}
            </span>
            {holdsRelease(n) ? (
              <span className={HINT}>The order is not released until this is issued.</span>
            ) : null}
            <Cleared note={n} />
            {clearing && clearable(n) ? (
              <>
                {voiding(n) ? null : <ClearForm clearing={clearing} note={n} kind="issue" />}
                <ClearForm clearing={clearing} note={n} kind="void" />
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
