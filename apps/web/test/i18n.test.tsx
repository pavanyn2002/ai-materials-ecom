// Languages on the public site (R3-02, docs/design/i18n.md §4–§7): which language a request is
// served in, the proxy's rewrite, redirect and cookie, the switch's return address, links that
// keep the language, hreflang, and the frame in Hindi and Kannada.
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_HOME, FRAME_PAGE } from './default-edition';
import { renderAsync } from './render-async';

/** The request headers the proxy set, as a page would read them. */
const request = new Map<string, string>();
vi.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => request.get(name) ?? null }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('../src/app/actions/language', () => ({ switchLanguage: async () => undefined }));

const { routeLocale, switchTarget, localeHref, isLocalisedPage } =
  await import('../src/i18n/routing');
const { localeAlternates, withLanguages, openGraphLocale, indexedLocales } =
  await import('../src/i18n/seo');
const { translator } = await import('../src/i18n/catalogue');
const { site } = await import('../src/i18n/messages/site');
const { LocaleProvider, useT } = await import('../src/i18n/client');
const { proxy } = await import('../src/proxy');

const SITE = 'https://brand.example';
/** A page of the default edition with its own link in the frame (the services in Combined). */
const PAGE = FRAME_PAGE.path;
const get = (pathname: string, cookie?: string, method = 'GET', search = '') =>
  routeLocale({ pathname, search, method, cookie });

describe('which language a request is served in', () => {
  it('serves a prefixed public page in its language and remembers it', () => {
    expect(get('/hi/services/tiling')).toEqual({
      locale: 'hi',
      path: '/services/tiling',
      rewrite: true,
      redirectTo: null,
      remember: 'hi',
    });
    expect(get('/kn', 'kn')).toMatchObject({ locale: 'kn', path: '/', remember: null });
  });

  it('sends a reader of Hindi or Kannada to the prefixed public page, never a form post', () => {
    expect(get('/services', 'kn', 'GET', '?city=pune').redirectTo).toBe('/kn/services?city=pune');
    expect(get('/', 'hi').redirectTo).toBe('/hi');
    expect(get('/services', 'kn', 'POST')).toMatchObject({ locale: 'kn', redirectTo: null });
    expect(get('/services', 'en')).toMatchObject({ locale: 'en', redirectTo: null });
  });

  it('keeps a person’s own pages and flows unprefixed, in the cookie’s language', () => {
    for (const path of ['/account/projects', '/cart', '/pay/mock/x', '/q/tok', '/search']) {
      expect(isLocalisedPage(path)).toBe(false);
      expect(get(path, 'hi')).toMatchObject({ locale: 'hi', redirectTo: null, rewrite: false });
    }
    expect(isLocalisedPage('/accounts-guide')).toBe(true);
  });

  it('never puts the app’s routes or assets under a language', () => {
    for (const path of ['/hi/api/revalidate', '/kn/_next/static/x.js', '/hi/api']) {
      expect(get(path, 'hi')).toEqual({
        locale: 'hi',
        path,
        rewrite: false,
        redirectTo: null,
        remember: null,
      });
    }
    expect(get('/hi/apiary').rewrite).toBe(true);
  });

  it('treats a tampered or unknown cookie as English', () => {
    for (const cookie of ['ta', '<script>', 'hi;kn', '']) {
      expect(get('/services', cookie)).toMatchObject({ locale: 'en', redirectTo: null });
    }
  });
});

describe('the proxy', () => {
  const run = (url: string, cookie?: string) =>
    proxy(new NextRequest(url, cookie ? { headers: { cookie: `locale=${cookie}` } } : {}));

  it('serves /hi/… as the plain page with x-locale set, and keeps the language a year', () => {
    const response = run(`${SITE}/hi${PAGE}?x=1`);
    expect(response.headers.get('x-middleware-rewrite')).toBe(`${SITE}${PAGE}?x=1`);
    expect(response.headers.get('x-middleware-request-x-locale')).toBe('hi');
    expect(response.headers.get('x-middleware-request-x-page-path')).toBe(`${PAGE}?x=1`);
    // Hindi is a machine draft until reviewed: readable, not indexed (U15).
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(run(`${SITE}${PAGE}`).headers.get('x-robots-tag')).toBeNull();
    expect(response.cookies.get('locale')).toMatchObject({
      value: 'hi',
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 86_400,
    });
  });

  it('overrides a client’s own x-locale', () => {
    const response = proxy(
      new NextRequest(`${SITE}${ACCOUNT_HOME}`, { headers: { 'x-locale': 'kn' } }),
    );
    expect(response.headers.get('x-middleware-request-x-locale')).toBe('en');
  });

  it('redirects a Kannada reader to the Kannada page', () => {
    const response = run(`${SITE}/products?q=tile`, 'kn');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${SITE}/kn/products?q=tile`);
  });
});

describe('the language switch’s return address', () => {
  it('returns to the same page in the new language', () => {
    expect(switchTarget('hi', '/services/tiling?city=pune')).toBe('/hi/services/tiling?city=pune');
    expect(switchTarget('en', '/kn/services')).toBe('/services');
    expect(switchTarget('kn', '/hi')).toBe('/kn');
    expect(switchTarget('kn', '/account/orders')).toBe('/account/orders');
  });

  it('never leaves the site', () => {
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '/a b',
      42,
      undefined,
    ]) {
      expect(switchTarget('hi', bad)).toBe('/hi');
    }
    // Paths that only become `//evil.example` once the URL is normalised.
    for (const bad of [
      '/.//evil.example',
      '/%2e//evil.example',
      '/a/..//evil.example',
      '/hi//evil.example',
    ]) {
      expect(switchTarget('en', bad)).toBe('/');
    }
  });
});

describe('links and hreflang', () => {
  it('prefixes links to public pages only', () => {
    expect(localeHref('hi', '/services')).toBe('/hi/services');
    expect(localeHref('kn', '/#how')).toBe('/kn#how');
    expect(localeHref('kn', '/products?q=x')).toBe('/kn/products?q=x');
    expect(localeHref('hi', '/account/projects')).toBe('/account/projects');
    expect(localeHref('hi', '/hi/services')).toBe('/hi/services');
    expect(localeHref('hi', 'https://other.example/x')).toBe('https://other.example/x');
    expect(localeHref('en', '/services')).toBe('/services');
  });

  const ALL = ['en', 'hi', 'kn'] as const;

  it('names a page in every language with English as the default, canonical in its own', () => {
    expect(localeAlternates(SITE, '/services', 'kn', ALL)).toEqual({
      canonical: `${SITE}/kn/services`,
      languages: {
        'en-IN': `${SITE}/services`,
        'hi-IN': `${SITE}/hi/services`,
        'kn-IN': `${SITE}/kn/services`,
        'x-default': `${SITE}/services`,
      },
    });
    expect(localeAlternates(SITE, '/', 'hi', ALL).languages['hi-IN']).toBe(`${SITE}/hi`);
    expect(openGraphLocale('hi')).toEqual({ locale: 'hi_IN', alternateLocale: ['en_IN', 'kn_IN'] });
  });

  it('lists every sitemap page in its languages', () => {
    const [entry] = withLanguages(SITE, [{ url: `${SITE}/cost-guides/tiling` }], ALL);
    expect(entry?.alternates?.languages).toMatchObject({
      'hi-IN': `${SITE}/hi/cost-guides/tiling`,
      'kn-IN': `${SITE}/kn/cost-guides/tiling`,
    });
  });

  it('names only English and reviewed languages to search engines (U15)', () => {
    expect(indexedLocales()).toEqual(['en']);
    expect(indexedLocales({ hi: 'reviewed', kn: 'draft-machine' })).toEqual(['en', 'hi']);
    expect(localeAlternates(SITE, '/services', 'kn')).toEqual({
      canonical: `${SITE}/kn/services`,
      languages: { 'en-IN': `${SITE}/services`, 'x-default': `${SITE}/services` },
    });
    const [entry] = withLanguages(SITE, [{ url: `${SITE}/cost-guides/tiling` }]);
    expect(Object.keys(entry?.alternates?.languages ?? {})).toEqual(['en-IN', 'x-default']);
  });
});

describe('the frame in three languages', () => {
  it('translates with the same keys and keeps values as given', () => {
    expect(translator('en', site)('navServices')).toBe('Services');
    expect(translator('hi', site)('navServices')).toBe('सेवाएँ');
    expect(translator('kn', site)('cityYours', { city: 'Mysuru' })).toBe(
      'ನಿಮ್ಮ ನಗರ: Mysuru. ಬೇರೆ ನಗರ ಆಯ್ಕೆಮಾಡಿ',
    );
  });

  it('gives client components the provider’s language, and English without one', () => {
    function Label() {
      return <span>{useT(site)('language')}</span>;
    }
    expect(renderToStaticMarkup(<Label />)).toBe('<span>Language</span>');
    expect(
      renderToStaticMarkup(
        <LocaleProvider locale="kn">
          <Label />
        </LocaleProvider>,
      ),
    ).toBe('<span>ಭಾಷೆ</span>');
  });

  it('renders the header and footer in Hindi, its links kept in Hindi', async () => {
    request.set('x-locale', 'hi');
    request.set('x-page-path', PAGE);
    vi.resetModules();
    const { SiteHeader, SiteFooter } = await import('../src/components/site-chrome');
    const header = await renderAsync(<SiteHeader />);
    expect(header).toMatch(new RegExp(`href="/hi${PAGE}"[^>]*>${site.hi[FRAME_PAGE.key]}</a>`));
    expect(header).toContain('aria-label="मेन्यू"');
    expect(header).toMatch(new RegExp(`href="${ACCOUNT_HOME}"[^>]*>आपका खाता</a>`));
    const footer = await renderAsync(<SiteFooter />);
    expect(footer).toContain('aria-label="भाषा"');
    expect(footer).toContain(`name="returnTo" value="${PAGE}"`);
    expect(footer).toMatch(/aria-pressed="true"[^>]*>हिन्दी</);
    request.clear();
    // A fresh module graph: the frame now brings @brand/site-ui's chrome (TF-UI-03), which takes
    // longer than 5 s to import on a loaded gate machine.
  }, 30_000);
});
