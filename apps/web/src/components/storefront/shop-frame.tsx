// The frame around every shop page (docs/design/storefront.md §4): the site's header and footer,
// the breadcrumb trail (shown and as structured data), and the page's own structured data. Wider
// than the content pages: the shop's grid needs the room. In the site's look (TF-UI-40): the
// content pages' breadcrumbs (page-frame.tsx) over the page's blocks, each its own `data-ds` root.
import { cn } from '@brand/site-ui';
import type { ReactNode } from 'react';
import { shopFrame } from '../../i18n/messages/shop-frame';
import { getLocale, getT } from '../../i18n/server';
import { breadcrumbs, type Crumb } from '../../lib/structured-data';
import { Breadcrumbs, JsonLd } from '../page-frame';
import { SiteShell } from '../site-chrome';
import { runtimeBrand } from '../../lib/brand';

/** The shop's own crumb; the frame names it in the page's language. */
export const SHOP_CRUMB: Crumb = { name: '', path: '/products' };

export async function ShopFrame({
  siteUrl,
  crumbs,
  structuredData = [],
  className,
  children,
}: {
  siteUrl: string;
  /** After the brand: the shop, then the page's own trail. */
  crumbs: readonly Crumb[];
  structuredData?: unknown[];
  className?: string;
  children: ReactNode;
}) {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(shopFrame)]);
  const trail: Crumb[] = [
    { name: brand.names.product, path: '/' },
    ...crumbs.map((crumb) => (crumb === SHOP_CRUMB ? { ...crumb, name: t('materials') } : crumb)),
  ];
  return (
    <>
      <SiteShell>
        <main
          id="main"
          className={cn(
            'mx-auto w-full max-w-[84rem] min-w-0 px-4 pt-6 pb-12 sm:px-6 sm:pb-24',
            className,
          )}
        >
          {trail.length > 2 ? (
            <Breadcrumbs label={t('breadcrumb')} trail={trail} locale={locale} className="mb-6" />
          ) : null}
          {children}
        </main>
      </SiteShell>
      <JsonLd data={breadcrumbs(siteUrl, trail)} />
      {structuredData.map((data, index) => (
        <JsonLd key={index} data={data} />
      ))}
    </>
  );
}
