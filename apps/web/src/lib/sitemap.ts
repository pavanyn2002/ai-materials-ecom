// The sitemap's entries (docs/design/content.md C4): every published CMS page, and the composed
// city, city-service (public-site.md Q1), locality and locality-service pages, and the shop's
// categories, products (storefront.md §4) and featured collections (marketplace-operations.md
// §9 Q1), and the service groups Ops publish (services-and-pages.md; their service pages come in
// `pages`, merged with the CMS's by slug), and the trade section with its events (trade-events.md
// §3). Pure, so tested without the CMS.
import {
  CONTENT_PREFIXES,
  contentPath,
  type PrefixedCollection,
} from '@platform/contracts/content';
import { policyPath, POLICY_SLUGS } from '@platform/contracts/policies';
import type { MetadataRoute } from 'next';
import { COMBINED, pathOn, type EditionView } from './edition';
import { eventPath } from './storefront/paths';

interface Doc {
  slug: string;
  updatedAt: string;
}
interface Locality extends Doc {
  city: number | { id: number } | null;
}
interface City extends Doc {
  id: number;
  served?: boolean | null;
}

export interface SitemapInput {
  pages: Partial<Record<PrefixedCollection, Doc[]>>;
  cities: City[];
  localities: Locality[];
  /** Service-page slugs offered in each served locality. */
  services: Doc[];
  /** Quick-job packages offered in the launch city (public-site.md §4). */
  quickJobs?: { slug: string }[];
  /** The shop's live categories and products on sale (storefront.md §4). */
  categories?: { slug: string }[];
  products?: { slug: string }[];
  /** The live collections the homepage features (marketplace-operations.md §9 Q1). */
  collections?: { slug: string }[];
  /** Ops' active service groups, at `/services/<slug>` (services-and-pages.md §4). */
  serviceGroups?: { slug: string }[];
  /** Published trade events, at `/trade/events/<slug>` (trade-events.md §3). */
  events?: Doc[];
}

/** The site's own public pages (public-site.md §4). */
export const SITE_PAGES = [
  '/services',
  '/estimate',
  '/quick-jobs',
  '/cities',
  '/products',
  '/support',
  // The About us page and the EMI calculator (TF-UI-10).
  '/about',
  '/calculator',
  '/trade',
  '/policies',
  ...POLICY_SLUGS.map(policyPath),
  // The yearly dark-pattern self-audit (consumer-protection-2026.md CP10).
  '/dark-patterns',
] as const;

const cityId = (city: Locality['city']) => (typeof city === 'object' && city ? city.id : city);

/**
 * `view` is the edition in force: a page of a product the install leaves out is not listed (it
 * answers not found), and the place pages only where the install has services.
 */
export function sitemapEntries(
  siteUrl: string,
  input: SitemapInput,
  view: EditionView = COMBINED,
): MetadataRoute.Sitemap {
  const entry = (path: string, updatedAt: string, priority: number) => ({
    url: new URL(path, siteUrl).toString(),
    lastModified: updatedAt,
    priority,
  });
  const pages = (Object.keys(CONTENT_PREFIXES) as PrefixedCollection[]).flatMap((collection) =>
    (input.pages[collection] ?? []).map((doc) =>
      entry(
        contentPath.prefixed(collection, doc.slug),
        doc.updatedAt,
        collection === 'service-pages' ? 0.9 : 0.6,
      ),
    ),
  );
  // The `[city]` pages have no prefix of their own: they are the services' (lib/edition.ts).
  const served = view.parts['catalogue.services'] ? input.cities.filter((city) => city.served) : [];
  const places = served.flatMap((city) => {
    const localities = input.localities.filter((l) => cityId(l.city) === city.id);
    const later = (a: string, b: string) => (a > b ? a : b);
    return [
      entry(contentPath.city(city.slug), city.updatedAt, 0.8),
      ...input.services.map((service) =>
        entry(
          `${contentPath.city(city.slug)}/${service.slug}`,
          later(service.updatedAt, city.updatedAt),
          0.8,
        ),
      ),
      ...localities.flatMap((locality) => [
        entry(contentPath.locality(city.slug, locality.slug), locality.updatedAt, 0.7),
        ...input.services.map((service) =>
          entry(
            `${contentPath.locality(city.slug, locality.slug)}/${service.slug}`,
            later(service.updatedAt, locality.updatedAt),
            0.7,
          ),
        ),
      ]),
    ];
  });
  const site = SITE_PAGES.map((path) => entry(path, new Date(0).toISOString(), 0.9));
  const groups = (input.serviceGroups ?? []).map((g) =>
    entry(contentPath.prefixed('service-pages', g.slug), new Date(0).toISOString(), 0.8),
  );
  const jobs = (input.quickJobs ?? []).map((job) =>
    entry(`/quick-jobs/${job.slug}`, new Date(0).toISOString(), 0.7),
  );
  const shop = [
    ...(input.categories ?? []).map((c) =>
      entry(`/categories/${c.slug}`, new Date(0).toISOString(), 0.8),
    ),
    ...(input.products ?? []).map((p) =>
      entry(`/products/${p.slug}`, new Date(0).toISOString(), 0.7),
    ),
    ...(input.collections ?? []).map((c) =>
      entry(`/collections/${c.slug}`, new Date(0).toISOString(), 0.7),
    ),
  ];
  const events = (input.events ?? []).map((e) => entry(eventPath(e.slug), e.updatedAt, 0.6));
  return [
    entry('/', new Date(0).toISOString(), 1),
    ...site,
    ...jobs,
    ...shop,
    ...groups,
    ...pages,
    ...events,
    ...places,
  ].filter((e) => pathOn(view, new URL(e.url).pathname));
}
