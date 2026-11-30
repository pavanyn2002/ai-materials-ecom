// A business's order's invoices and the buyer's match, for its seller
// (docs/design/invoice-matching.md §6; plan TD-15): what the match says, the findings that hold
// the payout or ask our team to look, every invoice and credit note recorded on the order (the
// platform's own and either side's), and for an owner, its drafts to confirm, its own documents to
// withdraw and the form to record one.
import { confirmInvoice, withdrawInvoice } from '../app/(hub)/invoice-actions';
import { day, rupees } from '../lib/format';
import { findingWords, MATCH_TEXT, REMEDY_TEXT, type SellerMatch } from '../lib/invoices';
import { LINE, LINES } from './desk';
import { CHECK, CHECK_BOX, FIELD, HINT, HUB_CONTROL, Panel, STEP_FORM, cn, hubCta } from './ds';
import { InvoiceForm } from './invoice-form';

const KIND: Record<string, string> = {
  invoice: 'Invoice',
  credit_note: 'Credit note',
  supply: 'Tax invoice we issued for you',
};

export function MatchingPanel({ view, isOwner }: { view: SellerMatch; isOwner: boolean }) {
  if (view.status === 'not_applicable' && view.documents.length === 0) return null;
  const confirmedInvoices = view.documents.filter(
    (d) => d.kind === 'invoice' && d.status === 'confirmed' && d.recordedSide === 'supplier',
  );
  return (
    <Panel id="invoices" title="Your invoices and the buyer’s match">
      <p className="text-sm">
        {MATCH_TEXT[view.status]} {REMEDY_TEXT[view.remedy]}
      </p>
      {view.findings.length > 0 ? (
        <ul className={LINES} aria-label="What does not match">
          {view.findings.map((f) => (
            <li key={f.key} className={LINE}>
              {findingWords(f)}
              {f.overridden
                ? ' Accepted as it stands.'
                : f.blocks
                  ? ' Your payout waits for it.'
                  : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {view.issued.length + view.documents.length > 0 ? (
        <ul className={LINES} aria-label="Invoices and credit notes">
          {view.issued.map((i) => (
            <li key={i.id} className={LINE}>
              {KIND[i.kind] ?? 'Credit note we issued for you'} {i.number}, {rupees(i.totalPaise)},{' '}
              {day(i.issuedAt)}
            </li>
          ))}
          {view.documents.map((d) => (
            <li key={d.id} className={cn(LINE, 'flex flex-col gap-2')}>
              <span>
                {KIND[d.kind] ?? d.kind} {d.number} of {day(d.issuedOn)}, {rupees(d.totalPaise)}:{' '}
                {d.status === 'draft' ? 'a draft, not counted yet' : d.status}
                {d.recordedSide === 'buyer' ? ', recorded by the buyer' : ''}
                {d.reconciled === 'reconciled' ? ', the same as the invoice we issued' : ''}
                {d.ai ? ', read by AI and checked by you' : ''}
                {d.fileUrl ? (
                  <>
                    {' · '}
                    <a href={d.fileUrl} target="_blank" rel="noreferrer" className="underline">
                      file
                    </a>
                  </>
                ) : null}
              </span>
              {isOwner && d.recordedSide === 'supplier' && d.status === 'draft' ? (
                <form action={confirmInvoice} className={STEP_FORM}>
                  <input type="hidden" name="orderId" value={view.orderId} />
                  <input type="hidden" name="documentId" value={d.id} />
                  <input type="hidden" name="version" value={d.version} />
                  <label className={cn(CHECK, 'text-sm')}>
                    <input type="checkbox" name="checked" className={CHECK_BOX} required />
                    <span>I checked every figure against the document</span>
                  </label>
                  <button type="submit" className={hubCta('brand', 'sm')}>
                    Confirm
                  </button>
                </form>
              ) : null}
              {isOwner && d.recordedSide === 'supplier' && d.status !== 'withdrawn' ? (
                <form action={withdrawInvoice} className={STEP_FORM}>
                  <input type="hidden" name="orderId" value={view.orderId} />
                  <input type="hidden" name="documentId" value={d.id} />
                  <input type="hidden" name="version" value={d.version} />
                  <label className={FIELD}>
                    <span>Why withdraw it</span>
                    <input
                      name="reason"
                      required
                      minLength={3}
                      maxLength={500}
                      className={HUB_CONTROL}
                    />
                  </label>
                  <button type="submit" className={hubCta('outline', 'sm')}>
                    Withdraw
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {isOwner && view.purchaseOrder ? (
        <InvoiceForm
          orderId={view.orderId}
          lines={view.lines.map((l) => ({
            lineNo: l.lineNo,
            description: l.description,
            ordered: l.ordered,
            unit: l.unit,
          }))}
          invoices={confirmedInvoices.map((d) => ({ id: d.id, number: d.number }))}
        />
      ) : (
        <p className={HINT}>Owners record and confirm the invoices.</p>
      )}
    </Panel>
  );
}
