// A collection (docs/design/marketplace-operations.md M3): products Ops put together, shown while
// it is published and only its products on sale, as the shop's swatch tiles. An unknown, draft or
// archived collection is 404; core-api failing is the error page, as a product page's is. Rendered
// per request (the layout's nonce); Catalogue's answer is cached for a minute. In the site's look
// (TF-UI-40).
import { ogLocale } from '@platform/contracts/locales';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CollectionView } from '../../../components/storefront/collections';
import { SponsoredResults } from '../../../components/storefront/sponsored';
import { SHOP_CRUMB, ShopFrame } from '../../../components/storefront/shop-frame';
import { getLocale, pageAlternates } from '../../../i18n/server';
import { siteUrl } from '../../../lib/content';
import { collectionDescription, ruleRequest } from '../../../lib/storefront/collections';
import { collection, sponsored } from '../../../lib/storefront/data';
import { collectionPath } from '../../../lib/storefront/paths';
import { report } from '../../../lib/storefront/report';
import { listedSignal } from '../../../lib/storefront/signals';
import { runtimeBrand } from '../../../lib/brand';

type Props = { params: Promise<{ slug: string }> };

async function load(slug: string) {
  const found = await collection(slug);
  if (!found) notFound();
  return found;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [brand, locale] = await Promise.all([runtimeBrand(), getLocale()]);
  const { slug } = await params;
  const found = await load(slug);
  const alternates = await pageAlternates(collectionPath(slug));
  const url = alternates.canonical;
  const image = found.products.find((p) => p.image)?.image;
  return {
    title: found.title,
    description: collectionDescription(found, locale),
    alternates,
    // A smart one that found nothing (Search down, or its rule) is not a page worth indexing.
    ...(found.rule && found.products.length === 0
      ? { robots: { index: false, follow: true } }
      : {}),
    openGraph: {
      title: found.title,
      url,
      siteName: brand.names.product,
      locale: ogLocale(locale),
      type: 'website',
      ...(image ? { images: [image.medium ?? image.url] } : {}),
    },
  };
}

export default async function CollectionPage({ params }: Props) {
  await getLocale();
  const { slug } = await params;
  const found = await load(slug);
  // A smart collection's rule names its category: sponsored results from it, without its own
  // products (sponsored-placement.md §4). A curated one has none.
  const ads = found.rule
    ? await sponsored(
        ruleRequest(found.rule),
        'collection',
        found.products.map((p) => p.id),
      )
    : [];
  // Sellers' counts (A3): the collection's products, listed.
  await report(
    listedSignal(
      found.products.map((p) => p.id),
      false,
    ),
  );
  return (
    <ShopFrame
      siteUrl={siteUrl()}
      crumbs={[SHOP_CRUMB, { name: found.title, path: collectionPath(slug) }]}
    >
      <div data-ds className="flex min-w-0 flex-col gap-6 sm:gap-8">
        <CollectionView collection={found} />
        <SponsoredResults hits={ads} />
      </div>
    </ShopFrame>
  );
}
