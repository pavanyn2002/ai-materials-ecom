// A seller's part's payment on the buyer's order page (docs/design/payment-visibility.md Y1, Y3;
// plan TD-12): where the money stands (waiting, paid, a refund on its way, refunded), what the
// part cost, paid, still to pay and refunds asked and back, each refund's state with its date, the
// payment reference, and the invoice and credit notes by number (their PDFs are with the part).
// A part waiting for a bank transfer says until when, and a returned payment says why (TD-13).
// A part placed with a deposit shows the separate figures, its balance with its day and state,
// and "Pay the balance" while core-api says it may be paid (partial-payments.md D11, TD-16).
// A part on the supplier's own credit says what is owed to the supplier and by when, never "paid"
// (supplier-credit.md §4, TD-17).
import { randomUUID } from 'node:crypto';
import { payBalance } from '../../app/account/(signed-in)/orders/actions';
import { cta } from '../ds/styles';
import { accountPayment } from '../../i18n/messages/account-payment';
import { serverT } from '../../i18n/server';
import { calendarDay, moment, rupees } from '../../lib/account/format';
import {
  BALANCE_RULE_KEYS,
  BALANCE_STATE_KEYS,
  balanceDay,
  balanceOwed,
  figureRows,
  percentOf,
  type BalanceView,
} from '../../lib/account/deposit';
import {
  DOCUMENT_KEYS,
  listedDocuments,
  paymentStateKey,
  REFUND_STATE_KEYS,
  RETURNED_KEYS,
  someMoney,
  type OrderPaymentView,
} from '../../lib/account/payment';
import { tradeSupplierCredit } from '../../i18n/messages/trade-supplier-credit';
import { orderCreditKey } from '../../lib/account/supplier-credit';
import { Facts, Muted, Panel, SUBHEAD } from './ds';

/** A deposit order's balance: what was paid first, what is owed and by when, and paying it. */
function Balance({ view, balance }: { view: OrderPaymentView; balance: BalanceView }) {
  const t = serverT(accountPayment);
  const due = balanceDay(balance);
  return (
    <>
      <h3 className={SUBHEAD}>{t('balanceTitle')}</h3>
      <p
        className="text-sm font-semibold text-ink"
        data-slot="order-balance"
        data-state={balance.state}
      >
        {t(BALANCE_STATE_KEYS[balance.state], {
          when: balance.paidAt ? moment(balance.paidAt) : '',
        })}
      </p>
      <Facts
        items={[
          {
            key: 'deposit',
            label: t('depositLabel', { percent: percentOf(balance.percentBps) }),
            value: rupees(balance.depositPaise),
          },
          { key: 'balance', label: t('balanceLabel'), value: rupees(balance.balancePaise) },
          ...(due
            ? [
                {
                  key: 'due',
                  label: t('balanceDueLabel'),
                  value:
                    due.key === 'balanceDueBy' ? t(due.key, { when: moment(due.at) }) : t(due.key),
                },
              ]
            : []),
        ]}
      />
      {balanceOwed(balance) ? <Muted>{t(BALANCE_RULE_KEYS[balance.dueRule])}</Muted> : null}
      {balance.payable ? (
        <form action={payBalance}>
          <input type="hidden" name="checkoutId" value={view.checkoutId} />
          <input type="hidden" name="orderId" value={view.orderId} />
          <input type="hidden" name="attempt" value={randomUUID()} />
          <button type="submit" className={cta('signal', 'lg')}>
            {t('payBalance', { amount: rupees(balance.balancePaise) })}
          </button>
        </form>
      ) : null}
    </>
  );
}

export function OrderPayment({ view }: { view: OrderPaymentView | null }) {
  const t = serverT(accountPayment);
  if (!view) {
    return (
      <Panel id="payment-unavailable" title={t('title')}>
        <Muted>{t('unavailable')}</Muted>
      </Panel>
    );
  }
  // supplier-credit.md §4 (TD-17): an order on the supplier's credit is owed to the supplier,
  // never paid here: its own figures and sentence in place of the payment's.
  const credit = view.supplierCredit;
  const tc = serverT(tradeSupplierCredit);
  const creditAmounts = credit
    ? [
        { key: 'cost', label: t('costLabel'), value: rupees(view.orderPaise) },
        {
          key: 'paid-supplier',
          label: tc('payment.paidToSupplier'),
          value: rupees(credit.paidPaise),
        },
        { key: 'owed', label: tc('col.owed'), value: rupees(credit.owedPaise) },
      ]
    : null;
  const amounts = creditAmounts ?? [
    { key: 'cost', label: t('costLabel'), value: rupees(view.orderPaise) },
    // TD-16 (P-I5): paid, held for the part, being returned, refundable and still to pay.
    ...figureRows(view).map((row) => ({
      key: row.key,
      label: t(row.label),
      value: rupees(row.paise),
    })),
    ...(someMoney(view.refundPendingPaise)
      ? [
          {
            key: 'pending',
            label: t('refundPendingLabel'),
            value: rupees(view.refundPendingPaise),
          },
        ]
      : []),
    ...(someMoney(view.refundedPaise)
      ? [{ key: 'refunded', label: t('refundedLabel'), value: rupees(view.refundedPaise) }]
      : []),
    ...(someMoney(view.duplicatePaise)
      ? [{ key: 'duplicate', label: t('duplicateLabel'), value: rupees(view.duplicatePaise) }]
      : []),
    ...(someMoney(view.extrasPaise)
      ? [{ key: 'extras', label: t('extrasLabel'), value: rupees(view.extrasPaise) }]
      : []),
  ];
  const documents = listedDocuments(view);
  return (
    <Panel id={`payment-${view.orderId}`} title={t('title')}>
      {credit ? (
        <p
          className="text-sm font-semibold text-ink"
          data-slot="order-credit"
          data-standing={credit.standing}
        >
          {tc(orderCreditKey(credit), {
            amount: rupees(credit.owedPaise),
            date: credit.dueOn ? calendarDay(credit.dueOn) : '',
          })}
        </p>
      ) : (
        <p className="text-sm font-semibold text-ink">
          {t(paymentStateKey(view), { when: view.payBy ? moment(view.payBy) : '' })}
        </p>
      )}
      <Facts items={amounts} />
      {credit ? (
        <Muted>{tc('payment.hint')}</Muted>
      ) : (
        <Muted>{t('paymentRef', { ref: view.paymentRef })}</Muted>
      )}
      {view.balance ? <Balance view={view} balance={view.balance} /> : null}
      {!credit && view.refunds.length > 0 ? (
        <>
          <h3 className={SUBHEAD}>{t('refundsTitle')}</h3>
          <ul className="flex flex-col gap-1 text-sm text-ink">
            {view.refunds.map((r) => (
              <li key={`${r.ref}-${r.status}`}>
                {t(r.returnedAs ? RETURNED_KEYS[r.returnedAs] : 'refundItem', {
                  amount: rupees(r.amountPaise),
                  state: t(REFUND_STATE_KEYS[r.status], {
                    when: moment(
                      r.status === 'settled' && r.settledAt ? r.settledAt : r.requestedAt,
                    ),
                  }),
                })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {documents.length > 0 ? (
        <>
          <h3 className={SUBHEAD}>{t('documentsTitle')}</h3>
          <ul className="flex flex-col gap-1 text-sm text-ink">
            {documents.map((d) => (
              <li key={d.id}>
                {t(DOCUMENT_KEYS[d.kind]!, { number: d.number })} · {rupees(d.totalPaise)} ·{' '}
                {t('issuedOn', { when: moment(d.issuedAt) })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Panel>
  );
}
