// Recommendations and smart collections (docs/design/recommendations.md §1, §4, §7, RC1, RC5, RC6):
// the rails' read and how it fails quietly, a smart collection's rule as Search's request and its
// resolution, and the rails as they render.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Collection as CollectionSchema,
  MAX_PLACED,
  placedCollections,
  resolveRule,
  ruleRequest,
  type Collection,
  type CollectionRule,
  type RuleSearch,
} from '../src/lib/storefront/collections';
import {
  MAX_ASKED,
  RAIL_CARDS,
  recommendationsFor,
  type Recommendations,
} from '../src/lib/storefront/recommendations';
import {
  queryParams,
  searchProducts,
  type Hit,
  type SearchResult,
} from '../src/lib/storefront/search';

const recommendations = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/storefront/data', () => ({ recommendations }));
const { RecommendationRails } = await import('../src/components/storefront/recommendations');

const answer = (status: number, body: unknown) =>
  vi.fn(
    async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }),
  );

const card = (n: number) => ({
  id: `prd_${n}`,
  slug: `tile-${n}`,
  title: `Tile ${n}`,
  brand: 'Kajaria',
  image: null,
  variantCount: 1,
});

describe('the rails’ read (§4, §7)', () => {
  it('asks once for the products and kinds, briefly cached and with a timeout', async () => {
    const fetchImpl = answer(200, { together: [card(2)], look: [card(3)] });
    const found = await recommendationsFor(
      'http://core.test',
      ['prd_1', 'prd_1', ''],
      ['together', 'look'],
      fetchImpl,
      '203.0.113.9',
    );
    expect(found).toEqual({ together: [card(2)], look: [card(3)] });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://core.test/v1/recommendations?productIds=prd_1&kinds=together%2Clook');
    expect(init).toMatchObject({
      next: { revalidate: 60 },
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('asks for the same products in one order, so pages share the cached answer', async () => {
    const fetchImpl = answer(200, { together: [], look: [] });
    await recommendationsFor('http://core.test', ['prd_9', 'prd_1', 'prd_5'], ['look'], fetchImpl);
    const url = new URL(fetchImpl.mock.calls[0]![0]);
    expect(url.searchParams.get('productIds')).toBe('prd_1,prd_5,prd_9');
  });

  it('asks about at most 20 products', async () => {
    const fetchImpl = answer(200, { together: [], look: [] });
    const ids = Array.from({ length: 30 }, (_, i) => `prd_${i}`);
    await recommendationsFor('http://core.test', ids, ['together'], fetchImpl);
    const url = new URL(fetchImpl.mock.calls[0]![0]);
    expect(url.searchParams.get('productIds')!.split(',')).toHaveLength(MAX_ASKED);
  });

  it('never shows an asked product, a repeat, a kind not asked for, or more than eight', async () => {
    const many = Array.from({ length: 12 }, (_, i) => card(i + 10));
    const fetchImpl = answer(200, {
      together: [card(1), card(2), card(2), ...many],
      look: [card(5)],
    });
    const found = await recommendationsFor('http://core.test', ['prd_1'], ['together'], fetchImpl);
    expect(found.look).toEqual([]);
    expect(found.together).toHaveLength(RAIL_CARDS);
    expect(found.together.map((c) => c.id).slice(0, 2)).toEqual(['prd_2', 'prd_10']);
  });

  it('answers no rails without asking when there is nothing to ask about', async () => {
    const fetchImpl = answer(200, {});
    const none = { together: [], look: [] };
    expect(await recommendationsFor('http://core.test', [], ['look'], fetchImpl)).toEqual(none);
    expect(await recommendationsFor('http://core.test', ['prd_1'], [], fetchImpl)).toEqual(none);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails quietly to no rails: unavailable, refused, malformed, unreachable or too slow', async () => {
    const none = { together: [], look: [] };
    const ask = (fetchImpl: Parameters<typeof recommendationsFor>[3]) =>
      recommendationsFor('http://core.test', ['prd_1'], ['together', 'look'], fetchImpl);
    const unavailable = { error: { code: 'RECOMMENDATIONS_UNAVAILABLE' } };
    expect(await ask(answer(503, unavailable))).toEqual(none);
    expect(await ask(answer(400, {}))).toEqual(none);
    expect(await ask(answer(200, { together: 'x' }))).toEqual(none);
    expect(await ask(vi.fn(async () => Promise.reject(new Error('down'))))).toEqual(none);
    const timedOut = vi.fn(async () =>
      Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
    );
    expect(await ask(timedOut)).toEqual(none);
  });
});

const rule = (over: Partial<CollectionRule> = {}): CollectionRule => ({
  category: 'floor-tiles',
  brands: ['Kajaria'],
  filters: { finish: ['matt'], size: ['600x600', '800x800'] },
  minPrice: null,
  maxPrice: '8000',
  sort: 'price_asc',
  limit: 8,
  ...over,
});

const smart = (r: CollectionRule | null, products = 0): Collection => ({
  slug: 'matt-under-80',
  title: 'Matt floor tiles under ₹80',
  description: '',
  styles: [],
  rooms: [],
  rule: r,
  products: Array.from({ length: products }, (_, i) => card(i + 1)),
});

const hit = (n: number, inStock?: boolean): Hit => ({
  id: `prd_${n}`,
  slug: `tile-${n}`,
  title: `Tile ${n}`,
  brand: 'Kajaria',
  image: null,
  category: { id: 'cat_1', slug: 'floor-tiles', name: 'Floor tiles' },
  ...(inStock === undefined ? {} : { inStock }),
});

const result = (hits: Hit[]): SearchResult => ({
  total: hits.length,
  page: 1,
  size: hits.length,
  hits,
  facets: [],
  brands: [],
  price: [],
  inStock: hits.length,
  ignored: [],
});

describe('a smart collection’s rule as Search’s request (RC5)', () => {
  it('is Search’s own query, in stock only, on its first page', () => {
    const request = ruleRequest(rule());
    expect(request).toEqual({
      q: '',
      category: 'floor-tiles',
      facets: [
        ['finish', 'matt'],
        ['size', '600x600'],
        ['size', '800x800'],
      ],
      brands: ['Kajaria'],
      price: { min: null, max: 8000 },
      inStock: true,
      dispatchWithin: null,
      sort: 'price_asc',
      page: 1,
    });
    expect(queryParams(request, { forService: true, size: 8 }).toString()).toBe(
      'category=floor-tiles&f.finish=matt&f.size=600x600&f.size=800x800&brand=Kajaria' +
        '&maxPrice=8000&inStock=true&sort=price_asc&size=8',
    );
  });

  it('leaves price out when the rule has none', () => {
    expect(ruleRequest(rule({ maxPrice: null, sort: null, brands: [] }))).toMatchObject({
      price: null,
      sort: null,
      brands: [],
    });
    expect(ruleRequest(rule({ minPrice: '5000', maxPrice: null })).price).toEqual({
      min: 5000,
      max: null,
    });
  });
});

describe('resolving a smart collection (RC5, RC6)', () => {
  let search: ReturnType<typeof vi.fn<RuleSearch>>;
  beforeEach(() => {
    search = vi.fn<RuleSearch>(async () => ({
      ok: true,
      result: result([hit(1, true), hit(2, false), hit(3), hit(4, true)]),
    }));
  });

  it('leaves a curated collection as it is, without asking Search', async () => {
    const curated = smart(null, 2);
    expect(await resolveRule(curated, search)).toBe(curated);
    expect(search).not.toHaveBeenCalled();
  });

  it('shows Search’s in-stock answer, up to its limit, asking for that many', async () => {
    const found = await resolveRule(smart(rule({ limit: 2 })), search);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ inStock: true }),
      2,
      expect.any(AbortSignal),
    );
    expect(found.products.map((p) => p.id)).toEqual(['prd_1', 'prd_3']);
  });

  it('has no products when Search cannot answer, so shelves leave it out', async () => {
    const down = vi.fn<RuleSearch>(async () => ({ ok: false, reason: 'unavailable' }));
    expect((await resolveRule(smart(rule()), down)).products).toEqual([]);
    const broken = vi.fn<RuleSearch>(async () => Promise.reject(new Error('down')));
    expect((await resolveRule(smart(rule()), broken)).products).toEqual([]);
  });

  it('shows at most 48, whatever the rule says', async () => {
    const parsed = CollectionSchema.parse(smart(rule({ limit: 500 })));
    expect(parsed.rule?.limit).toBe(48);
    await resolveRule(parsed, search);
    expect(search).toHaveBeenCalledWith(expect.anything(), 48, expect.any(AbortSignal));
  });

  it('gives up on a Search that hangs, so the page goes on without it', async () => {
    // Never answers until its signal gives up, as fetch does (1.5 s; AbortSignal.timeout's timer
    // is Node's own, so fake timers do not reach it).
    const hung = vi.fn<RuleSearch>(
      (_request, _size, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
    );
    expect((await resolveRule(smart(rule()), hung)).products).toEqual([]);
  });

  it('stops Search’s read when its signal gives up, as Search unavailable', async () => {
    const signal = AbortSignal.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      return new Response('{}');
    });
    const request = ruleRequest(rule());
    expect(
      await searchProducts('http://search.test', request, fetchImpl, undefined, 8, signal),
    ).toEqual({ ok: false, reason: 'unavailable' });
    expect(fetchImpl.mock.calls[0]![1]?.signal).toBe(signal);
  });

  it('resolves only as many placed collections as a category page shows', async () => {
    const placed = {
      collections: Array.from({ length: MAX_PLACED + 2 }, (_, i) => ({
        ...smart(rule()),
        slug: `smart-${i}`,
      })),
    };
    await placedCollections('http://core.test', 'floor-tiles', answer(200, placed), search);
    expect(search).toHaveBeenCalledTimes(MAX_PLACED);
  });

  it('places a smart collection on a category page only with what its rule finds', async () => {
    const placed = {
      collections: [smart(rule()), { ...smart(rule({ brands: [] })), slug: 'none-found' }],
    };
    const found = await placedCollections(
      'http://core.test',
      'floor-tiles',
      answer(200, placed),
      async (request) =>
        request.brands.length > 0
          ? { ok: true, result: result([hit(7, true)]) }
          : { ok: true, result: result([]) },
    );
    expect(found.map((c) => [c.slug, c.products.map((p) => p.id)])).toEqual([
      ['matt-under-80', ['prd_7']],
    ]);
    // Without a search, a smart collection has no products and is left out.
    expect(await placedCollections('http://core.test', 'floor-tiles', answer(200, placed))).toEqual(
      [],
    );
  });
});

describe('the rails as they render', () => {
  const rails = (found: Recommendations) => {
    recommendations.mockResolvedValueOnce(found);
    return RecommendationRails({ productIds: ['prd_1'], kinds: ['together', 'look'] });
  };

  it('shows each rail with cards, titled, and asks for the page’s products', async () => {
    const html = renderToStaticMarkup(
      (await rails({ together: [card(2)], look: [card(3), card(4)] }))!,
    );
    expect(recommendations).toHaveBeenLastCalledWith(['prd_1'], ['together', 'look']);
    expect(html).toContain('Frequently bought together');
    expect(html).toContain('Complete the look');
    expect(html).toContain('href="/products/tile-3"');
  });

  it('shows only the rails with something in them, and nothing when none have', async () => {
    const html = renderToStaticMarkup((await rails({ together: [], look: [card(3)] }))!);
    expect(html).not.toContain('Frequently bought together');
    expect(html).toContain('Complete the look');
    expect(await rails({ together: [], look: [] })).toBeNull();
  });
});
