// An order's returns and credits for its seller (docs/design/returns.md R1 to R7; plan
// TD-11): each with its lines, state and refund, who agreed to it, our team's decision and the
// refund's tries; for an owner, the buttons that agree to or refuse a return waiting for the
// seller, and the inspection form for goods come back (fit to sell again, restocked only when
// ticked; an objection waits for our team).
import { answerReturn, inspectReturn } from '../app/(hub)/return-actions';
import { moment, rupees } from '../lib/format';
import { awaitsAnswer, awaitsInspection, type SellerReturns } from '../lib/returns';
import { FIELD, HUB_CONTROL, Muted, Panel, STEP_FORM, SUB_TITLE, hubCta } from './ds';

const AUTHORISED: Record<string, string> = {
  policy: 'Agreed by the platform’s policy',
  supplier: 'You agreed',
  ops: 'Our team agreed',
  silence: 'No answer in time, so it went ahead',
};

export function ReturnsPanel({
  view,
  lines,
  isOwner,
}: {
  view: SellerReturns;
  lines: readonly { lineNo: number; description: string }[];
  isOwner: boolean;
}) {
  if (view.returns.length === 0) return null;
  const item = (lineNo: number) =>
    lines.find((l) => l.lineNo === lineNo)?.description ?? `line ${lineNo}`;
  return (
    <Panel id="returns" title="Returns and credits">
      {view.returns.map((row) => (
        <div key={row.id} className="flex flex-col gap-2 text-sm">
          <h3 className={SUB_TITLE}>
            {row.kind === 'shortfall' ? 'Credit for goods not delivered' : 'Return'},{' '}
            {moment(row.createdAt)}
          </h3>
          <p>
            {row.lines.map((l) => `${l.quantity} × ${item(l.lineNo)}`).join(', ')}; now{' '}
            {row.status.replace('_', ' ')}; refund {rupees(row.refundPaise)}
          </p>
          {row.authorisedAs ? <Muted>{AUTHORISED[row.authorisedAs]}</Muted> : null}
          {row.supplierResponse === 'refuse' ? (
            <Muted>You refused: “{row.supplierNote}”. Our team decides.</Muted>
          ) : null}
          {row.opsDecision ? (
            <Muted>
              Our team {row.opsDecision === 'reject' ? 'rejected' : 'agreed to'} it
              {row.decisionNote ? `: “${row.decisionNote}”` : ''}.
            </Muted>
          ) : null}
          {row.inspection ? (
            <Muted>
              You inspected it:{' '}
              {row.inspection
                .map(
                  (l) => `${l.resaleable} fit to sell, ${l.damaged} damaged of ${item(l.lineNo)}`,
                )
                .join('; ')}
              {row.restocked ? '; the fit ones are back on sale' : ''}
              {row.objection ? '; you objected, our team decides' : ''}.
            </Muted>
          ) : null}
          {row.refundFailedAt && row.status === 'received' ? (
            <Muted>The buyer’s refund failed; our team is sending it again.</Muted>
          ) : null}
          {isOwner && awaitsAnswer(row) ? (
            <form action={answerReturn} className={STEP_FORM}>
              <input type="hidden" name="orderId" value={view.orderId} />
              <input type="hidden" name="returnId" value={row.id} />
              <p>
                Agree to {row.kind === 'shortfall' ? 'this credit' : 'this return’s pickup'} by{' '}
                {row.respondBy ? moment(row.respondBy) : 'soon'}, or refuse it with a reason.
              </p>
              <label className={FIELD}>
                <span>Reason (to refuse)</span>
                <input name="note" maxLength={500} className={HUB_CONTROL} />
              </label>
              <div className="flex flex-wrap gap-3">
                <button type="submit" name="decision" value="accept" className={hubCta('brand')}>
                  Agree
                </button>
                <button type="submit" name="decision" value="refuse" className={hubCta('outline')}>
                  Refuse
                </button>
              </div>
            </form>
          ) : null}
          {isOwner && awaitsInspection(row) ? (
            <form action={inspectReturn} className={STEP_FORM}>
              <input type="hidden" name="orderId" value={view.orderId} />
              <input type="hidden" name="returnId" value={row.id} />
              {row.inspectBy && row.status === 'received' ? (
                <p>The buyer’s refund waits for this until {moment(row.inspectBy)}.</p>
              ) : null}
              {row.lines.map((l) => (
                <label key={l.lineNo} className={FIELD}>
                  <span>
                    {item(l.lineNo)}: how many of {l.quantity} are fit to sell again
                  </span>
                  <input
                    name={`resaleable-${l.lineNo}`}
                    type="number"
                    min={0}
                    max={l.quantity}
                    step={1}
                    inputMode="numeric"
                    defaultValue={0}
                    className={HUB_CONTROL}
                  />
                </label>
              ))}
              <label className="flex items-center gap-2">
                <input type="checkbox" name="restock" />
                <span>Put the fit ones back on sale (damaged ones never are)</span>
              </label>
              {row.status === 'received' && !row.refundFailedAt ? (
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="objection" />
                  <span>What came back is not what was returned (our team decides)</span>
                </label>
              ) : null}
              <label className={FIELD}>
                <span>Note (needed with an objection)</span>
                <input name="note" maxLength={500} className={HUB_CONTROL} />
              </label>
              <button type="submit" className={hubCta('outline')}>
                Save the inspection
              </button>
            </form>
          ) : null}
        </div>
      ))}
    </Panel>
  );
}
