// /sitemap.xml (docs/design/content.md C4): published CMS pages and the composed place pages,
// refreshed with the content they list; the shop's categories and products, and the collections
// the homepage features (Catalogue has no public list of every published collection); the service
// groups and pages Ops publish, merged with the CMS's by slug (services-and-pages.md), or the
// CMS's alone when core-api does not answer; and the trade events (trade-events.md §3). The shop's
// pages come through the edition (src/editions), none where it has no shop.
import type { MetadataRoute } from 'next';
import { env } from '../lib/config';
import { edition } from '../lib/edition';
import { cms, siteUrl } from '../lib/content';
import { offeredPackages } from '../lib/estimate';
import { galleryConsentActive } from '../lib/gallery';
import { opsIndex } from '../lib/service-data';
import { mergeServices } from '../lib/service-pages';
import { registryCities, siteCities } from '../lib/cities';
import { sitemapCities } from '../lib/city-registry';
import { sitemapEntries } from '../lib/sitemap';
import { keepLanguages } from '../i18n/catalogue';
import { readLanguages } from '../i18n/remote';
import { withLanguages } from '../i18n/seo';
import { sitemapShop } from '../editions';
import type { City, Gallery, Locality, ServicePage } from '../lib/types';

// Built per request from cached CMS reads, never frozen at build time.
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const reader = cms();
  const [
    services,
    guides,
    materials,
    articles,
    galleries,
    cities,
    localities,
    quickJobs,
    shop,
    index,
    registry,
    view,
  ] = await Promise.all([
    reader.all<ServicePage>('service-pages'),
    reader.all('cost-guides'),
    reader.all('material-guides'),
    reader.all('articles'),
    reader.all<Gallery>('galleries'),
    reader.all<City>('cities'),
    reader.all<Locality>('localities'),
    siteCities().then(({ home }) => offeredPackages(env().CORE_API_URL, home, { quickJobs: true })),
    sitemapShop(reader),
    opsIndex(),
    // The registry's cities get their generated pages (cities.md §4.4).
    registryCities(),
    edition(),
  ]);
  const offered = mergeServices(index, services);
  // A gallery whose consent was withdrawn is not listed (compliance.md K6).
  const shown = await Promise.all(
    galleries.map((g) => galleryConsentActive(env().CORE_API_URL, g.consentRef)),
  );
  // Each page in English and each live language (R3-02, i18n.md §6; the list in force, R3-34).
  const languages = await readLanguages(env().CORE_API_URL);
  if (languages) keepLanguages(languages);
  return withLanguages(
    siteUrl(),
    sitemapEntries(
      siteUrl(),
      {
        pages: {
          'service-pages': offered,
          'cost-guides': guides,
          'material-guides': materials,
          articles,
          galleries: galleries.filter((_, index) => shown[index]),
        },
        cities: sitemapCities(registry, cities),
        localities,
        services: offered,
        quickJobs: quickJobs ?? [],
        categories: shop.categories,
        products: shop.products,
        collections: shop.collections,
        serviceGroups: index?.groups ?? [],
        events: shop.events,
      },
      // Nothing of a product this install leaves out (editions.md §4.4).
      view,
    ),
  );
}
