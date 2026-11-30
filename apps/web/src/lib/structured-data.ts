// JSON-LD for content pages (docs/design/content.md §4, C4), in the shapes schema.org and the
// search engines document: Service with FAQPage, Article, BreadcrumbList, and the business
// serving a city. Pure, so each shape is unit-tested.
import { brand as shipped, type BrandConfig } from '@brand/config';
import { translator, type Locale } from '../i18n/catalogue';
import { libStructuredData } from '../i18n/messages/lib-structured-data';

type Thing = Record<string, unknown> & { '@type': string };
const ld = (thing: Thing) => ({ '@context': 'https://schema.org', ...thing });

export interface Crumb {
  name: string;
  path: string;
}

export const breadcrumbs = (siteUrl: string, crumbs: readonly Crumb[]) =>
  ld({
    // i18n-ignore: schema.org type
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      // i18n-ignore: schema.org type
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: new URL(crumb.path, siteUrl).toString(),
    })),
  });

const provider = (siteUrl: string, brand: BrandConfig = shipped) => ({
  // i18n-ignore: schema.org type
  '@type': 'Organization',
  name: brand.names.product,
  url: siteUrl,
});

export const service = (
  siteUrl: string,
  page: { title: string; summary: string; path: string; areaServed?: string },
) =>
  ld({
    // i18n-ignore: schema.org type
    '@type': 'Service',
    name: page.title,
    description: page.summary,
    url: new URL(page.path, siteUrl).toString(),
    provider: provider(siteUrl),
    // i18n-ignore: schema.org type
    ...(page.areaServed ? { areaServed: { '@type': 'City', name: page.areaServed } } : {}),
  });

export const faqPage = (faqs: readonly { question: string; answer: string }[]) =>
  faqs.length === 0
    ? null
    : ld({
        // i18n-ignore: schema.org type
        '@type': 'FAQPage',
        mainEntity: faqs.map((faq) => ({
          // i18n-ignore: schema.org type
          '@type': 'Question',
          name: faq.question,
          // i18n-ignore: schema.org type
          acceptedAnswer: { '@type': 'Answer', text: faq.answer },
        })),
      });

export const article = (
  siteUrl: string,
  page: {
    title: string;
    description: string;
    path: string;
    published: string;
    modified: string;
    author?: string | null;
    image?: string | null;
  },
) =>
  ld({
    // i18n-ignore: schema.org type
    '@type': 'Article',
    headline: page.title.slice(0, 110),
    description: page.description,
    mainEntityOfPage: new URL(page.path, siteUrl).toString(),
    datePublished: page.published,
    dateModified: page.modified,
    // i18n-ignore: schema.org type
    author: page.author ? { '@type': 'Person', name: page.author } : provider(siteUrl),
    publisher: provider(siteUrl),
    ...(page.image ? { image: [page.image] } : {}),
  });

/** {Brand} as the business that serves a city, from the legal entity in the brand config. */
export const localBusiness = (
  siteUrl: string,
  city: { name: string; state: string; path: string },
  brand: BrandConfig = shipped,
) =>
  ld({
    // i18n-ignore: schema.org type
    '@type': 'HomeAndConstructionBusiness',
    name: `${brand.names.product} ${city.name}`,
    url: new URL(city.path, siteUrl).toString(),
    telephone: brand.support.phone,
    // i18n-ignore: schema.org type
    areaServed: { '@type': 'City', name: city.name },
    address: {
      // i18n-ignore: schema.org type
      '@type': 'PostalAddress',
      addressLocality: city.name,
      addressRegion: city.state,
      addressCountry: 'IN',
    },
  });

/** A fixed-price job as a Service with its price (public-site.md §4), in rupees. */
export const pricedService = (
  siteUrl: string,
  job: { name: string; summary: string; path: string; city: string; pricePaise: string },
) =>
  ld({
    // i18n-ignore: schema.org type
    '@type': 'Service',
    name: job.name,
    description: job.summary,
    url: new URL(job.path, siteUrl).toString(),
    provider: provider(siteUrl),
    // i18n-ignore: schema.org type
    areaServed: { '@type': 'City', name: job.city },
    offers: {
      // i18n-ignore: schema.org type
      '@type': 'Offer',
      price: `${BigInt(job.pricePaise) / 100n}.${String(BigInt(job.pricePaise) % 100n).padStart(2, '0')}`,
      priceCurrency: 'INR',
      availability: 'https://schema.org/InStock',
    },
  });

/** A verified professional's public profile (public-site.md §4; pro-app.md V7). */
export const professional = (
  siteUrl: string,
  pro: {
    name: string;
    about: string;
    path: string;
    trades: readonly string[];
    image?: string | null;
    /** Published reviews only; without any, no rating is claimed. */
    reviews?: { count: number; average: number | null } | null;
  },
) =>
  ld({
    // i18n-ignore: schema.org type
    '@type': 'HomeAndConstructionBusiness',
    name: pro.name,
    description: pro.about || undefined,
    url: new URL(pro.path, siteUrl).toString(),
    knowsAbout: pro.trades,
    ...(pro.image ? { image: [pro.image] } : {}),
    ...(pro.reviews && pro.reviews.count > 0 && pro.reviews.average !== null
      ? {
          aggregateRating: {
            // i18n-ignore: schema.org type
            '@type': 'AggregateRating',
            ratingValue: pro.reviews.average,
            reviewCount: pro.reviews.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
  });

/** A trade event (trade-events.md §3): online, or at its venue; {Brand} organises it. */
export const event = (
  siteUrl: string,
  page: {
    title: string;
    summary: string;
    path: string;
    startsAt: string;
    endsAt: string;
    online: boolean;
    venue?: string | null;
    city?: string | null;
    image?: string | null;
  },
  locale: Locale,
) => {
  const url = new URL(page.path, siteUrl).toString();
  return ld({
    // i18n-ignore: schema.org type
    '@type': 'Event',
    name: page.title,
    description: page.summary,
    url,
    startDate: page.startsAt,
    endDate: page.endsAt,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: page.online
      ? 'https://schema.org/OnlineEventAttendanceMode'
      : 'https://schema.org/OfflineEventAttendanceMode',
    // i18n-ignore: schema.org type (the place's name is data, or the words from the catalogue)
    location: page.online
      ? { '@type': 'VirtualLocation', url }
      : {
          '@type': 'Place',
          name: page.venue || page.city || translator(locale, libStructuredData)('venueTba'),
          address: {
            '@type': 'PostalAddress',
            ...(page.city ? { addressLocality: page.city } : {}),
            addressCountry: 'IN',
          },
        },
    organizer: provider(siteUrl),
    ...(page.image ? { image: [page.image] } : {}),
  });
};

/**
 * JSON for a `<script type="application/ld+json">`: `<` is escaped so content can never close
 * the script element.
 */
export const serialise = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
