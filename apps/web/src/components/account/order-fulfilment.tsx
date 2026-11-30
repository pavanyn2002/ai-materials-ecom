// One seller's part of a shop order: its delivery updates and extra charges (docs/design/
// supplier-fulfilment.md F6, F7; plan TD-09). A delay with the date now expected, a delivery
// attempt that failed, and each extra charge the seller asked for, which the buyer approves or
// declines; nothing is owed for one until approved. Left out when there is nothing to say.
import type { ReactNode } from 'react';
import {
  approveExtra,
  declineExtra,
} from '../../app/account/(signed-in)/orders/fulfilment-actions';
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';
import { requestLocale, serverT } from '../../i18n/server';
import { calendarDay, rupees } from '../../lib/account/format';
import {
  extraKindText,
  extraStatusText,
  hasFulfilmentNews,
  troubleText,
  type FulfilmentNotice,
  type OrderFulfilmentView,
} from '../../lib/account/fulfilment';
import { cta } from '../ds/styles';
import { Actions, Notice, Panel, SUBHEAD } from './ds';

export function OrderFulfilment({
  checkoutId,
  fulfilment,
  notice,
}: {
  checkoutId: string;
  fulfilment: OrderFulfilmentView;
  /** What the buyer just did here, from the page's address. */
  notice: FulfilmentNotice | null;
}) {
  const t = serverT(accountFulfilment);
  const locale = requestLocale();
  if (!hasFulfilmentNews(fulfilment)) return null;
  const told = {
    approved: t('extraApproved'),
    declined: t('extraDeclined'),
    decided: t('extraDecided'),
    failed: t('extraFailed'),
  };
  const troubles = fulfilment.troubles.flatMap((trouble) => {
    const line = troubleText(trouble.kind, locale);
    return line ? [{ key: trouble.kind, line }] : [];
  });
  return (
    <Panel id={`updates-${fulfilment.orderId}`} title={t('fulfilmentTitle')}>
      {notice ? (
        <Notice tone={notice === 'approved' || notice === 'declined' ? 'success' : 'danger'}>
          {told[notice]}
        </Notice>
      ) : null}
      {fulfilment.expectedDate ? (
        <p className="text-sm text-ink">
          {t('delayed', {
            date: calendarDay(fulfilment.expectedDate),
            reason: fulfilment.delayReason ?? '',
          })}
        </p>
      ) : null}
      {troubles.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm text-ink">
          {troubles.map((trouble) => (
            <li key={trouble.key}>{trouble.line}</li>
          ))}
        </ul>
      ) : null}
      {fulfilment.extras.length > 0 ? (
        <>
          <h3 className={SUBHEAD}>{t('extrasTitle')}</h3>
          <p className="text-sm text-ink-muted">{t('extrasHint')}</p>
          <ul className="flex flex-col gap-3">
            {fulfilment.extras.map((extra) => {
              const kind = extraKindText(extra.kind, locale);
              const amount = rupees(extra.amountPaise);
              const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;
              return (
                <li
                  key={extra.id}
                  className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3 text-sm text-ink"
                >
                  <span className="break-words">
                    {t('extraLine', { kind, amount, reason: extra.reason })}
                  </span>
                  <span className="font-medium">{extraStatusText(extra.status, locale)}</span>
                  {extra.status === 'proposed' ? (
                    <Actions>
                      <form action={approveExtra}>
                        <input type="hidden" name="checkoutId" value={checkoutId} />
                        <input type="hidden" name="orderId" value={fulfilment.orderId} />
                        <input type="hidden" name="extraId" value={extra.id} />
                        <button type="submit" className={cta('brand', 'sm')}>
                          {t.rich('approve', { kind, amount, hidden })}
                        </button>
                      </form>
                      <form action={declineExtra}>
                        <input type="hidden" name="checkoutId" value={checkoutId} />
                        <input type="hidden" name="orderId" value={fulfilment.orderId} />
                        <input type="hidden" name="extraId" value={extra.id} />
                        <button type="submit" className={cta('outline', 'sm')}>
                          {t.rich('decline', { kind, amount, hidden })}
                        </button>
                      </form>
                    </Actions>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </Panel>
  );
}
