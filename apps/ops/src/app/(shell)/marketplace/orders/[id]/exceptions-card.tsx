// A marketplace order's stored exceptions on its page (docs/design/supplier-fulfilment.md F7 to
// F10; docs/design/grounded-assistance.md §3.5, plan TD-20): each exception's own record in
// words (what it is, since when, the next step, its deadlines, whether the buyer was told), and
// beside it the AI summary staff may ask for. The record needs no AI and is never replaced by it.
import Link from 'next/link';
import { HINT, ROW_LINK } from '../../../../../components/ds';
import { Card } from '../../../../../components/kit';
import { exceptionHref } from '../../../../../lib/exception-workspace';
import { codeWords, type OrderExceptionView } from '../../../../../lib/order-exceptions';
import { moment } from '../../../../../lib/orders';
import { ExceptionSummaryPanel } from './exception-summary-panel';

export function ExceptionsCard({
  exceptions,
}: {
  exceptions: readonly OrderExceptionView[] | null;
}) {
  if (!exceptions || exceptions.length === 0) return null;
  return (
    <Card
      id="exceptions"
      title="Exceptions"
      description="What went wrong with this order, as recorded, newest first."
    >
      <ul className="flex flex-col gap-5 text-sm">
        {exceptions.map((e) => (
          <li key={e.id} data-slot="exception" className="flex min-w-0 flex-col gap-2">
            <p className="font-semibold">
              {codeWords(e.kind)} · {e.status}
              {e.escalationLevel > 0 ? ` · escalated (level ${e.escalationLevel})` : ''}
            </p>
            {/* FS-01: taken, answered and resolved in the workspace. */}
            <p>
              <Link href={exceptionHref(e.id)} className={ROW_LINK}>
                Work it in the exception workspace
              </Link>
            </p>
            <p>
              Since {moment(e.since)}. Next step: {codeWords(e.nextStep)}
              {e.nextStepDue ? `, due ${moment(e.nextStepDue)}` : ''}.{' '}
              {e.ownerId ? 'It has an owner.' : 'Nobody owns it yet.'}{' '}
              {e.buyerNotified
                ? e.noticeFailedAt
                  ? 'The buyer’s notice was not delivered.'
                  : 'The buyer was told.'
                : 'The buyer has not been told.'}
            </p>
            <p className={HINT}>
              Answer due by {moment(e.respondBy)}
              {e.respondedAt ? ` (given ${moment(e.respondedAt)})` : ''}; to be resolved by{' '}
              {moment(e.resolveBy)}
              {e.resolvedAt ? ` (resolved ${moment(e.resolvedAt)})` : ''}.
            </p>
            {e.note ? <p className="[overflow-wrap:anywhere]">“{e.note}”</p> : null}
            <ExceptionSummaryPanel exceptionId={e.id} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
