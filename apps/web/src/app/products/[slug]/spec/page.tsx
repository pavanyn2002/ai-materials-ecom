// The spec sheet (docs/design/storefront.md §9 Q4): one variant's facts and declarations on a page
// laid out for paper, always the live catalogue. "Print or save as PDF" opens the browser's print
// dialog; prices and sellers stay on the product page, as they depend on the place and quantity.
// In the site's look (TF-UI-40): white panels on screen; on paper, black on white, no actions.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TEXT_LINK } from '../../../../components/ds/styles';
import { Eyebrow } from '../../../../components/public/sections';
import { PrintButton } from '../../../../components/storefront/client-bits';
import { ProductImage } from '../../../../components/storefront/product-card';
import { PANEL, PANEL_TITLE } from '../../../../components/storefront/shop-ds';
import { Declarations, SpecList } from '../../../../components/storefront/product-parts';
import { TileMark } from '../../../../components/site-chrome';
import { shopProduct } from '../../../../i18n/messages/shop-product';
import { localeHref } from '../../../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../../../i18n/server';
import { day, rupees } from '../../../../lib/account/format';
import { absolute } from '../../../../lib/content';
import { param, type Search } from '../../../../lib/site';
import {
  chosenVariant,
  declarationRows,
  specRows,
  variantLabel,
} from '../../../../lib/storefront/catalogue';
import { product } from '../../../../lib/storefront/data';
import { runtimeBrand } from '../../../../lib/brand';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Search> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getT(shopProduct);
  const { slug } = await params;
  const p = await product(slug);
  return {
    title: p ? t('specSheetTitle', { title: p.title }) : t('notFound'),
    // The product page is the one to list; this is its printable copy.
    robots: { index: false, follow: true },
    alternates: await pageAlternates(`/products/${slug}`),
  };
}

export default async function SpecSheet({ params, searchParams }: Props) {
  const [locale, t] = await Promise.all([getLocale(), getT(shopProduct)]);
  const brand = await runtimeBrand();
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const p = await product(slug);
  const variant = p ? chosenVariant(p, param(query, 'sku')) : undefined;
  if (!p || !variant) notFound();
  const name = p.variants.length > 1 ? variantLabel(p, variant, locale) : null;
  const kindOf = [p.brand, p.path.at(-1)?.name].filter(Boolean).join(' · ');
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-10 print:max-w-none print:p-0 print:text-black"
    >
      {/* The wordmark's tiles are the site chrome's (legacy markup), so the head is no ds root. */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <p className="m-0 flex items-center gap-2 font-heading text-lg font-bold text-ink print:text-black">
          <TileMark />
          {brand.names.product}
        </p>
        <div data-ds className="flex flex-wrap items-center gap-4 print:hidden">
          <PrintButton />
          <Link
            href={localeHref(locale, `/products/${slug}?sku=${variant.sku}`)}
            className={TEXT_LINK}
          >
            {t('back')}
          </Link>
        </div>
      </header>
      <article data-ds className="flex min-w-0 flex-col gap-6">
        <div className="grid grid-cols-1 items-start gap-6 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <div className="w-48 max-w-full sm:w-auto">
            <ProductImage
              image={p.images[0] ?? null}
              alt={p.title}
              sizes="18rem"
              priority
              locale={locale}
              className="border border-border"
            />
          </div>
          <div className="flex min-w-0 flex-col items-start gap-3">
            {kindOf ? <Eyebrow tone="brand">{kindOf}</Eyebrow> : null}
            <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere] text-ink print:text-black">
              {p.title}
            </h1>
            <p className="text-sm [overflow-wrap:anywhere] text-ink-muted">
              {name ? `${name} · ` : ''}
              {t('sku', { sku: variant.sku })}
              {variant.gtin ? t('gtin', { gtin: variant.gtin }) : ''}
            </p>
            {p.description ? (
              <p className="text-sm leading-relaxed whitespace-pre-line text-ink">
                {p.description}
              </p>
            ) : null}
          </div>
        </div>
        <section className={PANEL} aria-labelledby="sheet-specs">
          <h2 id="sheet-specs" className={PANEL_TITLE}>
            {t('specifications')}
          </h2>
          <SpecList rows={specRows(p, variant, locale)} label={t('specifications')} />
        </section>
        <Declarations
          product={p}
          rows={declarationRows(p, variant, (paise) => rupees(paise), locale)}
        />
        <footer className="border-t border-border pt-4 text-sm [overflow-wrap:anywhere] text-ink-muted">
          <p>
            {t('fromCatalogue', {
              brand: brand.names.product,
              date: day(new Date()),
              url: absolute(localeHref(locale, `/products/${slug}`)),
            })}
          </p>
        </footer>
      </article>
    </main>
  );
}
