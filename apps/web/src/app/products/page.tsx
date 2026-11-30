// The shop's front (docs/design/storefront.md §4) in the site's look (TF-UI-40): search first, in a
// hero beside a wall of the materials, then the top categories as swatch cards with their
// subcategories, in Catalogue's order.
import type { Metadata } from 'next';
import Link from 'next/link';
import { MATERIALS, Swatch } from '../../components/showroom';
import { SearchBox } from '../../components/storefront/browse';
import { ShopEmpty, ShopHead } from '../../components/storefront/shop-ds';
import { SHOP_CRUMB, ShopFrame } from '../../components/storefront/shop-frame';
import { shopCategories } from '../../i18n/messages/shop-categories';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { siteUrl } from '../../lib/content';
import { treeIndex } from '../../lib/storefront/catalogue';
import { tree } from '../../lib/storefront/data';
import { categoryPath } from '../../lib/storefront/paths';
import { runtimeBrand } from '../../lib/brand';

export async function generateMetadata(): Promise<Metadata> {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(shopCategories)]);
  return {
    title: t('frontTitle'),
    description: t('frontDescription', { brand: brand.names.product }),
    alternates: await pageAlternates('/products'),
  };
}

/** The hero's picture: six of the materials as tiles. Decorative; the words say what is sold. */
function MaterialWall() {
  return (
    <div
      className="hidden grid-cols-3 gap-2 rounded-3xl bg-surface-sunken p-2 shadow-xl lg:grid [&>.swatch]:aspect-square [&>.swatch]:w-full [&>.swatch]:rounded-xl"
      aria-hidden="true"
    >
      {MATERIALS.slice(0, 6).map((material, index) => (
        <Swatch key={material} material={material} index={index} />
      ))}
    </div>
  );
}

export default async function ShopFront() {
  const [locale, t] = await Promise.all([getLocale(), getT(shopCategories)]);
  const brand = await runtimeBrand();
  const categories = await tree();
  const index = categories ? treeIndex(categories) : null;
  const phone = brand.support.phone;
  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[SHOP_CRUMB]}>
      <div data-ds className="flex min-w-0 flex-col gap-10 sm:gap-14">
        <section
          aria-labelledby="shop-title"
          className="grid grid-cols-1 items-center gap-8 rounded-3xl border border-border bg-surface p-6 shadow-sm sm:p-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]"
        >
          <ShopHead
            titleId="shop-title"
            eyebrow={t('frontEyebrow')}
            title={t('frontHeading')}
            lede={t('frontLede')}
          >
            <div className="mt-2 w-full">
              <SearchBox />
            </div>
          </ShopHead>
          <MaterialWall />
        </section>
        {index && index.roots.length > 0 ? (
          <section aria-labelledby="shop-categories">
            <h2 id="shop-categories" className="sr-only">
              {t('categories')}
            </h2>
            <ul className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {index.roots.map((root, n) => {
                const children = index.children(root.id);
                return (
                  <li
                    key={root.id}
                    className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface pb-3 shadow-sm transition-shadow hover:shadow-lg motion-reduce:transition-none"
                  >
                    <Link
                      href={localeHref(locale, categoryPath(root.slug))}
                      className="group flex flex-col outline-none focus-visible:ring-3 focus-visible:ring-focus-ring focus-visible:ring-inset [&_.swatch]:block [&_.swatch]:aspect-[4/3] [&_.swatch]:w-full [&_.swatch]:rounded-none"
                    >
                      <span className="block overflow-hidden">
                        <Swatch material={MATERIALS[n % MATERIALS.length]!} />
                      </span>
                      <span className="px-4 pt-3 font-heading text-lg font-semibold text-ink group-hover:text-brand-ink">
                        {root.name}
                      </span>
                    </Link>
                    {children.length > 0 ? (
                      <ul
                        className="flex flex-wrap gap-x-3 px-4 pt-1"
                        aria-label={t('inCategory', { name: root.name })}
                      >
                        {children.map((child) => (
                          <li key={child.id}>
                            <Link
                              href={localeHref(locale, categoryPath(child.slug))}
                              className="inline-flex min-h-10 items-center text-sm text-ink-muted underline-offset-4 outline-none hover:text-brand-ink hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
                            >
                              {child.name}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : (
          <ShopEmpty role="status">
            {t.rich('categoriesUnavailable', {
              phone,
              call: (chunks) => <a href={`tel:${phone}`}>{chunks}</a>,
            })}
          </ShopEmpty>
        )}
      </div>
    </ShopFrame>
  );
}
