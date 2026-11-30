// One seller's part of a shop order: how it comes, as chosen at checkout (docs/design/
// buyer-transport.md T12–T15; TD-30): the way, its vehicle and earliest slot, the freight as paid,
// each ask to change it with the supplier's answer, and a form to ask for another of the seller's
// ways while nothing has left. Left out when the order was placed without a choice.
import {
  askTransportChange,
  withdrawTransportChange,
} from '../../app/account/(signed-in)/orders/transport-actions';
import { accountTransport } from '../../i18n/messages/account-transport';
import { requestLocale, serverT } from '../../i18n/server';
import { calendarDay, rupees } from '../../lib/account/format';
import {
  askable,
  askValue,
  orderTransportWords,
  wayText,
  type OrderTransport as OrderTransportView,
  type TransportNotice,
} from '../../lib/account/transport';
import { CONTROL, FIELD, cta } from '../ds/styles';
import { Actions, FORM, Muted, Notice, Panel, SUBHEAD } from './ds';

function Ids({ checkoutId, orderId }: { checkoutId: string; orderId: string }) {
  return (
    <>
      <input type="hidden" name="checkoutId" value={checkoutId} />
      <input type="hidden" name="orderId" value={orderId} />
    </>
  );
}

export function OrderTransport({
  checkoutId,
  orderId,
  view,
  open,
  notice,
}: {
  checkoutId: string;
  orderId: string;
  view: OrderTransportView | null;
  /** Nothing of the order has left: a change may still be asked. */
  open: boolean;
  notice: TransportNotice | null;
}) {
  if (!view) return null;
  const t = serverT(accountTransport);
  const locale = requestLocale();
  const lines = orderTransportWords(view, rupees, calendarDay, locale);
  const choices = open ? askable(view) : [];
  const waiting = view.changes.find((c) => c.status === 'asked');
  return (
    <Panel id={`transport-${orderId}`} title={t('orderTitle')}>
      {notice === 'asked' || notice === 'withdrawn' ? (
        <Notice tone="success">{t(notice === 'asked' ? 'noticeAsked' : 'noticeWithdrawn')}</Notice>
      ) : notice === 'invalid' ? (
        <Notice tone="danger">{t('noticeInvalid')}</Notice>
      ) : null}
      {lines.map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
      {waiting && open ? (
        <form action={withdrawTransportChange}>
          <Ids checkoutId={checkoutId} orderId={orderId} />
          <input type="hidden" name="changeId" value={waiting.id} />
          <button type="submit" className={cta('outline', 'sm')}>
            {t('changeWithdraw')}
          </button>
        </form>
      ) : null}
      {choices.length > 0 ? (
        <form action={askTransportChange} className={FORM}>
          <h3 className={SUBHEAD}>{t('changeTitle')}</h3>
          <Ids checkoutId={checkoutId} orderId={orderId} />
          <input type="hidden" name="version" value={view.version} />
          <label className={FIELD}>
            <span>{t('changeTo')}</span>
            <select name="way" className={CONTROL} required>
              {choices.map((o) => (
                <option key={askValue(o)} value={askValue(o)}>
                  {wayText(o, locale)}
                </option>
              ))}
            </select>
          </label>
          <Muted>{t('changeHint')}</Muted>
          <Actions>
            <button type="submit" className={cta('brand', 'md')}>
              {t('changeAsk')}
            </button>
          </Actions>
        </form>
      ) : null}
    </Panel>
  );
}
