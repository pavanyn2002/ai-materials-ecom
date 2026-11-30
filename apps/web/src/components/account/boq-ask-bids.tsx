// TD-03 on a BOQ's page (docs/design/rfqs.md §10.1), in the site's look: ask sellers to bid on the
// BOQ's matched rows not yet in a cart, a request or an order, one item per product; the request
// is the BOQ owner's (a business's BOQ makes a business's request). Server-rendered form.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { askForBids } from '../../app/account/(signed-in)/boqs/actions';
import { earliestWantedBy } from '../../lib/account/rfqs';
import type { BoqView } from '../../lib/account/types';
import { tradeBoqs } from '../../i18n/messages/trade-boqs';
import { serverT } from '../../i18n/server';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { FIELD_ROW, FORM, Muted, INLINE_LINK } from './ds';
import { DeliverTo, type RfqAddress } from './rfq-view';

export function BoqAskForBids({
  boq,
  addresses,
  attempt,
  now = new Date(),
}: {
  boq: Pick<BoqView, 'id' | 'buyerOrgId'>;
  addresses: readonly RfqAddress[];
  attempt: string;
  now?: Date;
}) {
  const t = serverT(tradeBoqs);
  if (addresses.length === 0) {
    return (
      <Muted>
        <Link href="/account/addresses" className={INLINE_LINK}>
          {t('askBidsAddressFirst')}
        </Link>
      </Muted>
    );
  }
  return (
    <form action={askForBids} className={FORM}>
      <input type="hidden" name="boqId" value={boq.id} />
      <input type="hidden" name="attempt" value={attempt} />
      <DeliverTo addresses={addresses} />
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('askBidsWantedBy')}</span>
          <input
            className={CONTROL}
            name="wantedBy"
            type="date"
            min={earliestWantedBy(now)}
            required
          />
        </label>
      </div>
      <label className={FIELD}>
        <span>{t('askBidsNote')}</span>
        <textarea className={CONTROL} name="note" rows={2} maxLength={1000} />
      </label>
      <p className={HINT}>{t('askBidsHint')}</p>
      <button type="submit" className={cn(cta('outline', 'md'), 'self-start')}>
        {t('askBids')}
      </button>
      {boq.buyerOrgId ? (
        <Muted>
          <Link href={`/account/rfqs?for=${boq.buyerOrgId}`} className={INLINE_LINK}>
            {t('askBidsBusinessList')}
          </Link>
        </Muted>
      ) : null}
    </form>
  );
}
