// A marketplace order's invoice matching as Ops work it (docs/design/invoice-matching.md §6;
// plan TD-15): the state and remedy, the lines' three legs, the documents, each finding with
// its figures and whether it blocks, "Check again" (commerce:manage) and an override of a finding
// with a reason (commerce:claims:resolve), decided once.
import { CODE, HINT, cn } from '../../../../../components/ds';
import { Button, Card, TextArea } from '../../../../../components/kit';
import { rupees } from '../../../../../lib/money';
import {
  findingText,
  MATCH_STATUS,
  REMEDY,
  type OrderMatching,
} from '../../../../../lib/order-matching';
import { moment } from '../../../../../lib/orders';
import { checkMatching, overrideFinding } from './actions';

// i18n-ignore: class names
const PLAIN_LIST = 'flex flex-col gap-2 text-sm';

export function MatchingCard({
  orderId,
  view,
  canCheck,
  canOverride,
}: {
  orderId: string;
  /** Null when the match could not be read (Payments down) or the order has none. */
  view: OrderMatching | null;
  canCheck: boolean;
  canOverride: boolean;
}) {
  const check = canCheck ? (
    <form action={checkMatching}>
      <input type="hidden" name="orderId" value={orderId} />
      <Button type="submit" variant="secondary" size="sm">
        Check again
      </Button>
    </form>
  ) : null;
  if (!view) {
    return (
      <Card
        id="matching"
        title="Invoice matching"
        description="Not readable just now."
        actions={check}
      >
        <p className={HINT}>Refresh in a moment.</p>
      </Card>
    );
  }
  if (view.status === 'not_applicable') return null;
  return (
    <Card
      id="matching"
      title="Invoice matching"
      description={`${MATCH_STATUS[view.status]}. ${REMEDY[view.remedy]}`.trim()}
      actions={check}
    >
      <ul className={PLAIN_LIST}>
        {view.lines.map((l) => (
          <li key={l.lineNo}>
            Line {l.lineNo} ({l.description}): ordered {l.ordered}, received {l.received}
            {l.returned > 0 ? ` (${l.returned} returned)` : ''}
            {l.held > 0 ? ` (${l.held} held for inspection)` : ''}, invoiced {l.issued ?? 'not yet'}{' '}
            by the platform
            {l.supplier !== null ? `, ${l.supplier} by the supplier` : ''}
          </li>
        ))}
        {view.documents.map((d) => (
          <li key={d.id}>
            The {d.recordedSide === 'supplier' ? 'supplier' : 'business'} recorded{' '}
            {d.kind.replace('_', ' ')} <code className={CODE}>{d.number}</code> of{' '}
            {rupees(d.totalPaise)}: {d.status}
            {d.reconciled === 'reconciled' ? ', the platform’s own invoice' : ''}
            {d.ai ? ', read by AI and checked by a person' : ''}
            {d.fileUrl ? (
              <>
                {' · '}
                <a href={d.fileUrl} className="underline" target="_blank" rel="noreferrer">
                  file
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      {view.findings.length === 0 ? (
        <p className="text-sm">Nothing to put right.</p>
      ) : (
        <ul className={PLAIN_LIST}>
          {view.findings.map((f) => (
            <li key={f.key} className="flex flex-col gap-2">
              <span>
                <strong>{f.code.replaceAll('_', ' ')}</strong>
                {f.blocks ? ' (blocks)' : ''}: {findingText(f)}{' '}
                {f.overridden
                  ? `Overridden by ${f.overridden.side === 'ops' ? 'Ops' : 'the business'} ${moment(f.overridden.at)}.`
                  : `Seen since ${moment(f.firstSeen)}.`}
              </span>
              {canOverride && !f.overridden ? (
                <form
                  action={overrideFinding}
                  className={cn('flex flex-col gap-3 border-t border-border pt-3')}
                >
                  <input type="hidden" name="orderId" value={orderId} />
                  <input type="hidden" name="findingKey" value={f.key} />
                  <input type="hidden" name="fingerprint" value={f.fingerprint} />
                  <TextArea
                    label="Why it stands as it is"
                    name="reason"
                    required
                    minLength={3}
                    maxLength={500}
                    rows={2}
                  />
                  <Button type="submit" size="sm" variant="secondary">
                    Override this finding
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {view.overrides.length > 0 ? (
        <ul className={PLAIN_LIST}>
          {view.overrides.map((o) => (
            <li key={o.id}>
              {o.code.replaceAll('_', ' ')} overridden by{' '}
              {o.side === 'ops' ? 'Ops' : 'the business'} {moment(o.decidedAt)}: {o.reason}
            </li>
          ))}
        </ul>
      ) : null}
      <p className={HINT}>
        {view.checkedAt ? `Checked ${moment(view.checkedAt)}.` : 'Not checked yet.'}
        {view.exceptionId ? (
          <>
            {' '}
            In the exception workspace as <code className={CODE}>{view.exceptionId}</code>.
          </>
        ) : null}
      </p>
    </Card>
  );
}
