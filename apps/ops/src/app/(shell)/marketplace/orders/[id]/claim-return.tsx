// A marketplace order's damage claim (R1-11's, with its decisions) and its return (marketplace-
// orders.md §3): the return's facts, and Ops' two steps on it, withdrawing it before pickup and
// recording the goods back with the seller when the carrier's proof will not come.
// In the admin's look (TF-UI-40): cards of the kit, the return's steps under a hairline.
// The claim's decision forms (components/claim-forms.tsx) are shared and not rebuilt here.
import type { ReactNode } from 'react';
import { ClaimDecision } from '../../../../../components/claim-forms';
import { HINT, STEP_FORM } from '../../../../../components/ds';
import { Badge, Button, Card } from '../../../../../components/kit';
import { ClaimFacts, describeLine, Facts, fileLink } from '../../../../../components/order-parts';
import {
  RETURN_REASON,
  RETURN_STATUS,
  returnActions,
  type SellerOrder,
} from '../../../../../lib/marketplace';
import { rupees } from '../../../../../lib/money';
import type { ClaimReview } from '../../../../../lib/orders';
import type { Names } from '../../../../../lib/people';
import {
  approveClaimReject,
  declineClaimReject,
  receiveReturn,
  resolveClaim,
  withdrawReturn,
} from './actions';

/** The return's steps one under the other, under a hairline. */
// i18n-ignore: class names
const STEPS = 'border-border flex flex-col gap-5 border-t pt-4';

const CLAIM_ACTIONS = {
  resolve: resolveClaim,
  approve: approveClaimReject,
  decline: declineClaimReject,
};

export function ClaimCard({
  order,
  review,
  names,
}: {
  order: SellerOrder;
  review: ClaimReview | null;
  /** Staff by user id, where the viewer may read names; else the ids show. */
  names?: Names;
}) {
  if (!order.claim) return null;
  return (
    <Card title="Damage claim">
      <ClaimFacts order={order} names={names} />
      <ClaimDecision order={order} review={review} actions={CLAIM_ACTIONS} />
    </Card>
  );
}

function ReturnSteps({ order }: { order: SellerOrder }) {
  const steps = returnActions(order.return);
  if (steps.length === 0) return null;
  return (
    <div className={STEPS}>
      {steps.includes('withdraw') && (
        <div>
          <form action={withdrawReturn} className={STEP_FORM}>
            <input type="hidden" name="orderId" value={order.id} />
            <p className={HINT}>
              Before pickup, when the customer keeps the goods after all: the pickup is cancelled
              and the release to the seller goes ahead.
            </p>
            <Button type="submit" variant="secondary">
              Withdraw the return
            </Button>
          </form>
        </div>
      )}
      {steps.includes('received') && (
        <div>
          <form action={receiveReturn} className={STEP_FORM}>
            <input type="hidden" name="orderId" value={order.id} />
            <p className={HINT}>
              Only once the seller confirms it has the goods back and the carrier’s proof will not
              come: the refund or the replacement goes ahead.
            </p>
            <Button type="submit" variant="secondary">
              Record the goods back with the seller
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}

export function ReturnCard({ order, canManage }: { order: SellerOrder; canManage: boolean }) {
  const ret = order.return;
  if (!ret) return null;
  const status = RETURN_STATUS[ret.status];
  const photos = order.evidence?.kind === 'return' ? order.evidence.photos : [];
  return (
    <Card id="return" className="scroll-mt-6" title="Return">
      <Facts
        rows={[
          [
            'State',
            <Badge key="s" tone={status.tone}>
              {status.label}
            </Badge>,
          ],
          ['Why', RETURN_REASON[ret.reason]],
          ['For', ret.outcome === 'refund' ? 'A refund' : 'A replacement'],
          ['What happened', order.evidence?.kind === 'return' ? order.evidence.description : null],
          [
            'Returned',
            <ul key="l" className="flex flex-col gap-1">
              {ret.lines.map((l) => (
                <li key={l.lineNo}>
                  {l.quantity} × {describeLine(order, l.lineNo)} (line {l.lineNo})
                </li>
              ))}
            </ul>,
          ],
          ['Refund', rupees(ret.refundPaise)],
          // promotions.md P5: the returned lines' share of a promotion goes back to the platform.
          ...(ret.contributionPaise !== '0'
            ? [
                [
                  'Platform’s contribution back',
                  `${rupees(ret.contributionPaise)}, to the platform, not the customer`,
                ] as [string, ReactNode],
              ]
            : []),
          [
            'Customer’s photos',
            photos.length > 0 ? (
              <ul className="flex flex-wrap gap-x-3 gap-y-1">
                {photos.map((p, i) => (
                  <li key={p.id}>{fileLink(p.id, `Photo ${i + 1}`)}</li>
                ))}
              </ul>
            ) : null,
          ],
        ]}
      />
      {canManage ? (
        <ReturnSteps order={order} />
      ) : (
        returnActions(ret).length > 0 && (
          <p className={HINT}>Your role can see this return but not act on it.</p>
        )
      )}
    </Card>
  );
}
