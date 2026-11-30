// Whom the cart is bought for (docs/design/trade-accounts.md T1, §4): the customer, or a verified
// business of theirs, priced at its tier and invoiced in its name. Shown only to customers with a
// business to choose, or whose chosen business no longer holds. In the site's look (TF-UI-40).
import Link from 'next/link';
import { chooseCartBuyer } from '../../app/actions/cart';
import { shopCart } from '../../i18n/messages/shop-cart';
import { requestLocale, serverT } from '../../i18n/server';
import {
  buyerLabel,
  buyerNoticeText,
  type BuyerNotice,
  type TradeBuyerOption,
} from '../../lib/account/trade';
import { Notice, Panel } from '../account/ds';
import { CHECK, CHECK_BOX, cta, FIELDSET, TEXT_LINK } from '../ds/styles';

export interface BuyerChoiceProps {
  options: readonly TradeBuyerOption[];
  /** The business chosen; null buys for the customer. */
  chosen: string | null;
  notice: BuyerNotice | null;
}

export function BuyerChoice({ options, chosen, notice }: BuyerChoiceProps) {
  if (options.length === 0 && !notice) return null;
  const t = serverT(shopCart);
  const locale = requestLocale();
  return (
    <Panel id="cart-buyer" title={t('buyingFor')}>
      {notice ? <Notice tone="danger">{buyerNoticeText(notice, locale)}</Notice> : null}
      <form action={chooseCartBuyer} className="flex flex-col items-start gap-4">
        <fieldset className={FIELDSET}>
          <legend className="sr-only">{t('whomFor')}</legend>
          <label className={CHECK}>
            <input
              className={CHECK_BOX}
              type="radio"
              name="buyer"
              value="self"
              defaultChecked={chosen === null}
            />
            {t('myself')}
          </label>
          {options.map((o) => (
            <label key={o.orgId} className={CHECK}>
              <input
                className={CHECK_BOX}
                type="radio"
                name="buyer"
                value={o.orgId}
                defaultChecked={chosen === o.orgId && !notice}
              />
              <span className="min-w-0 break-words">{buyerLabel(o, locale)}</span>
            </label>
          ))}
        </fieldset>
        <button type="submit" className={cta('outline', 'md')}>
          {t('priceFor')}
        </button>
      </form>
      {options.length === 0 ? (
        <p className="text-sm">
          <Link href="/account/trade" className={TEXT_LINK}>
            {t('tradeAccount')}
          </Link>
        </p>
      ) : null}
    </Panel>
  );
}
