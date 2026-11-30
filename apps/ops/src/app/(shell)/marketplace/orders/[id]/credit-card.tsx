// An order on its supplier's own credit, beside its money (docs/design/supplier-credit.md §6, D15;
// TD-17): the account between the supplier and the buying business, its state and figures, this
// order's entry (what it came to, paid, given back, owed and its due day), and the account's other
// open orders and recent payments. Read only: the book is the supplier's, and Ops never record a
// payment or change a limit here. Shown only for an order placed on credit.
import { CODE, HINT } from '../../../../../components/ds';
import { Badge, Card } from '../../../../../components/kit';
import { rupees } from '../../../../../lib/money';
import { moment } from '../../../../../lib/orders';
import {
  accountLine,
  ACCOUNT_STATE,
  entryLine,
  STANDING,
  type CreditDetail,
} from '../../../../../lib/supplier-credit';

// i18n-ignore: class names
const PLAIN_LIST = 'flex flex-col gap-2 text-sm';

export function SupplierCreditCard({
  orderId,
  detail,
}: {
  orderId: string;
  /** Null when the account could not be read. */
  detail: CreditDetail | null;
}) {
  if (!detail) {
    return (
      <Card id="supplier-credit" title="Supplier credit" description="On the supplier’s credit.">
        <p className={HINT}>The credit account cannot be read just now.</p>
      </Card>
    );
  }
  const { account } = detail;
  const state = ACCOUNT_STATE[account.status];
  const entry = detail.entries.find((e) => e.orderId === orderId) ?? null;
  const others = detail.entries.filter((e) => e.orderId !== orderId && BigInt(e.owedPaise) > 0n);
  return (
    <Card
      id="supplier-credit"
      title="Supplier credit"
      description={`${account.supplierName ?? 'The supplier'} to ${account.buyerName ?? 'the business'}: paid to the supplier directly, never through us.`}
      actions={<Badge tone={state.tone}>{state.text}</Badge>}
    >
      <ul className={PLAIN_LIST}>
        <li>
          {accountLine(account)} · <code className={CODE}>{account.id}</code>
        </li>
        {account.pausedReason ? <li>Paused: {account.pausedReason}</li> : null}
        {entry ? (
          <li className="flex flex-wrap items-center gap-2">
            <Badge tone={STANDING[entry.standing].tone}>{STANDING[entry.standing].text}</Badge>
            <span>This order: {entryLine(entry)}</span>
          </li>
        ) : (
          <li>This order has no entry on the account.</li>
        )}
      </ul>
      {others.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className={HINT}>Other orders open on the account:</p>
          <ul className={PLAIN_LIST}>
            {others.map((e) => (
              <li key={e.id}>
                <code className={CODE}>{e.orderId}</code> · {STANDING[e.standing].text} ·{' '}
                {entryLine(e)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {detail.payments.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className={HINT}>Payments the supplier recorded:</p>
          <ul className={PLAIN_LIST}>
            {detail.payments.slice(0, 5).map((p) => (
              <li key={p.id}>
                {rupees(p.amountPaise)} received {p.receivedOn} ({p.method.replaceAll('_', ' ')})
                {p.status === 'reversed' ? `, reversed: ${p.reverseReason ?? ''}` : ''}
                {p.flaggedAt ? `; the business says it is not theirs (${moment(p.flaggedAt)})` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
