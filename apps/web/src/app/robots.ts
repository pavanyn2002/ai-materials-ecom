// /robots.txt: everything public may be crawled, except the API; staging and development are
// kept out of search results entirely.
import type { MetadataRoute } from 'next';
import { absolute } from '../lib/content';
import { env } from '../lib/config';

// Depends on the deployment's APP_ENV, so it is decided at request time, not build time.
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  if (env().APP_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/api/' },
    sitemap: absolute('/sitemap.xml'),
  };
}
