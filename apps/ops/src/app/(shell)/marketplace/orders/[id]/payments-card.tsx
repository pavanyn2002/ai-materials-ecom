// A marketplace order's money as Ops work it (docs/design/payment-visibility.md §6; plan
// TD-12): the buyer's and the supplier's state, what the latest check against Payments found and
// since when, with its exception in the workspace, "Check again" (commerce:manage), and what the
// supplier owes back for a return refunded after it was paid, decided with the claims permission.
// A checkout paid by bank transfer lists each transfer its account received and what became of it
// (material-bank-transfer.md T12, TD-13). An order placed with a deposit shows the buyer's separate
// figures, its balance and the payments that funded its hold (partial-payments.md D11, TD-16). An
// order on the supplier's own credit says so in place of the states (supplier-credit.md, TD-17).
// The supplier's payouts with the bank's UTR, the accepted goods paid out in parts, and a recovery
// set off against the supplier's payouts, which Finance writes off, not Ops (money-edges.md, FG-12).
import { CODE, HINT, cn } from '../../../../../components/ds';
import { Button, Card, Input, Select, TextArea } from '../../../../../components/kit';
import {
  balanceLine,
  BUYER_STATE,
  CREDIT_OUTCOME,
  FINDING_TEXT,
  holdPaymentLine,
  isSetOff,
  partReleaseLine,
  SUPPLIER_STATE,
  supplierPayoutLine,
  type OrderPayments,
} from '../../../../../lib/order-payments';
import { rupees } from '../../../../../lib/money';
import { age, moment } from '../../../../../lib/orders';
import { checkPayments, decideRecovery } from './actions';

/** Items one under the other. */
// i18n-ignore: class names
const PLAIN_LIST = 'flex flex-col gap-2 text-sm';

export function PaymentsCard({
  orderId,
  view,
  canCheck,
  canDecide,
}: {
  orderId: string;
  /** Null when Payments could not be read. */
  view: OrderPayments | null;
  canCheck: boolean;
  canDecide: boolean;
}) {
  const now = new Date();
  const check = canCheck ? (
    <form action={checkPayments}>
      <input type="hidden" name="orderId" value={orderId} />
      <Button type="submit" variant="secondary" size="sm">
        Check again
      </Button>
    </form>
  ) : null;
  if (!view) {
    return (
      <Card
        id="money"
        title="Money"
        description="Payments cannot be read just now."
        actions={check}
      >
        <p className={HINT}>Refresh in a moment.</p>
      </Card>
    );
  }
  const findings = view.check?.findings ?? [];
  // M2: a recovery set off against the supplier's payouts is Finance's (SET_OFF_OPEN).
  const open = view.recoveries.filter((r) => r.status === 'open' && !isSetOff(r));
  const { partReleases, payouts } = view.supplier;
  return (
    <Card
      id="money"
      title="Money"
      description={
        view.buyer.supplierCredit
          ? // TD-17: no money passes; the buyer pays the supplier directly (see Supplier credit).
            'On the supplier’s own credit: the buyer pays the supplier directly; nothing is held or paid out here.'
          : `Buyer: ${BUYER_STATE[view.buyer.state]}. Seller: ${SUPPLIER_STATE[view.supplier.state]}.`
      }
      actions={check}
    >
      <ul className={PLAIN_LIST}>
        <li>
          Paid {rupees(view.buyer.paidPaise)}, refund asked {rupees(view.buyer.refundPendingPaise)},
          refunded {rupees(view.buyer.refundedPaise)} · payment{' '}
          <code className={CODE}>{view.buyer.paymentRef}</code>
        </li>
        <li>
          Buyer’s money: held for the order {rupees(view.buyer.allocatedPaise)}, being returned{' '}
          {rupees(view.buyer.unappliedPaise)}, refundable {rupees(view.buyer.refundablePaise)},
          still to pay {rupees(view.buyer.outstandingPaise)}
        </li>
        {view.buyer.balance ? <li>{balanceLine(view.buyer.balance)}</li> : null}
        <li>
          Held {rupees(view.supplier.heldPaise)}, payout pending{' '}
          {rupees(view.supplier.payoutPendingPaise)}, paid out {rupees(view.supplier.paidPaise)}
          {view.supplier.owedBackPaise !== '0'
            ? `, owed back ${rupees(view.supplier.owedBackPaise)}`
            : ''}
        </li>
        {view.supplier.reasons.map((r) => (
          <li key={r.reason}>
            Waiting for {r.reason.replaceAll('_', ' ')} since {moment(r.since)}
          </li>
        ))}
      </ul>
      {view.check ? (
        <div className="flex flex-col gap-2">
          <p className={HINT}>
            Checked against Payments {moment(view.check.checkedAt)}
            {view.check.recovered > 0
              ? `; a stuck refund handed back ${view.check.recovered} time(s)`
              : ''}
            .
          </p>
          {findings.length === 0 ? (
            <p className="text-sm">Payments and the order agree.</p>
          ) : (
            <ul className={PLAIN_LIST}>
              {findings.map((f) => (
                <li key={`${f.code}-${f.ref ?? ''}`}>
                  <strong>{f.code.replaceAll('_', ' ')}</strong> ({age(f.since, now)}
                  {f.ref ? (
                    <>
                      , <code className={CODE}>{f.ref}</code>
                    </>
                  ) : null}
                  ): {FINDING_TEXT[f.code]}
                </li>
              ))}
            </ul>
          )}
          {view.exceptionId ? (
            <p className={HINT}>
              In the exception workspace as <code className={CODE}>{view.exceptionId}</code>.
            </p>
          ) : null}
        </div>
      ) : (
        <p className={HINT}>Not checked against Payments yet.</p>
      )}
      {partReleases.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className={HINT}>Accepted goods paid out while the rest waited:</p>
          <ul className={PLAIN_LIST}>
            {partReleases.map((p) => (
              <li key={p.seq}>{partReleaseLine(p)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {payouts.length > 0 ? (
        <ul className={PLAIN_LIST} aria-label="Payouts to the seller">
          {payouts.map((p) => (
            <li key={p.id}>
              {supplierPayoutLine(p)} · <code className={CODE}>{p.id}</code>
            </li>
          ))}
        </ul>
      ) : null}
      {view.holdPayments.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className={HINT}>Payments into the order’s hold:</p>
          <ul className={PLAIN_LIST}>
            {view.holdPayments.map((p) => (
              <li key={p.intentId}>
                {holdPaymentLine(p)} · <code className={CODE}>{p.intentId}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.transfer ? (
        <div className="flex flex-col gap-2">
          <p className={HINT}>
            Paid by bank transfer
            {view.transfer.credits.length === 0 ? '; nothing has arrived yet.' : ':'}
          </p>
          {view.transfer.credits.length > 0 ? (
            <ul className={PLAIN_LIST}>
              {view.transfer.credits.map((c) => (
                <li key={c.id}>
                  {rupees(c.amountPaise)} on {moment(c.receivedAt)}: {CREDIT_OUTCOME[c.outcome]}
                  {c.refund
                    ? ` (${rupees(c.refund.amountPaise)} back, ${c.refund.status.replaceAll('_', ' ')})`
                    : ''}
                  {c.utr ? ` · UTR ${c.utr}` : ''} · <code className={CODE}>{c.id}</code>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {view.recoveries.length > 0 ? (
        <ul className={PLAIN_LIST}>
          {view.recoveries.map((r) => (
            <li key={r.id}>
              Owed back {rupees(r.amountPaise)} for return{' '}
              <code className={CODE}>{r.returnId}</code>: {r.status}
              {r.reference ? ` (${r.reference})` : ''}
              {r.status === 'open' ? `, open ${age(r.openedAt, now)}` : ''}
              {r.setOffId ? (
                <>
                  {' '}
                  · set off against the seller’s payouts as{' '}
                  <code className={CODE}>{r.setOffId}</code> (Finance › Set-offs)
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canDecide
        ? open.map((r) => (
            <form
              key={r.id}
              action={decideRecovery}
              className={cn('flex flex-col gap-3 border-t border-border pt-4')}
            >
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="recoveryId" value={r.id} />
              <Select
                label={`Recovery of ${rupees(r.amountPaise)}`}
                name="decision"
                options={[
                  { value: 'recovered', label: 'Recovered from the seller' },
                  { value: 'waived', label: 'Waived' },
                ]}
              />
              <Input
                label="Reference (needed when recovered)"
                name="reference"
                minLength={3}
                maxLength={100}
              />
              <TextArea label="Note" name="note" required minLength={3} maxLength={500} rows={2} />
              <Button type="submit" size="sm">
                Record the decision
              </Button>
            </form>
          ))
        : null}
    </Card>
  );
}
