// Compare (docs/design/storefront.md SF5, §9 Q2): up to four variants of one category side by side
// on the category's attributes, with the buy box's price with GST for one unit at the visitor's
// place, and its seller's stock as Commerce judges the count now (offers.md §3.1, TD-08b). The
// page reads its items from its URL, so a comparison can be shared; the tray follows it.
// In the site's look (TF-UI-40): the table scrolls inside its own box, a differing row highlighted.
import { TABLE, TableBox, cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ShopEmpty, ShopHead, ShopNotice } from '../../components/storefront/shop-ds';
import { CompareSync } from '../../components/storefront/client-bits';
import { CompareStockRow } from '../../components/storefront/compare-stock';
import { ProductImage } from '../../components/storefront/product-card';
import { SHOP_CRUMB, ShopFrame } from '../../components/storefront/shop-frame';
import { shopCompare } from '../../i18n/messages/shop-compare';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT } from '../../i18n/server';
import { siteUrl } from '../../lib/content';
import { param, type Search } from '../../lib/site';
import { compared } from '../../lib/storefront/analytics';
import { availabilityText, offerViews, unitPriceText } from '../../lib/storefront/buy-box';
import { variantLabel } from '../../lib/storefront/catalogue';
import {
  compareHref,
  compareRows,
  leafOf,
  MAX_COMPARE,
  oneCategory,
  parseItems,
  type Column,
} from '../../lib/storefront/compare';
import { offersFor, products, visitorPlace } from '../../lib/storefront/data';
import { productPath } from '../../lib/storefront/paths';
import { track } from '../../lib/storefront/track';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(shopCompare);
  return { title: t('metaTitle'), robots: { index: false, follow: true } };
}

export default async function ComparePage({ searchParams }: { searchParams: Promise<Search> }) {
  const [locale, t] = await Promise.all([getLocale(), getT(shopCompare)]);
  const items = parseItems(param(await searchParams, 'items'));
  const found = await products(items.map((i) => i.slug));
  const columns: Column[] = items.flatMap((item) => {
    const product = found.get(item.slug);
    const variant = product?.variants.find((v) => v.sku === item.sku);
    return product && variant ? [{ item, product, variant }] : [];
  });
  const gone = items.length - columns.length;
  const { kept, refused } = oneCategory(columns);
  const { place } = await visitorPlace();
  const offers = await Promise.all(
    kept.map(async (c) => {
      const box = await offersFor(c.variant.id, place, 1);
      const winner = box ? offerViews(box, c.variant.mrpPaise)[0] : undefined;
      const price =
        box === null
          ? t('pricesUnavailable')
          : winner
            ? (unitPriceText(winner, locale) ?? t('notOnline'))
            : t('notSoldHere');
      // The winner's stock, as its buy box says it: a stale count is shown as one.
      const stock = winner ? availabilityText(winner.availability, locale) : null;
      return { price, stock, state: winner?.availability?.state };
    }),
  );
  const rows = compareRows(kept, locale);
  const category = kept[0]?.product.path.at(-1)?.name ?? null;
  if (kept.length > 0) {
    await track(compared({ category: leafOf(kept[0]!.product), items: kept.length }));
  }
  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[SHOP_CRUMB, { name: t('crumb'), path: '/compare' }]}>
      <CompareSync
        category={kept[0] ? leafOf(kept[0].product) : null}
        items={kept.map((c) => c.item)}
      />
      <div data-ds className="flex min-w-0 flex-col gap-6 sm:gap-8">
        <ShopHead
          eyebrow={category ? t('eyebrowCategory', { category }) : t('eyebrow')}
          title={kept.length > 0 ? t('sideBySide') : t('nothingYet')}
        />
        {gone > 0 || refused > 0 ? (
          <ShopNotice role="status">
            {gone > 0 ? t('gone', { n: gone }) : ''}
            {refused > 0 ? t('refused', { n: refused }) : ''}
          </ShopNotice>
        ) : null}
        {kept.length === 0 ? (
          <ShopEmpty>
            {t.rich('empty', {
              max: MAX_COMPARE,
              link: (chunks) => <Link href={localeHref(locale, '/products')}>{chunks}</Link>,
            })}
          </ShopEmpty>
        ) : (
          <TableBox label={t('comparison')}>
            <table className={cn(TABLE.table, 'min-w-[36rem]')}>
              <caption className={TABLE.caption}>{t('caption', { n: kept.length })}</caption>
              <thead>
                <tr>
                  <td className={cn(TABLE.td, 'w-48 bg-surface-sunken')} />
                  {kept.map((c) => (
                    <th
                      key={`${c.item.slug}~${c.item.sku}`}
                      scope="col"
                      className="min-w-40 border-b border-border px-4 py-4 text-left align-top"
                    >
                      <span className="flex flex-col gap-2">
                        <Link
                          href={localeHref(locale, productPath(c.item.slug, { sku: c.item.sku }))}
                          className="group flex flex-col gap-2 rounded-lg font-heading text-sm font-semibold text-ink outline-none hover:text-brand-ink focus-visible:ring-3 focus-visible:ring-focus-ring"
                        >
                          <ProductImage
                            image={c.product.images[0] ?? null}
                            alt=""
                            sizes="10rem"
                            locale={locale}
                            className="w-32"
                          />
                          <span>{c.product.title}</span>
                        </Link>
                        <span className="text-xs font-normal text-ink-muted">
                          {variantLabel(c.product, c.variant, locale)}
                        </span>
                        <Link
                          href={compareHref(kept.filter((k) => k !== c).map((k) => k.item))}
                          className="inline-flex min-h-10 items-center self-start rounded-sm text-sm font-medium text-danger-fg underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-3 focus-visible:ring-focus-ring"
                        >
                          {t.rich('remove', {
                            title: c.product.title,
                            hidden: (chunks) => <span className="sr-only">{chunks}</span>,
                          })}
                        </Link>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" className={TABLE.rowHead}>
                    {t('priceRow', { where: place.pincode ?? place.city })}
                  </th>
                  {offers.map(({ price }, index) => (
                    <td key={index} className={cn(TABLE.td, 'font-semibold tabular-nums')}>
                      {price}
                    </td>
                  ))}
                </tr>
                <CompareStockRow label={t('stockRow')} cells={offers} />
                {rows.map((row) => (
                  <tr
                    key={row.label}
                    data-differs={row.differs ? 'true' : undefined}
                    className="data-[differs=true]:bg-highlight-soft"
                  >
                    <th scope="row" className={TABLE.rowHead}>
                      {row.label}
                      {row.differs ? (
                        <span className="text-xs font-semibold text-highlight-ink">
                          {t('differs')}
                        </span>
                      ) : null}
                    </th>
                    {row.values.map((value, index) => (
                      <td key={index} className={TABLE.td}>
                        {value ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        )}
      </div>
    </ShopFrame>
  );
}
