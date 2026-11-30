// A material order paid by bank transfer (docs/design/material-bank-transfer.md §6; plan
// TD-13), beside the milestone's transfer panel: the parts the transfer pays, the price (and the
// goods, when held) kept until the account closes with the exact-amount rules and the warning
// before cancelling, and each transfer received with what became of it and of its return, with
// the bank's own reference (UTR) where Payments has it (FG-12).
// Everything renders on the server from core-api's view.
import type { TranslatorOf } from '../../i18n/catalogue';
import { serverT } from '../../i18n/server';
import { ordersCheckoutTransfer } from '../../i18n/messages/orders-checkout-transfer';
import {
  CREDIT_OUTCOME_KEYS,
  type CheckoutTransferView,
} from '../../lib/account/checkout-transfer';
import { moment, rupees } from '../../lib/account/format';
import { Bullets, Muted, Panel } from './ds';

// i18n-ignore: class names
const LIST = 'flex flex-col gap-1 text-sm text-ink';

/** What the transfer pays: each seller's part, then each installation. */
export function TransferParts({ view }: { view: CheckoutTransferView }) {
  const t = serverT(ordersCheckoutTransfer);
  const orders = view.parts.filter((p) => p.kind === 'order');
  const installs = view.parts.filter((p) => p.kind === 'installation');
  return (
    <Panel id="transfer-parts" title={t('partsTitle')}>
      <ul className={LIST}>
        {orders.map((p, i) => (
          <li key={p.orderId}>{t('partOrder', { n: i + 1, amount: rupees(p.amountPaise) })}</li>
        ))}
        {installs.map((p, i) => (
          <li key={p.jobId ?? p.orderId}>
            {t('partInstallation', { n: i + 1, amount: rupees(p.amountPaise) })}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** While the money travels: the price and goods kept, the rules, and the warning before a cancel. */
export function TransferKept({ view }: { view: CheckoutTransferView }) {
  const t = serverT(ordersCheckoutTransfer);
  return (
    <Panel id="transfer-kept" title={t('keptTitle')}>
      <Bullets
        items={[
          t('priceKept', { when: moment(view.closesAt) }),
          view.holdsStock ? t('stockKept') : t('stockNotKept'),
          t('ruleShort'),
          t('ruleExcess'),
          t('ruleLate'),
          t('ruleReturnDays'),
          t('cancelWarning'),
        ]}
      />
    </Panel>
  );
}

function returnState(status: string, t: TranslatorOf<typeof ordersCheckoutTransfer>) {
  if (status === 'completed') return t('returnDone');
  if (status === 'failed') return t('returnFailed');
  return t('returnOnWay');
}

/** Each transfer the account received, and what became of it and of its return (T12). */
export function TransferCredits({ view }: { view: CheckoutTransferView }) {
  const t = serverT(ordersCheckoutTransfer);
  return (
    <Panel id="transfer-credits" title={t('creditsTitle')}>
      {view.credits.length === 0 ? (
        <Muted>{t('noCredits')}</Muted>
      ) : (
        <ul className={LIST}>
          {view.credits.map((c) => (
            <li key={c.id}>
              {t(CREDIT_OUTCOME_KEYS[c.outcome], {
                amount: rupees(c.amountPaise),
                when: moment(c.receivedAt),
              })}
              {/* FG-12 (money-edges.md M3): what the buyer's own bank statement shows. */}
              {c.utr ? ` · ${t('utr', { utr: c.utr })}` : null}
              {c.refund
                ? ` · ${t('returnState', {
                    amount: rupees(c.refund.amountPaise),
                    state: returnState(c.refund.status, t),
                  })}`
                : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
