// web's content plumbing without Next.js running (docs/design/content.md C1, C2, C4, C5): the
// CMS reader, structured data, rich text, the sitemap, revalidation, attribution in the
// middleware, and Catalogue's live service.
import { ATTRIBUTION_COOKIE, decodeAttribution } from '@platform/attribution';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { partsOf } from '@platform/kernel';
import { describe, expect, it, vi } from 'vitest';
import { PageFrame } from '../src/components/page-frame';
import { catalogueService, rupees, unitLabel } from '../src/lib/catalogue';
import { cmsReader } from '../src/lib/cms';
import { readEnv } from '../src/lib/config';
import { handleRevalidate, secretMatches } from '../src/lib/revalidate';
import { RichText, safeHref } from '../src/lib/rich-text';
import { sitemapEntries } from '../src/lib/sitemap';
import {
  article,
  breadcrumbs,
  faqPage,
  localBusiness,
  serialise,
  service,
} from '../src/lib/structured-data';
import { attributionUpdate, contentSecurityPolicy, proxy } from '../src/proxy';
import { renderAsync } from './render-async';

const SITE = 'https://brand.example';

/** A fake fetch that records each call and answers from a table of path → body. */
function fakeFetch(answers: Record<string, unknown>, status = 200) {
  const calls: {
    url: URL;
    init: RequestInit & { next?: { tags: string[]; revalidate: number } };
  }[] = [];
  const fetchImpl = vi.fn(async (input: string, init: RequestInit & { next?: unknown }) => {
    const url = new URL(input);
    calls.push({ url, init: init as never });
    const body = answers[url.pathname];
    if (body === undefined) return new Response('{}', { status: 404 });
    return Response.json(body, { status });
  });
  return { calls, fetchImpl };
}

describe('the CMS reader (C1, C4)', () => {
  it('asks for published documents only, cached under the collection tag', async () => {
    const page = { id: 1, slug: 'tiling', updatedAt: 'x', createdAt: 'x' };
    const { calls, fetchImpl } = fakeFetch({ '/api/service-pages': { docs: [page] } });
    const reader = cmsReader('http://cms.test', fetchImpl);
    expect(await reader.bySlug('service-pages', 'tiling')).toEqual(page);
    const [call] = calls;
    expect(call?.url.searchParams.get('where[_status][equals]')).toBe('published');
    expect(call?.url.searchParams.get('where[slug][equals]')).toBe('tiling');
    expect(call?.init.next).toEqual({ tags: ['cms:service-pages'], revalidate: 3600 });
    expect(await reader.all('service-pages')).toEqual([page]);
  });

  it('finds redirects under the moved collection’s tag, and serves only a published homepage', async () => {
    const { calls, fetchImpl } = fakeFetch({
      '/api/redirects': { docs: [{ to: '/services/floor-tiling' }] },
      '/api/globals/homepage': { heroTitle: 'Hi', _status: 'draft' },
    });
    const reader = cmsReader('http://cms.test', fetchImpl);
    expect(await reader.redirectFor('service-pages', '/services/tiling')).toBe(
      '/services/floor-tiling',
    );
    expect(calls[0]?.init.next?.tags).toEqual(['cms:service-pages']);
    expect(await reader.global('homepage')).toBeNull();
    expect(await reader.bySlug('articles', 'missing')).toBeNull();
    expect(await reader.all('articles')).toEqual([]);
  });

  it('fails loudly when the CMS errors, so the page shows an error rather than a false 404', async () => {
    const { fetchImpl } = fakeFetch({ '/api/articles': {} }, 500);
    await expect(cmsReader('http://cms.test', fetchImpl).all('articles')).rejects.toThrow(/500/);
  });
});

describe('structured data (C4)', () => {
  it('builds Service, FAQPage, Article, BreadcrumbList and the city business', () => {
    expect(
      service(SITE, {
        title: 'Tiling',
        summary: 'S',
        path: '/services/tiling',
        areaServed: 'Bengaluru',
      }),
    ).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Service',
      url: 'https://brand.example/services/tiling',
      provider: { '@type': 'Organization' },
      areaServed: { '@type': 'City', name: 'Bengaluru' },
    });
    expect(faqPage([])).toBeNull();
    expect(faqPage([{ question: 'Q?', answer: 'A.' }])).toMatchObject({
      '@type': 'FAQPage',
      mainEntity: [
        { '@type': 'Question', name: 'Q?', acceptedAnswer: { '@type': 'Answer', text: 'A.' } },
      ],
    });
    const story = article(SITE, {
      title: 'x'.repeat(200),
      description: 'D',
      path: '/ideas/a',
      published: '2026-10-01',
      modified: '2026-10-02',
      author: 'Asha',
      image: 'https://cdn/x.webp',
    });
    expect(story).toMatchObject({
      '@type': 'Article',
      author: { '@type': 'Person', name: 'Asha' },
      image: ['https://cdn/x.webp'],
    });
    expect((story as unknown as { headline: string }).headline).toHaveLength(110);
    expect(
      article(SITE, { title: 'T', description: 'D', path: '/x', published: 'a', modified: 'b' }),
    ).toMatchObject({
      author: { '@type': 'Organization' },
    });
    expect(
      breadcrumbs(SITE, [
        { name: 'Home', path: '/' },
        { name: 'Tiling', path: '/services/tiling' },
      ]),
    ).toMatchObject({
      itemListElement: [
        { position: 1, item: 'https://brand.example/' },
        { position: 2, item: 'https://brand.example/services/tiling' },
      ],
    });
    expect(
      localBusiness(SITE, { name: 'Bengaluru', state: 'Karnataka', path: '/bengaluru' }),
    ).toMatchObject({
      '@type': 'HomeAndConstructionBusiness',
      address: { addressLocality: 'Bengaluru', addressRegion: 'Karnataka', addressCountry: 'IN' },
    });
  });

  it('cannot be broken out of its script element', () => {
    expect(serialise({ name: '</script><script>alert(1)</script>' })).not.toContain('<');
  });
});

describe('rich text', () => {
  const doc = (children: unknown[]) => ({ root: { children } });
  const text = (value: string, format = 0) => ({ type: 'text', text: value, format });

  it('renders the editor’s blocks with React, never raw HTML', () => {
    const html = renderToStaticMarkup(
      <RichText
        value={doc([
          { type: 'heading', tag: 'h1', children: [text('Title')] },
          { type: 'heading', tag: 'h3', children: [text('Sub')] },
          {
            type: 'paragraph',
            children: [
              text('bold', 1),
              text('it', 2),
              text('u', 8),
              text('s', 4),
              text('c', 16),
              { type: 'linebreak' },
              text('<b>x</b>'),
            ],
          },
          {
            type: 'list',
            listType: 'number',
            children: [{ type: 'listitem', children: [text('one')] }],
          },
          {
            type: 'list',
            listType: 'bullet',
            children: [{ type: 'listitem', children: [text('dot')] }],
          },
          { type: 'quote', children: [text('q')] },
          { type: 'horizontalrule' },
          {
            type: 'link',
            fields: { url: 'https://x.example', newTab: true },
            children: [text('out')],
          },
          { type: 'link', fields: { url: 'javascript:alert(1)' }, children: [text('bad')] },
          { type: 'autolink', url: '/services/tiling', children: [text('in')] },
          { type: 'upload', value: { url: '/media/a.webp', alt: 'A room', width: 10, height: 5 } },
          { type: 'upload', value: { url: 'data:image/png;base64,xx' } },
          { type: 'mystery', children: [text('kept')] },
          { type: 'mystery' },
        ])}
      />,
    );
    expect(html).toContain('<h2>Title</h2>');
    expect(html).toContain('<h3>Sub</h3>');
    expect(html).toContain('<strong>bold</strong><em>it</em><u>u</u><s>s</s><code>c</code><br/>');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain(
      '<ol><li>one</li></ol><ul><li>dot</li></ul><blockquote>q</blockquote><hr/>',
    );
    expect(html).toContain(
      '<a href="https://x.example" target="_blank" rel="noopener noreferrer">out</a>',
    );
    expect(html).not.toContain('javascript:');
    expect(html).toContain('bad');
    expect(html).toContain('<a href="/services/tiling">in</a>');
    expect(html).toContain('alt="A room"');
    expect(html).not.toContain('data:');
    expect(html).toContain('kept');
    expect(renderToStaticMarkup(<RichText value={null} />)).toBe('');
  });

  it('allows only safe link schemes', () => {
    expect(['/a', 'https://a', 'http://a', 'mailto:a@b', 'tel:+91'].map(safeHref)).not.toContain(
      null,
    );
    expect(['//evil.example', 'javascript:x', 'data:x', '', undefined].map(safeHref)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('the page frame', () => {
  it('marks the current page in the breadcrumbs and embeds its structured data', async () => {
    const html = await renderAsync(
      <PageFrame
        siteUrl={SITE}
        crumbs={[{ name: 'Tiling', path: '/services/tiling' }]}
        structuredData={[null, { '@type': 'Service' }]}
        eyebrow="Service"
        title="Tiling"
        lede="Floors and walls"
      >
        <p>Body</p>
      </PageFrame>,
    );
    expect(html).toMatch(/<span aria-current="page"[^>]*>Tiling<\/span>/);
    expect(html).toMatch(/<h1[^>]*>Tiling<\/h1>/);
    expect(html.match(/application\/ld\+json/g)).toHaveLength(2);
  });
});

describe('the sitemap in a single-product install (editions.md §4.4)', () => {
  const at = '2026-10-14T00:00:00.000Z';
  const input = {
    pages: {
      'service-pages': [{ slug: 'tiling', updatedAt: at }],
      'material-guides': [{ slug: 'cement', updatedAt: at }],
      articles: [{ slug: 'a', updatedAt: at }],
    },
    cities: [{ id: 1, slug: 'bengaluru', updatedAt: at, served: true }],
    localities: [{ slug: 'indiranagar', updatedAt: at, city: 1 }],
    services: [{ slug: 'tiling', updatedAt: at }],
    quickJobs: [{ slug: 'tap-replacement' }],
    categories: [{ slug: 'tiles' }],
    products: [{ slug: 'grey-tile' }],
  };
  const paths = (edition: 'materials' | 'projects') =>
    sitemapEntries(SITE, input, { edition, parts: partsOf(edition) }).map((e) =>
      e.url.replace(SITE, ''),
    );

  it('lists no Projects page where the install is the shop', () => {
    const urls = paths('materials');
    expect(urls).toEqual(expect.arrayContaining(['/', '/products', '/categories/tiles', '/trade']));
    const projects = ['/services', '/estimate', '/quick-jobs', '/cost-guides'];
    expect(urls.filter((u) => projects.some((p) => u.startsWith(p)))).toEqual([]);
    // The place pages are the services'.
    expect(urls.some((u) => u.startsWith('/bengaluru'))).toBe(false);
  });

  it('lists no shop page where the install is Projects', () => {
    const urls = paths('projects');
    expect(urls).toEqual(
      expect.arrayContaining(['/services', '/quick-jobs/tap-replacement', '/bengaluru/tiling']),
    );
    const shop = ['/products', '/categories', '/trade', '/guides'];
    expect(urls.filter((u) => shop.some((p) => u.startsWith(p)))).toEqual([]);
  });
});

describe('the sitemap (C4)', () => {
  it('lists published pages and the composed place pages of served cities', () => {
    const at = '2026-10-14T00:00:00.000Z';
    const later = '2026-10-15T00:00:00.000Z';
    const entries = sitemapEntries(SITE, {
      pages: {
        'service-pages': [{ slug: 'tiling', updatedAt: later }],
        articles: [{ slug: 'a', updatedAt: at }],
      },
      cities: [
        { id: 1, slug: 'bengaluru', updatedAt: at, served: true },
        { id: 2, slug: 'pune', updatedAt: at, served: false },
      ],
      localities: [
        { slug: 'indiranagar', updatedAt: at, city: { id: 1 } },
        { slug: 'baner', updatedAt: at, city: 2 },
      ],
      services: [{ slug: 'tiling', updatedAt: later }],
      quickJobs: [{ slug: 'tap-replacement' }],
    });
    expect(entries.map((e) => e.url.replace(SITE, ''))).toEqual([
      '/',
      // Every service and group (services-and-pages.md).
      '/services',
      '/estimate',
      '/quick-jobs',
      // The city chooser (cities.md §4.4).
      '/cities',
      // The materials shop's front (storefront.md §4).
      '/products',
      '/support',
      // The About us page and the EMI calculator (TF-UI-10).
      '/about',
      '/calculator',
      // The trade section (trade-events.md §3).
      '/trade',
      // The policies (compliance.md §6).
      '/policies',
      '/policies/privacy',
      '/policies/terms',
      '/policies/refunds',
      '/policies/ranking',
      // The dark-pattern self-audit (TC-01 CP10).
      '/dark-patterns',
      '/quick-jobs/tap-replacement',
      '/services/tiling',
      '/ideas/a',
      '/bengaluru',
      '/bengaluru/tiling',
      '/bengaluru/indiranagar',
      '/bengaluru/indiranagar/tiling',
    ]);
    const of = (path: string) => entries.find((e) => e.url === `${SITE}${path}`);
    expect(of('/bengaluru/tiling')?.lastModified).toBe(later);
    expect(entries.at(-1)?.lastModified).toBe(later);
  });
});

describe('revalidation (C4)', () => {
  const call = (secret: string | null, body: unknown) =>
    new Request('http://web.test/api/revalidate', {
      method: 'POST',
      headers: secret ? { 'x-revalidate-secret': secret } : {},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const SECRET = 's'.repeat(24);

  it('refreshes each tag for the CMS, and nothing for anyone else', async () => {
    const revalidate = vi.fn();
    const ok = await handleRevalidate(call(SECRET, { tags: ['cms:articles'] }), SECRET, revalidate);
    expect(ok.status).toBe(200);
    expect(revalidate).toHaveBeenCalledWith('cms:articles');
    expect(
      (await handleRevalidate(call('wrong', { tags: ['cms:a'] }), SECRET, revalidate)).status,
    ).toBe(403);
    expect((await handleRevalidate(call(null, {}), SECRET, revalidate)).status).toBe(403);
    expect((await handleRevalidate(call(SECRET, 'not json'), SECRET, revalidate)).status).toBe(400);
    expect(
      (await handleRevalidate(call(SECRET, { tags: ['other:x'] }), SECRET, revalidate)).status,
    ).toBe(400);
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(secretMatches('short', SECRET)).toBe(false);
  });
});

describe('the middleware (C5)', () => {
  const request = (path: string, headers: Record<string, string> = {}) =>
    new NextRequest(`https://brand.example${path}`, { headers });

  it('sets a nonce CSP and records a campaign visit in the attribution cookie', () => {
    const response = proxy(request('/services/tiling?utm_source=google&utm_campaign=blr'));
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[\w+/=]+' 'strict-dynamic'/);
    const cookie = response.cookies.get(ATTRIBUTION_COOKIE);
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
    expect(decodeAttribution(cookie?.value)?.last).toMatchObject({
      source: 'google',
      campaign: 'blr',
    });
    expect(proxy(request('/ideas/x')).cookies.get(ATTRIBUTION_COOKIE)).toBeUndefined();
  });

  it('keeps the first touch when a later campaign arrives', () => {
    const first =
      proxy(request('/?utm_source=google')).cookies.get(ATTRIBUTION_COOKIE)?.value ?? '';
    const update = attributionUpdate(
      request('/?utm_source=meta', { cookie: `${ATTRIBUTION_COOKIE}=${first}` }),
      new Date(),
    );
    const both = decodeAttribution(update ?? undefined);
    expect([both?.first.source, both?.last.source]).toEqual(['google', 'meta']);
  });

  it('relaxes the CSP for local development only', () => {
    expect(contentSecurityPolicy('n', true)).toContain("'unsafe-eval'");
    expect(contentSecurityPolicy('n', false)).not.toContain("'unsafe-eval'");
    expect(contentSecurityPolicy('n', false)).toContain('upgrade-insecure-requests');
  });

  it("lets images come from Media's origin, which locally is plain http", () => {
    const csp = contentSecurityPolicy('n', false, 'http://localhost:4566/brand-media');
    expect(csp).toContain("img-src 'self' data: https: http://localhost:4566;");
    expect(contentSecurityPolicy('n', false)).toContain("img-src 'self' data: https:;");
    expect(contentSecurityPolicy('n', false, 'not a url')).toContain(
      "img-src 'self' data: https:;",
    );
  });
});

describe('Catalogue and formatting', () => {
  it('reads a live service, and renders without it when Catalogue cannot answer', async () => {
    const tiling = {
      code: 'tiling',
      name: 'Tiling',
      workItems: [{ id: 'wki_1', name: 'Floor', unit: 'sqft' }],
    };
    const { fetchImpl } = fakeFetch({ '/v1/catalogue/services': { services: [tiling] } });
    expect(await catalogueService('http://core.test', 'tiling', fetchImpl)).toEqual(tiling);
    expect(await catalogueService('http://core.test', 'painting', fetchImpl)).toBeNull();
    const broken = fakeFetch({ '/v1/catalogue/services': { nope: true } });
    expect(await catalogueService('http://core.test', 'tiling', broken.fetchImpl)).toBeNull();
    const down = fakeFetch({}, 503);
    expect(await catalogueService('http://core.test', 'tiling', down.fetchImpl)).toBeNull();
    const failing = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await catalogueService('http://core.test', 'tiling', failing)).toBeNull();
  });

  it('writes rupees the Indian way and names units plainly', () => {
    expect(rupees(105600)).toBe('₹1,05,600');
    expect(unitLabel('sqft', 'en')).toBe('sq ft');
    expect(unitLabel('furlong', 'en')).toBe('furlong');
  });

  it('names missing configuration', () => {
    const base = {
      WEB_URL: 'http://localhost:3000',
      CMS_URL: 'http://localhost:3004',
      CORE_API_URL: 'http://localhost:4002',
      IDENTITY_URL: 'http://localhost:4001',
      COMMS_URL: 'http://localhost:4003',
      SEARCH_URL: 'http://localhost:4006',
      WEB_REVALIDATE_SECRET: 'x'.repeat(24),
    };
    expect(readEnv(base).APP_ENV).toBe('development');
    expect(() => readEnv({ ...base, CMS_URL: undefined })).toThrow(/CMS_URL/);
    // The storefront's search is required; analytics are optional (storefront.md §6).
    expect(() => readEnv({ ...base, SEARCH_URL: undefined })).toThrow(/SEARCH_URL/);
    expect(readEnv(base).WORKERS_URL).toBeUndefined();
    const mock = { ...base, MOCK_ESIGN_WEBHOOK_SECRET: 'm'.repeat(24) };
    expect(readEnv(mock).MOCK_ESIGN_WEBHOOK_SECRET).toBe('m'.repeat(24));
    expect(() => readEnv({ ...mock, APP_ENV: 'production' })).toThrow(/mock/);
    expect(() => readEnv({ ...mock, APP_ENV: 'staging' })).toThrow(/development only/);
  });
});
