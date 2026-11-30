// Search by photo (docs/design/visual-search.md §4): the page around the photo picker and its
// results, with the shop's top categories and the "ships within" choices in force for its filters.
// In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { ShopHead, ShopNote } from '../../../components/storefront/shop-ds';
import { PhotoSearch } from '../../../components/storefront/photo-search';
import { SHOP_CRUMB, ShopFrame } from '../../../components/storefront/shop-frame';
import { discoverSearch } from '../../../i18n/messages/discover-search';
import { getT } from '../../../i18n/server';
import { siteUrl } from '../../../lib/content';
import { treeIndex } from '../../../lib/storefront/catalogue';
import { dispatchWindows, tree } from '../../../lib/storefront/data';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(discoverSearch);
  return {
    title: t('photoTitle'),
    // A tool, not a listing: nothing here for search engines.
    robots: { index: false, follow: true },
  };
}

const PATH = '/search/photo';

export default async function PhotoSearchPage() {
  const [categories, windows, t] = await Promise.all([
    tree(),
    dispatchWindows(),
    getT(discoverSearch),
  ]);
  const roots = categories
    ? treeIndex(categories).roots.map((category) => ({ slug: category.slug, name: category.name }))
    : [];
  return (
    <ShopFrame
      siteUrl={siteUrl()}
      crumbs={[
        SHOP_CRUMB,
        { name: t('crumb'), path: '/search' },
        { name: t('byPhoto'), path: PATH },
      ]}
    >
      {/* No ds root around the picker: it hosts @brand/ui's camera (see photo-search.tsx). */}
      <div className="flex min-w-0 flex-col gap-6 sm:gap-8">
        <ShopHead eyebrow={t('eyebrow')} title={t('photoTitle')} />
        <PhotoSearch categories={roots} dispatchWindows={windows} />
        <ShopNote>
          <Link href="/search">{t('byWords')}</Link>
        </ShopNote>
      </div>
    </ShopFrame>
  );
}
