// "Order a sample" on the product page (docs/design/samples.md §4, D22): the cheapest sample a
// seller offers of the variant for the visitor's city, its price with GST and how it arrives, and
// the rules in one line: at most the setting's cap an order, never returnable, the fee back when
// the product is ordered within 90 days. A full box disables the button here; core-api refuses one
// more anyway. In the site's look (TF-UI-40): a quiet card under the buy box;
// `data-slot="order-sample"` (and its id, `#sample`) is its stable hook.
import Link from 'next/link';
import { addCartSample } from '../../app/actions/cart';
import { shopProduct } from '../../i18n/messages/shop-product';
import { requestLocale, serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import {
  canAddSample,
  sampleDeliveryText,
  sampleNotice,
  samplePricePaise,
  type Sample,
  type SampleBox,
} from '../../lib/storefront/samples';
import { FIELD_ERROR, TEXT_LINK, cta } from '../ds/styles';
import { NOTE, SUCCESS } from './shop-ds';

export function OrderSample({
  variantId,
  sample,
  city,
  box,
  inBox,
  returnTo,
  notice,
  max,
  nextDayCities,
}: {
  variantId: string;
  sample: Sample | undefined;
  city: string;
  /** The account's sample box; null for a guest (they sign in when they order one). */
  box: SampleBox | null;
  inBox: boolean;
  returnTo: string;
  notice: string | undefined;
  /** `commerce.samples.max_per_order` in force (R2-72). */
  max: number;
  /** `commerce.samples.next_day_cities` in force (R2-75); the shipped city when not given. */
  nextDayCities?: readonly string[] | undefined;
}) {
  const price = sample ? samplePricePaise(sample) : null;
  if (!sample || price === null) return null;
  const t = serverT(shopProduct);
  const locale = requestLocale();
  const said = sampleNotice(notice, locale, max);
  const added = notice === 'sample_added';
  const allowed = box === null || canAddSample(box, inBox);
  return (
    <section
      data-ds
      data-slot="order-sample"
      className="flex min-w-0 scroll-mt-24 flex-col items-start gap-3 rounded-2xl border border-border bg-surface p-5 shadow-xs"
      aria-labelledby="order-sample-title"
      id="sample"
    >
      <h2 id="order-sample-title" className="font-heading text-base font-semibold text-ink">
        {t('seeItFirst')}
      </h2>
      <p className="text-sm text-ink">
        {t('sampleFrom', {
          seller: sample.sellerName,
          price: rupees(price),
          delivery: sampleDeliveryText(sample, city, locale, nextDayCities),
        })}
      </p>
      <form action={addCartSample}>
        <input type="hidden" name="variantId" value={variantId} />
        <input type="hidden" name="offerId" value={sample.offerId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <button
          type="submit"
          className={cta('outline', 'md')}
          disabled={!allowed || inBox}
          aria-describedby="order-sample-rules"
        >
          {inBox ? t('inBox') : t('orderSample')}
        </button>
      </form>
      <p id="order-sample-rules" className={NOTE}>
        {t('sampleRules', { max })}
      </p>
      {box ? (
        <p className="text-sm font-medium text-ink" role={box.full && !inBox ? 'alert' : undefined}>
          {box.text}
        </p>
      ) : null}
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
    </section>
  );
}
