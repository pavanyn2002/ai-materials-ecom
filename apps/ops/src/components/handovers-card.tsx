// A marketplace order's handovers on Ops' order page (docs/design/handover.md H1 to H6, TD-19;
// ops-order-operations.md, FS-01): each delivery or counter pickup with who handed the goods to
// whom, the proof it has (a code checked, a signature, photos), where and when, and a buyer's
// dispute with its exception in the workspace. Read only. Server component.
import Link from 'next/link';
import { exceptionHref } from '../lib/exception-workspace';
import { handoverView, whereWords, type Handover } from '../lib/handovers';
import { moment } from '../lib/orders';
import { HINT, ROW_LINK } from './ds';
import { Badge, Card } from './kit';
import { Facts, fileLink } from './order-parts';

export function HandoversCard({ handovers }: { handovers: readonly Handover[] | null }) {
  if (handovers === null) {
    return (
      <Card id="handovers" title="Handovers" description="The handovers cannot be read just now.">
        <p className={HINT}>Refresh in a moment.</p>
      </Card>
    );
  }
  return (
    <Card
      id="handovers"
      title="Handovers"
      description="Who took the goods, with the proof recorded at the site or the counter."
    >
      {handovers.length === 0 ? (
        <p className={HINT}>
          No handover recorded yet. The carrier’s own proof of delivery is on the shipment.
        </p>
      ) : (
        <ul className="flex flex-col gap-6">
          {handovers.map((h) => {
            const v = handoverView(h);
            return (
              <li key={v.id} data-slot="handover" className="flex min-w-0 flex-col gap-3">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {v.title}
                  <Badge tone={v.method.tone}>{v.method.label}</Badge>
                  {v.dispute ? <Badge tone="danger">Disputed</Badge> : null}
                </p>
                <Facts
                  rows={[
                    ['Who', v.who],
                    ['When', moment(v.at)],
                    ['Document shown', v.document],
                    ['Where', v.where ? whereWords(v.where) : null],
                    ['Part', v.part ? <code key="p">{v.part}</code> : 'The whole order'],
                    [
                      'Proof',
                      v.photoIds.length > 0 || v.signatureId ? (
                        <ul key="f" className="flex flex-wrap gap-x-3 gap-y-1">
                          {v.photoIds.map((photo, i) => (
                            <li key={photo}>{fileLink(photo, `Photo ${i + 1}`)}</li>
                          ))}
                          {v.signatureId ? <li>{fileLink(v.signatureId, 'Signature')}</li> : null}
                        </ul>
                      ) : null,
                    ],
                  ]}
                />
                {v.dispute ? (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    The buyer disputed it on {moment(v.dispute.at)}: “{v.dispute.reason}”.{' '}
                    <Link href={exceptionHref(v.dispute.exceptionId)} className={ROW_LINK}>
                      Work the dispute
                    </Link>
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
