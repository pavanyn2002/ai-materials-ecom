// The product page's parts (docs/design/storefront.md §4, SF3) in the site's look (TF-UI-40): the
// gallery, a fixed 4:5 strip that snaps photo by photo (no script), its thumbnails as anchors; the
// variant choice as pills that link; and the specs and declarations as Catalogue holds them, a
// label and its value per row.
import Link from 'next/link';
import { shopProduct } from '../../i18n/messages/shop-product';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { calendarDay } from '../../lib/account/format';
import {
  bisText,
  variantLabel,
  type Image,
  type Product,
  type SpecRow,
  type Variant,
} from '../../lib/storefront/catalogue';
import { productPath } from '../../lib/storefront/paths';
import { NOTE, PANEL, PANEL_TITLE, PILL } from './shop-ds';
import { ProductImage } from './product-card';

export function Gallery({ images, title }: { images: readonly Image[]; title: string }) {
  const t = serverT(shopProduct);
  const locale = requestLocale();
  if (images.length === 0) {
    return (
      <div data-ds data-slot="gallery" className="min-w-0 lg:sticky lg:top-24">
        <ProductImage image={null} alt="" sizes="100vw" locale={locale} className="rounded-3xl" />
      </div>
    );
  }
  return (
    <div data-ds data-slot="gallery" className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-24">
      <ul
        className="relative grid snap-x snap-mandatory [scrollbar-width:none] auto-cols-[100%] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain rounded-3xl"
        aria-label={t('photosOf', { title })}
      >
        {images.map((image, index) => (
          <li key={image.id} id={`photo-${index + 1}`} className="snap-start scroll-mt-24">
            <ProductImage
              image={image}
              alt={
                index === 0 ? title : t('photoAlt', { title, n: index + 1, total: images.length })
              }
              sizes="(min-width: 60rem) 42vw, 100vw"
              priority={index === 0}
              locale={locale}
              className="rounded-3xl border border-border"
            />
          </li>
        ))}
      </ul>
      {images.length > 1 ? (
        <ol className="flex flex-wrap gap-2" aria-label={t('choosePhoto')}>
          {images.map((image, index) => (
            <li key={image.id}>
              <a
                href={`#photo-${index + 1}`}
                className="block overflow-hidden rounded-lg border border-border outline-none hover:border-brand focus-visible:ring-3 focus-visible:ring-focus-ring"
              >
                <img
                  className="block aspect-[4/5] h-auto w-14 object-cover"
                  src={image.thumb ?? image.url}
                  alt={t('photo', { n: index + 1 })}
                  width={56}
                  height={70}
                  loading="lazy"
                />
              </a>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/** The variants as links, the chosen one marked: each is its own page, so it works without JS. */
export function VariantPicker({ product, chosen }: { product: Product; chosen: Variant }) {
  if (product.variants.length < 2) return null;
  const t = serverT(shopProduct);
  const locale = requestLocale();
  return (
    <nav data-ds aria-label={t('sizesAndFinishes')} className="min-w-0">
      <ul className="flex flex-wrap gap-2">
        {product.variants.map((variant) => (
          <li key={variant.sku}>
            <Link
              href={serverHref(productPath(product.slug, { sku: variant.sku }))}
              aria-current={variant.sku === chosen.sku ? 'true' : undefined}
              scroll={false}
              className={PILL}
            >
              {variantLabel(product, variant, locale)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SpecList({ rows, label }: { rows: readonly SpecRow[]; label: string }) {
  if (rows.length === 0) return null;
  return (
    <dl
      data-ds
      aria-label={label}
      className="grid grid-cols-1 gap-x-8 text-sm sm:grid-cols-2 print:grid-cols-2"
    >
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex min-w-0 break-inside-avoid flex-col gap-0.5 border-b border-border py-2.5"
        >
          <dt className="text-ink-muted">{row.label}</dt>
          <dd className="font-medium break-words text-ink">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** SF3: the declarations the law asks for, and the BIS mark under a Quality Control Order. */
export function Declarations({
  product,
  rows,
}: {
  product: Pick<Product, 'bis'>;
  rows: readonly SpecRow[];
}) {
  const t = serverT(shopProduct);
  const bis = bisText(product.bis, requestLocale());
  if (rows.length === 0 && !bis) return null;
  return (
    <section data-ds className={PANEL} aria-labelledby="declarations-title">
      <div className="flex flex-col gap-1">
        <h2 id="declarations-title" className={PANEL_TITLE}>
          {t('declarations')}
        </h2>
        <p className={NOTE}>{t('declarationsNote')}</p>
      </div>
      <SpecList rows={rows} label={t('declarations')} />
      {bis ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
          <span
            className="rounded-md border-2 border-ink px-1.5 py-0.5 text-xs font-bold tracking-wide"
            aria-hidden="true"
          >
            {t('bisMark')}
          </span>
          {bis}
          {product.bis?.validUntil
            ? t('validUntil', { date: calendarDay(product.bis.validUntil) })
            : ''}
        </p>
      ) : null}
    </section>
  );
}
