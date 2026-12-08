// The contract between the CMS and `web` (docs/design/content.md §2, §4): where each kind of
// page lives, and the revalidation call the CMS makes when content is published (C4).
import { z } from 'zod';

/** Payload collection slugs that `web` renders, with the URL prefix of their pages. */
export const CONTENT_PREFIXES = {
  'service-pages': '/services',
  'cost-guides': '/cost-guides',
  'material-guides': '/guides',
  articles: '/ideas',
  galleries: '/projects',
} as const;
export type PrefixedCollection = keyof typeof CONTENT_PREFIXES;

/** Cities live at `/<city>`, so they may not take a slug the site already uses. */
export const RESERVED_SLUGS = [
  'services', 'cost-guides', 'guides', 'ideas', 'projects', 'products', 'categories',
  'collections', 'api', 'admin', 'account', 'login', 'search', 'cart', 'checkout', 'about',
  'contact', 'policies', 'grievance', 'sitemap.xml', 'robots.txt',
  // The public site's own pages (R1-17, docs/design/public-site.md §4).
  'pros', 'quick-jobs', 'estimate', 'offline', 'pay', 'sign', 'manifest.webmanifest', 'sw.js',
  // The support desk (R1-43) and the storefront's compare and moodboards (R1-16, storefront.md).
  'support', 'compare', 'boards',
  // Shared carts (R2-08, docs/design/shared-carts.md) and client boards (R2-21, client-boards.md).
  'c', 'b',
  // The style quiz (R2-13, docs/design/style-quiz.md).
  'style',
  // A supplier's invite to a trade account (R2-53, docs/design/supplier-invites.md).
  'trade',
  // A vendor's quote for an off-platform client (R2-33, docs/design/toolkit.md).
  'q',
  // The city chooser (R3-01, docs/design/cities.md §4.3).
  'cities',
  // The yearly dark-pattern self-audit (TC-01, consumer-protection-2026.md CP10).
  'dark-patterns',
  // Where the proxy serves a page of a product the edition leaves out (editions.md §4.4, FE-03).
  'not-in-edition',
  // The EMI calculator (TF-UI-10); `about` is reserved above.
  'calculator',
  // The mock video provider's join links (`/consult/{key}`, core-api scheduling/video.ts).
  'consult',
  // Common alternative addresses, redirected to the pages that serve them (TF-UI-10).
  'contact-us', 'help', 'privacy-policy', 'terms-and-conditions', 'add-on',
  // Hindi and Kannada pages are /hi/... and /kn/... (R3-02, docs/design/i18n.md §4).
  'hi', 'kn', 'en',
  // Every language a deployment may add at runtime has its prefix too (R3-34, locales.ts
  // KNOWN_LANGUAGES; adaptability.md §9: a language code is never a city or a page).
  'as', 'bn', 'brx', 'doi', 'gu', 'kok', 'ks', 'mai', 'ml', 'mni', 'mr', 'ne', 'or', 'pa', 'sa',
  'sat', 'sd', 'ta', 'te', 'ur',
] as const; // prettier-ignore

export const CONTENT_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A page on the public site: no other origin, no query (R1-52: CMS redirects stay on the site). */
export const isSitePath = (value: unknown): value is string =>
  typeof value === 'string' && /^\/[a-z0-9/-]{0,200}$/.test(value) && !value.includes('//');

export const contentPath = {
  prefixed: (collection: PrefixedCollection, slug: string) =>
    `${CONTENT_PREFIXES[collection]}/${slug}`,
  city: (city: string) => `/${city}`,
  locality: (city: string, locality: string) => `/${city}/${locality}`,
};

/** Every page that shows a collection is cached under this tag in `web`. */
export const contentTag = (collection: string) => `cms:${collection}`;

/** `POST <web>/api/revalidate`, with the shared secret in `x-revalidate-secret`. */
export const RevalidateRequest = z.object({
  tags: z
    .array(z.string().regex(/^cms:[a-z-]+$/))
    .min(1)
    .max(20),
});
export type RevalidateRequest = z.infer<typeof RevalidateRequest>;
