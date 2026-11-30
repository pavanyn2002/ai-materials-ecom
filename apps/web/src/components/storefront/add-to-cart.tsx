// "Add to cart" in the buy box (docs/design/storefront.md slice F): the quantity priced above, of
// the winner's offer. A plain form, so it works before scripts load; the cart prices it again on
// the server (M1), and a guest's cart waits in this device's cookie until sign-in (SF11). In
// the site's look (TF-UI-40): the shop's one orange call to action, full width in the buy box.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { addToCart } from '../../app/actions/cart';
import { shopBuyBox } from '../../i18n/messages/shop-buy-box';
import { requestLocale, serverT } from '../../i18n/server';
import { quantityText } from '../../lib/account/materials';
import { cartNotice } from '../../lib/storefront/cart';
import { FIELD_ERROR, TEXT_LINK, cta } from '../ds/styles';
import { SUCCESS } from './shop-ds';

export function AddToCart({
  productSlug,
  variantId,
  offerId,
  quantity,
  unit,
  returnTo,
  notice,
}: {
  productSlug: string;
  variantId: string;
  offerId: string;
  quantity: number;
  unit: string;
  returnTo: string;
  notice: string | undefined;
}) {
  const t = serverT(shopBuyBox);
  const locale = requestLocale();
  const said = cartNotice(notice, locale);
  const added = notice === 'added' || notice === 'added_guest';
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <form action={addToCart}>
        <input type="hidden" name="productSlug" value={productSlug} />
        <input type="hidden" name="variantId" value={variantId} />
        <input type="hidden" name="offerId" value={offerId} />
        <input type="hidden" name="quantity" value={quantity} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <button type="submit" className={cn(cta('signal'), 'w-full')}>
          {t('addToCart', { quantity: quantityText(quantity, unit, locale) })}
        </button>
      </form>
      {said ? (
        <p className={added ? SUCCESS : FIELD_ERROR} role={added ? 'status' : 'alert'}>
          {said}{' '}
          {added ? (
            <Link href="/cart" className={TEXT_LINK}>
              {t('viewCart')}
            </Link>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
