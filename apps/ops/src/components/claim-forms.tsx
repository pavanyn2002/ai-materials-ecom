// A damage claim's decision forms (R1-11 Q6, R1-52 SVC-8), shared by both order pages: accept
// lines or ask to reject; approve or decline another's rejection; withdraw one's own. Each page
// passes its own server actions, which re-check the permission and call its own routes.
// In the admin's look (TF-UI-40): the kit's fields and buttons, each step under its heading.
import { moment, type ClaimReview } from '../lib/orders';
import { CHECK, CHECK_BOX, CODE, FIELDSET, HINT, LEGEND, STEP_FORM, SUB_TITLE } from './ds';
import { Button, Input, TextArea } from './kit';
import { describeLine, type ClaimOrder } from './order-parts';

type Action = (form: FormData) => Promise<void>;

export interface ClaimActions {
  resolve: Action;
  approve: Action;
  decline: Action;
}

/** One decision step: its heading, what it means, and its forms. */
// i18n-ignore: class names
const STEP = 'flex min-w-0 flex-col gap-3';

const Hidden = ({ order }: { order: ClaimOrder }) => (
  <input type="hidden" name="orderId" value={order.id} />
);

function NoteField({ label, rows = 2 }: { label: string; rows?: number }) {
  return (
    <TextArea
      label={label}
      name="note"
      required
      minLength={3}
      maxLength={1000}
      rows={rows}
      fieldClassName="w-full"
    />
  );
}

/** SVC-8: who asked to reject, when, and why, as the second person reads it. */
function RejectRequestFacts({ order, mine }: { order: ClaimOrder; mine: boolean }) {
  const request = order.claimRejectRequest;
  if (!request) return null;
  return (
    <p className={HINT}>
      {mine ? (
        'You asked'
      ) : (
        <>
          <code className={CODE}>{request.requestedBy}</code> asked
        </>
      )}{' '}
      to reject this claim on {moment(request.requestedAt)}: “{request.note}”
    </p>
  );
}

/** SVC-8: approve or decline the rejection another Ops member asked for. */
function ApproveRejectForms({ order, actions }: { order: ClaimOrder; actions: ClaimActions }) {
  const request = order.claimRejectRequest;
  if (!request) return null;
  return (
    <section id="claim" data-ds className={STEP} aria-labelledby="claim-review-title">
      <h3 id="claim-review-title" className={SUB_TITLE}>
        A rejection waits for your approval
      </h3>
      <RejectRequestFacts order={order} mine={false} />
      <p className={HINT}>
        Approving rejects the claim with that reason and lets the release to the seller go ahead.
        Declining keeps the claim open and the money held.
      </p>
      <form action={actions.approve} className={STEP_FORM}>
        <Hidden order={order} />
        <input type="hidden" name="requestedAt" value={request.requestedAt} />
        <Button type="submit" variant="danger">
          Approve the rejection
        </Button>
      </form>
      <form action={actions.decline} className={STEP_FORM}>
        <Hidden order={order} />
        <input type="hidden" name="requestedAt" value={request.requestedAt} />
        <NoteField label="Why you decline it" />
        <Button type="submit" variant="secondary">
          Decline the rejection
        </Button>
      </form>
    </section>
  );
}

/** SVC-8: the asker waits for another Ops member, and may withdraw the request. */
function OwnRejectRequest({ order, actions }: { order: ClaimOrder; actions: ClaimActions }) {
  const request = order.claimRejectRequest;
  if (!request) return null;
  return (
    <section id="claim" data-ds className={STEP} aria-labelledby="claim-own-title">
      <h3 id="claim-own-title" className={SUB_TITLE}>
        Waiting for a second Ops member
      </h3>
      <RejectRequestFacts order={order} mine />
      <p className={HINT}>
        Another Ops member approves or declines it; you cannot approve your own request.
      </p>
      <form action={actions.decline} className={STEP_FORM}>
        <Hidden order={order} />
        <input type="hidden" name="requestedAt" value={request.requestedAt} />
        <input type="hidden" name="withdraw" value="true" />
        <NoteField label="Why you withdraw it" />
        <Button type="submit" variant="secondary">
          Withdraw my request
        </Button>
      </form>
    </section>
  );
}

/**
 * Q6: accept lines for Finance to refund from the disputed hold, or ask to reject the claim, which
 * a second Ops member approves before the release goes ahead (SVC-8).
 */
function ResolveClaimForm({ order, actions }: { order: ClaimOrder; actions: ClaimActions }) {
  const claim = order.claim;
  if (!claim) return null;
  return (
    <form id="claim" data-ds action={actions.resolve} className={STEP_FORM}>
      <Hidden order={order} />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Decision</legend>
        <label className={CHECK}>
          <input type="radio" name="outcome" value="reject" required className={CHECK_BOX} />
          <span>Ask to reject: another Ops member approves it, then the release goes ahead</span>
        </label>
        <label className={CHECK}>
          <input type="radio" name="outcome" value="refund" className={CHECK_BOX} />
          <span>Accept and refund the quantities below</span>
        </label>
      </fieldset>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Quantities to refund (used only when accepting)</legend>
        <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          {claim.lines.map((l) => (
            <Input
              key={l.lineNo}
              label={`${describeLine(order, l.lineNo)} (line ${l.lineNo}), claimed ${l.quantity}`}
              name={`accept-${l.lineNo}`}
              type="number"
              min={0}
              max={l.quantity}
              step={1}
              defaultValue={String(l.quantity)}
            />
          ))}
        </div>
      </fieldset>
      <NoteField
        label="Note for the record (a rejection’s is the reason the customer is given)"
        rows={3}
      />
      <Button type="submit">Record decision</Button>
    </form>
  );
}

/** Q6, SVC-8: what the signed-in Ops member may do with the claim (lib/orders `claimReview`). */
export function ClaimDecision({
  order,
  review,
  actions,
}: {
  order: ClaimOrder;
  review: ClaimReview | null;
  actions: ClaimActions;
}) {
  switch (review) {
    case 'decide':
      return <ResolveClaimForm order={order} actions={actions} />;
    case 'approve':
      return <ApproveRejectForms order={order} actions={actions} />;
    case 'own':
      return <OwnRejectRequest order={order} actions={actions} />;
    case 'view':
      return <p className={HINT}>Your role can see this claim but not decide it.</p>;
    default:
      return null;
  }
}
