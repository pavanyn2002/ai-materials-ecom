// Languages at runtime on the public site (R3-34, docs/design/adaptability.md §9): the build's
// manifest equals the catalogues; a sample Tamil pack (tests only, D42: no language is enabled)
// fits the manifest, its broken placeholder is refused, and its coverage is counted; pages render
// in Tamil with a key the pack lacks in English; Hindi keeps its own catalogue under a pack; the
// list in force drives prefixes, the cookie, hreflang and `noindex`; core-api's answers are read
// defensively.
import {
  buildAppManifest,
  I18N_MANIFEST,
  packCoverage,
  packProblems,
  TranslationPack,
} from '@platform/contracts/i18n-manifest';
import { languagesFrom } from '@platform/contracts/locales';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCatalogues } from '../scripts/catalogues';
import { FRAME_PAGE } from './default-edition';
import { renderAsync } from './render-async';

/** The request headers the proxy set, as a page would read them. */
const request = new Map<string, string>();
vi.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => request.get(name) ?? null }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('../src/app/actions/language', () => ({ switchLanguage: async () => undefined }));

const catalogue = await import('../src/i18n/catalogue');
const { translator, keepPack, keepLanguages, messagesIn, languages } = catalogue;
const { routeLocale, localeHref } = await import('../src/i18n/routing');
const { indexedLocales, isIndexedLocale, languageUrls, openGraphLocale } =
  await import('../src/i18n/seo');
const { readLanguages, readPack, createLanguagesHolder, createLanguageSource } =
  await import('../src/i18n/remote');
const { LocaleProvider, useT } = await import('../src/i18n/client');
const { site } = await import('../src/i18n/messages/site');

const SITE = 'https://brand.example';
const TAMIL_DRAFT = languagesFrom([{ code: 'ta', status: 'draft' }]);
const TAMIL_LIVE = languagesFrom([{ code: 'ta', status: 'live' }]);
/** A sample pack's messages for the site's frame: some keys, not all. */
const TAMIL_SITE = {
  navServices: 'சேவைகள்',
  yourAccount: 'உங்கள் கணக்கு',
  cityYours: 'உங்கள் நகரம்: {city}. வேறு நகரத்தைத் தேர்ந்தெடுக்கவும்',
};

afterEach(() => {
  keepPack('ta', null);
  keepPack('hi', null);
  keepLanguages(null);
  request.clear();
});

const catalogues = await loadCatalogues();

describe('the manifest (R3-34)', () => {
  it('names every catalogue by its export, once', () => {
    expect(catalogues.length).toBeGreaterThan(100);
    expect(new Set(catalogues.map((c) => c.namespace)).size).toBe(catalogues.length);
    expect(catalogues.find((c) => c.namespace === 'site')?.en).toEqual(site.en);
  });

  it('equals the catalogues’ keys and shapes (run `pnpm contracts:generate` when it does not)', () => {
    expect(I18N_MANIFEST.web).toEqual(buildAppManifest('web', catalogues));
  });

  it('checks a sample Tamil pack against the catalogues: fits, refused when broken, coverage', () => {
    const manifest = { ...I18N_MANIFEST, web: buildAppManifest('web', catalogues) };
    const pack = (messages: Record<string, string>) =>
      TranslationPack.parse({
        format: 'brand:translation-pack/1',
        lang: 'ta',
        tag: 'ta-IN',
        endonym: 'தமிழ்',
        script: 'Tamil',
        apps: { web: { site: messages } },
        reviewStatus: 'draft-machine',
      });
    expect(packProblems(pack(TAMIL_SITE), manifest)).toEqual([]);
    expect(packProblems(pack({ cityYours: 'உங்கள் நகரம்: {town}. வேறு நகரம்' }), manifest)).toEqual(
      ['web.site.cityYours: has {town} where the English has {city}'],
    );
    const coverage = packCoverage(pack(TAMIL_SITE), manifest).web;
    const total = Object.keys(site.en).length;
    expect(coverage.namespaces['site']).toMatchObject({ translated: 3, total });
    expect(coverage.namespaces['site']?.missing).toContain('language');
    expect(coverage.translated).toBe(3);
    expect(coverage.percent).toBeLessThan(1);
  });
});

describe('a pack over the catalogues', () => {
  it('translates Tamil key by key, and shows English for a key the pack lacks', () => {
    keepPack('ta', { site: TAMIL_SITE });
    const t = translator('ta', site);
    expect(t('navServices')).toBe('சேவைகள்');
    expect(t('cityYours', { city: 'Mysuru' })).toBe(
      'உங்கள் நகரம்: Mysuru. வேறு நகரத்தைத் தேர்ந்தெடுக்கவும்',
    );
    expect(t('language')).toBe('Language');
    expect(t.locale).toBe('ta-IN');
    expect(messagesIn('ta', site).navServices).toBe('சேவைகள்');
    expect(messagesIn('ta', site).menu).toBe('Menu');
  });

  it('overrides a shipped language per key, keeping its own catalogue for the rest', () => {
    expect(translator('hi', site)('navServices')).toBe('सेवाएँ');
    keepPack('hi', { site: { navServices: 'हमारी सेवाएँ' } });
    expect(translator('hi', site)('navServices')).toBe('हमारी सेवाएँ');
    expect(translator('hi', site)('language')).toBe('भाषा');
    keepPack('hi', null);
    expect(translator('hi', site)('navServices')).toBe('सेवाएँ');
    expect(translator('en', site)('navServices')).toBe('Services');
  });

  it('reaches client components through the provider', () => {
    function Label() {
      const t = useT(site);
      return (
        <span>
          {t('navServices')} / {t('language')}
        </span>
      );
    }
    expect(
      renderToStaticMarkup(
        <LocaleProvider locale="ta" languages={TAMIL_DRAFT} pack={{ site: TAMIL_SITE }}>
          <Label />
        </LocaleProvider>,
      ),
    ).toBe('<span>சேவைகள் / Language</span>');
    expect(languages().map((l) => l.code)).toEqual(['en', 'hi', 'kn', 'ta']);
  });

  it('renders the frame in Tamil, its links under /ta, a missing key in English', async () => {
    request.set('x-locale', 'ta');
    request.set('x-page-path', FRAME_PAGE.path);
    vi.resetModules();
    const fresh = await import('../src/i18n/catalogue');
    fresh.keepLanguages(TAMIL_DRAFT);
    fresh.keepPack('ta', { site: TAMIL_SITE });
    const { SiteHeader, SiteFooter } = await import('../src/components/site-chrome');
    const header = await renderAsync(<SiteHeader />);
    // The default edition's own link: the pack's Tamil, else (a missing key) the English.
    const { site } = await import('../src/i18n/messages/site');
    const label = (TAMIL_SITE as Record<string, string>)[FRAME_PAGE.key] ?? site.en[FRAME_PAGE.key];
    expect(header).toMatch(new RegExp(`href="/ta${FRAME_PAGE.path}"[^>]*>${label}</a>`));
    expect(header).toContain('aria-label="Menu"');
    const footer = await renderAsync(<SiteFooter />);
    expect(footer).toMatch(/aria-pressed="true"[^>]*>தமிழ்</);
    expect(footer).toContain('lang="ta-IN"');
    fresh.keepPack('ta', null);
    fresh.keepLanguages(null);
  }, 30_000);
});

describe('the list in force', () => {
  const get = (pathname: string, cookie?: string, list = TAMIL_DRAFT) =>
    routeLocale({ pathname, search: '', method: 'GET', cookie }, list);

  it('serves a listed language at its prefix and from the cookie', () => {
    expect(get('/ta/services')).toMatchObject({
      locale: 'ta',
      path: '/services',
      rewrite: true,
      remember: 'ta',
    });
    expect(get('/services', 'ta').redirectTo).toBe('/ta/services');
    // Without the list (or once hidden) Tamil is neither a prefix nor a choice.
    expect(get('/ta/services', undefined, languagesFrom(undefined))).toMatchObject({
      locale: 'en',
      rewrite: false,
    });
    expect(get('/services', 'ta', languagesFrom([{ code: 'ta', status: 'hidden' }]))).toMatchObject(
      { locale: 'en', redirectTo: null },
    );
    keepLanguages(TAMIL_DRAFT);
    expect(localeHref('ta', '/services')).toBe('/ta/services');
    expect(localeHref('ta', '/ta/services')).toBe('/ta/services');
  });

  it('keeps a draft language out of hreflang and marks it noindex; a live one is in', () => {
    expect(indexedLocales(TAMIL_DRAFT)).toEqual(['en']);
    expect(isIndexedLocale('ta', TAMIL_DRAFT)).toBe(false);
    expect(isIndexedLocale('ta', TAMIL_LIVE)).toBe(true);
    expect(Object.keys(languageUrls(SITE, '/services', indexedLocales(TAMIL_LIVE)))).toEqual([
      'en-IN',
      'ta-IN',
      'x-default',
    ]);
    keepLanguages(TAMIL_DRAFT);
    expect(Object.keys(languageUrls(SITE, '/services'))).toEqual(['en-IN', 'x-default']);
    expect(openGraphLocale('ta')).toEqual({
      locale: 'ta_IN',
      alternateLocale: ['en_IN', 'hi_IN', 'kn_IN'],
    });
  });

  it('is the shipped one, as before, until core-api answers', () => {
    expect(languages().map((l) => [l.code, l.status])).toEqual([
      ['en', 'live'],
      ['hi', 'draft'],
      ['kn', 'draft'],
    ]);
    expect(indexedLocales()).toEqual(['en']);
  });
});

describe('core-api’s answers', () => {
  const answering = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('reads the list, and nothing when core-api cannot answer', async () => {
    const list = await readLanguages(
      SITE,
      answering(200, { languages: [{ code: 'ta', status: 'draft' }, { code: 'xx' }] }),
    );
    expect(list?.map((l) => l.code)).toEqual(['en', 'hi', 'kn', 'ta']);
    expect(await readLanguages(SITE, answering(500, {}))).toBeNull();
    expect(await readLanguages(SITE, answering(200, { languages: 'all' }))).toBeNull();
    const failing = vi.fn(async () => {
      throw new Error('down');
    });
    expect(await readLanguages(SITE, failing)).toBeNull();
  });

  it('reads a pack: its messages, none for a language not served, nothing on a fault', async () => {
    const fetchPack = answering(200, { messages: { site: TAMIL_SITE } });
    expect(await readPack(SITE, 'ta', fetchPack)).toEqual({ site: TAMIL_SITE });
    expect(fetchPack).toHaveBeenCalledWith(`${SITE}/v1/i18n/ta/web`, expect.anything());
    expect(await readPack(SITE, 'ta', answering(404, {}))).toEqual({});
    expect(await readPack(SITE, 'ta', answering(503, {}))).toBeNull();
    expect(await readPack(SITE, 'ta', answering(200, { messages: { site: { a: 1 } } }))).toBeNull();
  });

  it('holds the list for the proxy and reads it again in the background', async () => {
    let now = 0;
    const read = vi.fn(async () => TAMIL_DRAFT);
    const held = createLanguagesHolder(read, () => now);
    expect(held().map((l) => l.code)).toEqual(['en', 'hi', 'kn']);
    await vi.waitFor(() => expect(held().map((l) => l.code)).toContain('ta'));
    expect(read).toHaveBeenCalledTimes(1);
    now = 61_000;
    held();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    const failing = createLanguagesHolder(async () => {
      throw new Error('down');
    });
    expect(failing().map((l) => l.code)).toEqual(['en', 'hi', 'kn']);
  });

  it('serves pages what it holds at once and reads core-api again in the background', async () => {
    let now = 0;
    let answer: (res: Response) => void = () => undefined;
    const pending = () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      });
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const fetchImpl = vi.fn((url: string) =>
      url.endsWith('/v1/i18n/languages')
        ? pending()
        : Promise.resolve(json({ messages: { site: TAMIL_SITE } })),
    );
    const source = createLanguageSource(SITE, fetchImpl, () => now);
    // The shipped list first, without waiting on core-api; the list read lands later.
    expect(source.languages().map((l) => l.code)).toEqual(['en', 'hi', 'kn']);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    answer(json({ languages: [{ code: 'ta', status: 'draft' }] }));
    await vi.waitFor(() => expect(source.languages().map((l) => l.code)).toContain('ta'));
    // A language's first page waits for its pack once; later pages are served what is held.
    expect(await source.pack('ta')).toEqual({ site: TAMIL_SITE });
    expect(await source.pack('ta')).toEqual({ site: TAMIL_SITE });
    const packReads = () =>
      fetchImpl.mock.calls.filter(([url]) => url.endsWith('/v1/i18n/ta/web')).length;
    expect(packReads()).toBe(1);
    // Once it is as old as core-api's Cache-Control says, a page still gets the held pack at once,
    // and the newer one is read in the background.
    now = 301_000;
    fetchImpl.mockImplementation(() => pending());
    expect(await source.pack('ta')).toEqual({ site: TAMIL_SITE });
    await vi.waitFor(() => expect(packReads()).toBe(2));
    const newer = { site: { ...TAMIL_SITE, navServices: 'பணிகள்' } };
    answer(json({ messages: newer }));
    await vi.waitFor(async () => expect(await source.pack('ta')).toEqual(newer));
  });
});
