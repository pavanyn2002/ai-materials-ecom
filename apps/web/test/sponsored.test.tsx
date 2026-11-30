// Sponsored results on the storefront (docs/design/sponsored-placement.md A1, §4, §5): at most
// two, each labelled "Sponsored" and linked through the click route with rel="sponsored"; read
// fresh for every view and never failing a page; a click goes only to a product's page; and the
// ranking page explains them.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SponsoredResults } from '../src/components/storefront/sponsored';
import { policyOf } from '../src/lib/policies';
import { searchRequest } from '../src/lib/storefront/search';
import {
  clickTarget,
  isShopperNavigation,
  parseSponsored,
  sendAdClick,
  sponsoredCard,
  sponsoredProducts,
  type SponsoredHit,
} from '../src/lib/storefront/sponsored';

const token = (payload: object) =>
  `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'m'.repeat(43)}`;

const hit = (n: number): SponsoredHit => ({
  id: `prd_${n}`,
  slug: `marine-plywood-${n}`,
  title: `Marine plywood ${n}`,
  brand: 'Century',
  image: null,
  category: { id: 'cat_1', slug: 'plywood', name: 'Plywood' },
  price: '250000',
  inStock: true,
  dispatchDays: 2,
  adToken: token({ v: 1, u: `marine-plywood-${n}` }),
});

describe('sponsored results (A1)', () => {
  it('are at most two, each labelled and linked through the click route', () => {
    const html = renderToStaticMarkup(<SponsoredResults hits={[hit(1), hit(2), hit(3)]} />);
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html.match(/data-slot="sponsored-label"[^>]*>Sponsored</g)).toHaveLength(2);
    expect(html.match(/rel="sponsored nofollow"/g)).toHaveLength(2);
    expect(html).toContain(`href="/api/ads/click?t=${encodeURIComponent(hit(1).adToken)}"`);
    expect(html).not.toContain('href="/products/');
    expect(html).toContain('href="/policies/ranking#sponsored"');
    expect(html).not.toContain('Marine plywood 3');
    expect(renderToStaticMarkup(<SponsoredResults hits={[]} />)).toBe('');
  });

  it('take only well-formed answers, two at most', () => {
    const body = { sponsored: [hit(1), { id: 'broken' }, hit(2), hit(3)] };
    expect(parseSponsored(body).map((h) => h.id)).toEqual(['prd_1', 'prd_2']);
    expect(parseSponsored({ nope: true })).toEqual([]);
    expect(sponsoredCard(hit(1), 'en')).toMatchObject({
      title: 'Marine plywood 1',
      price: '₹2,500',
    });
  });
});

describe('reading them (§4)', () => {
  it('asks Search fresh for each view, for the first page only, and never fails', async () => {
    const asked: { url: string; init: RequestInit | undefined }[] = [];
    const answer =
      (body: unknown, status = 200) =>
      async (url: string, init?: RequestInit) => {
        asked.push({ url, init });
        return new Response(JSON.stringify(body), { status });
      };
    const request = searchRequest({ q: 'marine plywood', 'f.thickness': '18' }, 'plywood');
    const found = await sponsoredProducts('http://search.test', request, 'category', {
      exclude: ['prd_9'],
      fetchImpl: answer({ sponsored: [hit(1)] }),
    });
    expect(found.map((h) => h.id)).toEqual(['prd_1']);
    const url = new URL(asked[0]!.url);
    expect(url.pathname).toBe('/v1/search/sponsored');
    expect(url.searchParams.get('q')).toBe('marine plywood');
    expect(url.searchParams.get('category')).toBe('plywood');
    expect(url.searchParams.get('f.thickness')).toBe('18');
    expect(url.searchParams.get('placement')).toBe('category');
    expect(url.searchParams.get('exclude')).toBe('prd_9');
    expect(asked[0]!.init?.cache).toBe('no-store');

    const read = (r: typeof request, options: Parameters<typeof sponsoredProducts>[3]) =>
      sponsoredProducts('http://search.test', r, 'search', options);
    const fresh = answer({ sponsored: [hit(1)] });
    const later = await read({ ...request, page: 2 }, { fetchImpl: fresh });
    expect(later).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(await read(request, { fetchImpl: answer({ error: 'down' }, 503) })).toEqual([]);
    const throwing = async () => Promise.reject(new Error('unreachable'));
    expect(await read(request, { fetchImpl: throwing })).toEqual([]);
  });
});

describe('a click (§5)', () => {
  it('goes only to the product’s page the token names', () => {
    expect(clickTarget(hit(1).adToken)).toBe('/products/marine-plywood-1');
    expect(clickTarget(token({ u: '//evil.example' }))).toBe('/search');
    expect(clickTarget(token({ u: 'https://evil.example' }))).toBe('/search');
    expect(clickTarget(token({}))).toBe('/search');
    expect(clickTarget('not json.at all')).toBe('/search');
    expect(clickTarget(null)).toBe('/search');
  });

  it('is sent to core-api with the storefront’s token and the shopper’s forwarding, and never throws', async () => {
    const sent: { url: string; init: RequestInit | undefined }[] = [];
    const click = { token: hit(1).adToken, userAgent: 'Mozilla/5.0 (X11)', navigated: true };
    const ok = await sendAdClick('http://core.test', 'svc-token', click, {
      forwardedFor: '192.0.2.1, 203.0.113.9',
      fetchImpl: async (url, init) => {
        sent.push({ url, init });
        return new Response(JSON.stringify({ outcome: 'counted', chargedPaise: '300' }));
      },
    });
    expect(ok).toBe(true);
    expect(sent[0]!.url).toBe('http://core.test/internal/ads/clicks');
    // No address in the body: core-api reads it from the forwarding by its own rule (R1-52).
    expect(JSON.parse(String(sent[0]!.init?.body))).toEqual(click);
    const sentHeaders = new Headers(sent[0]!.init?.headers);
    expect(sentHeaders.get('authorization')).toBe('Bearer svc-token');
    expect(sentHeaders.get('x-forwarded-for')).toBe('192.0.2.1, 203.0.113.9');
    const down = await sendAdClick('http://core.test', 'svc-token', click, {
      fetchImpl: async () => {
        throw new Error('down');
      },
    });
    expect(down).toBe(false);
  });

  it('counts only the shopper’s own navigation from our pages, never a page elsewhere loading it', () => {
    const of = (headers: Record<string, string>) => (name: string) => headers[name] ?? null;
    const clicked = {
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      'sec-fetch-site': 'same-origin',
      'sec-fetch-user': '?1',
    };
    expect(isShopperNavigation(of(clicked))).toBe(true);
    // A link opened from a bookmark, the address bar or another app (a page elsewhere can send
    // one with `window.open`, or a pasted link): no shopper clicked our result.
    expect(isShopperNavigation(of({ ...clicked, 'sec-fetch-site': 'none' }))).toBe(false);
    // An <img> on another site, a link there, a frame, a script's fetch, an old browser.
    const image = {
      'sec-fetch-mode': 'no-cors',
      'sec-fetch-dest': 'image',
      'sec-fetch-site': 'cross-site',
    };
    expect(isShopperNavigation(of(image))).toBe(false);
    expect(isShopperNavigation(of({ ...clicked, 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isShopperNavigation(of({ ...clicked, 'sec-fetch-site': 'same-site' }))).toBe(false);
    expect(isShopperNavigation(of({ ...clicked, 'sec-fetch-dest': 'iframe' }))).toBe(false);
    expect(isShopperNavigation(of({ ...clicked, 'sec-fetch-mode': 'cors' }))).toBe(false);
    expect(isShopperNavigation(of({ ...clicked, 'sec-fetch-user': '' }))).toBe(false);
    expect(isShopperNavigation(of({}))).toBe(false);
  });
});

describe('how we rank', () => {
  it('explains sponsored results: labelled, at most two, relevant, second price', () => {
    const text = renderToStaticMarkup(<>{policyOf('ranking')!.sections.map((s) => s.body)}</>);
    expect(text).toContain('No one pays to be placed above a better match');
    expect(text).toContain('never more than two on a page');
    expect(text).toContain('at least half as good a match as the best result');
    expect(text).toContain('each pays the next bid below it, at least ₹2');
    expect(policyOf('ranking')!.sections.map((s) => s.id)).toContain('sponsored');
  });
});
