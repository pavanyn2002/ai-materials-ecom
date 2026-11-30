// One seller's part of a shop order delivered by the seller itself: the buyer's delivery code for
// each delivery still on the road (docs/design/own-delivery.md D1–D5, §6, FG-14). The buyer gives
// it to the driver at the site; a locked code shows no digits and a new one is asked. Left out
// when the order has no code to give.
import { renewDeliveryCode } from '../../app/account/(signed-in)/orders/delivery-code-actions';
import { accountDeliveryCodes } from '../../i18n/messages/account-delivery-codes';
import { serverT } from '../../i18n/server';
import {
  spaced,
  type DeliveryCodeNotice,
  type DeliveryCodesView,
} from '../../lib/account/delivery-codes';
import { cta } from '../ds/styles';
import { Notice, Panel, SUBHEAD } from './ds';

export function OrderDeliveryCodes({
  checkoutId,
  orderId,
  view,
  notice,
}: {
  checkoutId: string;
  orderId: string;
  view: DeliveryCodesView | null;
  notice: DeliveryCodeNotice | null;
}) {
  const t = serverT(accountDeliveryCodes);
  if (!view || view.policy === 'off' || view.codes.length === 0) return null;
  return (
    <Panel id={`delivery-${orderId}`} title={t('title')}>
      {notice ? (
        <Notice tone={notice === 'renewed' ? 'success' : 'danger'}>{t(notice)}</Notice>
      ) : null}
      <p className="text-sm text-ink-muted">{t('lede')}</p>
      {view.policy === 'required' ? <p className="text-sm text-ink">{t('required')}</p> : null}
      <ul className="flex flex-col gap-3">
        {view.codes.map((c) => (
          <li key={c.targetId} className="flex flex-col gap-1">
            <span className={SUBHEAD}>
              {c.seq === null ? t('whole') : t('part', { seq: c.seq })}
            </span>
            {c.state === 'active' && c.code ? (
              <span className="font-mono text-2xl tracking-widest text-ink" aria-live="polite">
                {spaced(c.code)}
              </span>
            ) : null}
            {c.state === 'locked' ? <span className="text-sm text-ink">{t('locked')}</span> : null}
            {c.state === 'confirmed' ? (
              <span className="text-sm text-ink-muted">{t('confirmed')}</span>
            ) : null}
            {c.state !== 'confirmed' && c.issuesLeft > 0 ? (
              <form action={renewDeliveryCode}>
                <input type="hidden" name="checkoutId" value={checkoutId} />
                <input type="hidden" name="orderId" value={orderId} />
                <input type="hidden" name="targetId" value={c.targetId} />
                <button type="submit" className={cta('outline', 'sm')}>
                  {t('renew')}
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
