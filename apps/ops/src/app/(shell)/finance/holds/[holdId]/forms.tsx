// Finance's actions on a hold: refund (to a second approver when disputed, said before sending),
// and mark or clear a dispute. Each form comes back to the hold with a notice or the refusal.
// In the admin's look (TF-UI-30): each a kit Card, its anchor (`#refund`, `#dispute`) kept.
import { randomUUID } from 'node:crypto';
import { Alert, CODE, STEP_FORM } from '../../../../../components/ds';
import { Button, Card, Input } from '../../../../../components/kit';
import { rupees, rupeesInput } from '../../../../../lib/money';
import { moment } from '../../../../../lib/orders';
import { clearDispute, disputeHold, refundHold } from './actions';

export function RefundForm({
  holdId,
  disputed,
  remainingPaise,
  paidLeftPaise,
  contributionLeftPaise,
}: {
  holdId: string;
  disputed: boolean;
  remainingPaise: string;
  /** What the customer paid and has not had back (promotions.md P5). */
  paidLeftPaise: string;
  /** What is left of the platform's contribution for a promotion; "0" without one. */
  contributionLeftPaise: string;
}) {
  const promoted = contributionLeftPaise !== '0';
  return (
    <div id="refund" className="scroll-mt-6">
      <Card
        title="Refund"
        description={
          promoted
            ? `Up to ${rupees(paidLeftPaise)} the customer paid is left to refund to their payment method, and ${rupees(contributionLeftPaise)} of the platform’s contribution to return.`
            : `Up to ${rupees(remainingPaise)} is left to refund, to the customer’s payment method.`
        }
      >
        {disputed && (
          <Alert tone="danger" role="note">
            <strong>Second approver.</strong> This hold is disputed: the refund waits in Approvals
            until another Finance person approves it, and only then is it sent.
          </Alert>
        )}
        <form action={refundHold} className={STEP_FORM}>
          <input type="hidden" name="holdId" value={holdId} />
          {/* A new key on every render: submitting this form twice refunds once. */}
          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
          <Input
            label="Amount in rupees"
            name="amount"
            required
            inputMode="decimal"
            // The whole of what is left: on a promoted hold that is more than the customer paid, so
            // Payments refuses it (REFUND_EXCEEDS_PAID) until the platform's part is entered below.
            defaultValue={rupeesInput(remainingPaise)}
            hint={
              promoted
                ? `What goes back to the customer’s payment method: at most ${rupees(paidLeftPaise)}. The platform’s part goes in the field below.`
                : undefined
            }
            fieldClassName="w-full"
          />
          {promoted && (
            <Input
              label="Platform’s contribution back, rupees (optional)"
              name="contribution"
              inputMode="decimal"
              hint="This part goes back to the platform, not to the customer: it is what the platform paid of this order for a promotion. Give the share on the lines refunded, or all of it for the whole hold. For an accepted claim, the order page shows the claim’s contribution to enter here. Empty or 0 for none."
              fieldClassName="w-full"
            />
          )}
          <Input
            label="Reason"
            name="reason"
            required
            minLength={3}
            maxLength={200}
            fieldClassName="w-full"
          />
          <Button type="submit" variant={disputed ? 'secondary' : 'danger'}>
            {disputed ? 'Ask for approval' : 'Refund now'}
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** An open dispute on the hold, as Payments reports it. */
export interface OpenDispute {
  disputeRef: string;
  openedBy: string;
  openedAt: string;
}

/**
 * The hold's open disputes, each cleared on its own by Finance (`canClear`), and a form to raise
 * one more while the hold is held (`canRaise`). The hold stays frozen while any is open.
 */
export function DisputeForm({
  holdId,
  disputes,
  canRaise,
  canClear,
}: {
  holdId: string;
  disputes: readonly OpenDispute[];
  canRaise: boolean;
  canClear: boolean;
}) {
  return (
    <div id="dispute" className="flex min-w-0 scroll-mt-6 flex-col gap-6">
      {disputes.length > 0 && (
        <Card
          title="Disputes"
          description="Nothing releases the hold while any of these is open. Clearing all of them lets it be released or refunded in one step again."
        >
          <ul className="flex flex-col divide-y divide-border">
            {disputes.map((d) => (
              <li
                key={`${d.openedBy}:${d.disputeRef}`}
                className="flex flex-col items-start gap-2 py-3 text-sm [overflow-wrap:anywhere] text-ink first:pt-0 last:pb-0"
              >
                <span>
                  <code className={CODE}>{d.disputeRef}</code> raised by{' '}
                  <code className={CODE}>{d.openedBy}</code> {moment(d.openedAt)}
                </span>
                {canClear && (
                  <form action={clearDispute}>
                    <input type="hidden" name="holdId" value={holdId} />
                    <input type="hidden" name="disputeRef" value={d.disputeRef} />
                    <Button type="submit" variant="secondary">
                      Clear {d.disputeRef}
                    </Button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {canRaise && (
        <Card
          title="Mark disputed"
          description="A disputed hold is not released, and a refund of it needs a second approver. Only Finance can clear a dispute."
        >
          <form action={disputeHold} className={STEP_FORM}>
            <input type="hidden" name="holdId" value={holdId} />
            <Input
              label="Dispute reference"
              name="disputeRef"
              required
              maxLength={64}
              pattern="[A-Za-z0-9_\-]{1,64}"
              fieldClassName="w-full"
            />
            <Button type="submit" variant="secondary">
              Mark disputed
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
