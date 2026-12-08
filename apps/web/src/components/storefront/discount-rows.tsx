// The discount under a total (docs/design/promotions.md §6; R2-03): the cart, the checkout and the
// order each show the promotions applied with what each took off, as rows of their money list. In
// the site's look (TF-UI-40): each row is `data-slot="discount"`, which the list (`Breakdown`)
// shows as money off.
import { shopCart } from '../../i18n/messages/shop-cart';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import { promotionLabel } from '../../lib/storefront/promotions';
import { figures } from '../account/ds';

interface ShownPromotion {
  name: string;
  code: string | null;
  amountPaise: string;
}

export interface DiscountRowsProps {
  promotions: readonly ShownPromotion[];
  discountPaise: string | bigint;
}

/**
 * Rows for a `<dl>`: each promotion applied with its amount, then the discount in all when more
 * than one applied (one promotion's amount is the whole discount). Nothing without a discount.
 */
export function DiscountRows({ promotions, discountPaise }: DiscountRowsProps) {
  const discount = BigInt(discountPaise);
  if (discount <= 0n) return null;
  const t = serverT(shopCart);
  return (
    <>
      {promotions.map((p) => (
        <div key={`${p.name}|${p.code ?? ''}`} data-slot="discount">
          <dt>{promotionLabel(p)}</dt>
          <dd>{figures(rupees(-BigInt(p.amountPaise)))}</dd>
        </div>
      ))}
      {promotions.length === 1 ? null : (
        <div data-slot="discount">
          <dt>{promotions.length > 1 ? t('discountInAll') : t('discount')}</dt>
          <dd>{figures(rupees(-discount))}</dd>
        </div>
      )}
    </>
  );
}
