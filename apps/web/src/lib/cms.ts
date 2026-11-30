// Reads published content from the CMS (docs/design/content.md §4, C1, C4). Every response is
// cached in Next's data cache under its collection's tag, which the CMS refreshes on publish;
// after an hour it refreshes anyway, in case a refresh call was lost.
import { contentTag } from '@platform/contracts/content';

export const CONTENT_TTL_SECONDS = 3600;

type Fetch = (input: string, init: RequestInit & { next?: unknown }) => Promise<Response>;

export interface Lexical {
  root: { children: unknown[] };
}

export interface Seo {
  title?: string | null;
  description?: string | null;
  image?: { url?: string | null } | number | null;
}

/** The fields every page document has; each page type adds its own. */
export interface ContentDoc {
  id: number;
  slug: string;
  title?: string;
  name?: string;
  updatedAt: string;
  createdAt: string;
  meta?: Seo;
  [field: string]: unknown;
}

export interface CmsReader {
  /** A published document by slug, or null. */
  bySlug<T extends ContentDoc = ContentDoc>(collection: string, slug: string): Promise<T | null>;
  /** Every published document of a collection (for the sitemap and lists), newest first. */
  all<T extends ContentDoc = ContentDoc>(collection: string, limit?: number): Promise<T[]>;
  global<T>(slug: string): Promise<T | null>;
  /** Where an old URL of this collection's pages moved to, if it did (C2). */
  redirectFor(collection: string, path: string): Promise<string | null>;
}

export function cmsReader(baseUrl: string, fetchImpl: Fetch = fetch): CmsReader {
  async function get<T>(path: string, params: Record<string, string>, tag: string) {
    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const res = await fetchImpl(url.toString(), {
      next: { tags: [contentTag(tag)], revalidate: CONTENT_TTL_SECONDS },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`CMS ${url.pathname} answered ${res.status}`);
    return (await res.json()) as T;
  }

  // Published only, asked for explicitly as well as enforced by the CMS's access rules.
  const published = { 'where[_status][equals]': 'published', depth: '1' };

  return {
    async bySlug<T extends ContentDoc>(collection: string, slug: string) {
      const found = await get<{ docs: T[] }>(
        `/api/${collection}`,
        { ...published, 'where[slug][equals]': slug, limit: '1' },
        collection,
      );
      return found?.docs[0] ?? null;
    },

    async all<T extends ContentDoc>(collection: string, limit = 1000) {
      const found = await get<{ docs: T[] }>(
        `/api/${collection}`,
        { ...published, limit: String(limit), sort: '-updatedAt', depth: '0' },
        collection,
      );
      return found?.docs ?? [];
    },

    async global<T>(slug: string) {
      const found = await get<T & { _status?: string }>(
        `/api/globals/${slug}`,
        { depth: '1' },
        slug,
      );
      return found?._status === 'published' ? found : null;
    },

    async redirectFor(collection: string, path: string) {
      const found = await get<{ docs: { to: string }[] }>(
        '/api/redirects',
        { 'where[from][equals]': path, limit: '1' },
        collection,
      );
      return found?.docs[0]?.to ?? null;
    },
  };
}
