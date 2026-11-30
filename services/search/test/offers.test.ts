// Search by offer (storefront-gaps.md G1, G2, §3; R2-04): only offered products are listed, hits
// carry price, stock and dispatch days, the price, stock and dispatch filters and the sorts, the
// price bands and the in-stock count under the multi-select rule, and invalid values ignored and
// named (S4).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SearchResult } from '../src/query';
import { fakeCatalogue, offerChanged, startSearch, type TestSearch } from './harness';

let s: TestSearch;
const ids: Record<string, string> = {};

beforeAll(async () => {
  const catalogue = fakeCatalogue();
  const boards = catalogue.category({ slug: 'boards', name: 'Boards' });
  const add = (
    key: string,
    offer: Parameters<typeof catalogue.offer>[1],
    title = `${key} plywood board`,
  ) => {
    const product = catalogue.product({ title, categoryId: boards.id });
    catalogue.offer(product.id, offer);
    ids[key] = product.id;
  };
  // Published in this order, so newest first is the reverse.
  add('alpha', { pricePaise: '30000', inStock: true, dispatchDays: 1 });
  add('bravo', { pricePaise: '150000', inStock: false, dispatchDays: 3 });
  add('charlie', { pricePaise: '800000', inStock: true, dispatchDays: 7 });
  add('delta', { pricePaise: '6000000', inStock: true, dispatchDays: 10 });
  // Offered without a price: listed, but last in a price sort and in no price band.
  add('echo', { pricePaise: null, inStock: true, dispatchDays: 2 });
  // The same price as alpha, published later: first of the two in a price sort (ties newest).
  add('golf', { pricePaise: '30000', inStock: true, dispatchDays: 5 });
  // Nobody offers it (G2).
  add('foxtrot', { offered: false, pricePaise: null, inStock: false, dispatchDays: null });
  s = await startSearch({ catalogue });
  await s.indexAll();
});
afterAll(async () => {
  await s?.close();
});

const search = async (query: Record<string, string | string[]>): Promise<SearchResult> => {
  const res = await s.client().GET('/v1/search/products', { params: { query: query as never } });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data as unknown as SearchResult;
};
const found = async (query: Record<string, string | string[]>) =>
  (await search(query)).hits.map((hit) => hit.id);
const names = (list: string[]) => list.map((id) => Object.keys(ids).find((k) => ids[k] === id));

describe('offered products only (G2)', () => {
  it('lists a product only while someone offers it, and carries the winner’s facts (G1)', async () => {
    const all = await search({ category: 'boards' });
    expect(all.total).toBe(6);
    expect(all.hits.map((hit) => hit.id)).not.toContain(ids['foxtrot']);
    expect(await found({ q: 'foxtrot' })).toEqual([]);
    expect(all.hits.find((hit) => hit.id === ids['bravo'])).toMatchObject({
      price: '150000',
      inStock: false,
      dispatchDays: 3,
    });
    expect(all.hits.find((hit) => hit.id === ids['echo'])).toMatchObject({
      price: null,
      inStock: true,
      dispatchDays: 2,
    });

    // Put on sale, then withdrawn: it follows its offer events.
    s.catalogue.offer(ids['foxtrot']!, {
      offered: true,
      pricePaise: '99900',
      inStock: true,
      dispatchDays: 2,
    });
    expect(await s.search.indexer.handle(offerChanged(ids['foxtrot']!))).toBe('indexed');
    await s.refresh();
    expect(await found({ q: 'foxtrot' })).toEqual([ids['foxtrot']]);
    s.catalogue.offer(ids['foxtrot']!, {
      offered: false,
      pricePaise: null,
      inStock: false,
      dispatchDays: null,
    });
    await s.search.indexer.handle(offerChanged(ids['foxtrot']!));
    await s.refresh();
    expect(await found({ q: 'foxtrot' })).toEqual([]);
  });
});

describe('filters', () => {
  it('filters by price in paise, from minPrice (inclusive) to maxPrice (exclusive)', async () => {
    expect(names(await found({ minPrice: '150000' }))).toEqual(['delta', 'charlie', 'bravo']);
    expect(names(await found({ maxPrice: '150000' }))).toEqual(['golf', 'alpha']);
    expect(names(await found({ maxPrice: '150001' }))).toEqual(['golf', 'bravo', 'alpha']);
    expect(names(await found({ minPrice: '30000', maxPrice: '800000' })).sort()).toEqual(
      ['alpha', 'bravo', 'golf'].sort(),
    );
    // A range that holds nothing is an answer, not an error.
    expect(await found({ minPrice: '900000', maxPrice: '100' })).toEqual([]);
  });

  it('filters to products in stock, and to dispatch within 1, 3 or 7 days', async () => {
    expect(names(await found({ inStock: 'true' }))).toEqual([
      'golf',
      'echo',
      'delta',
      'charlie',
      'alpha',
    ]);
    // `false` is the same as leaving it out.
    expect(await found({ inStock: 'false' })).toHaveLength(6);
    expect(names(await found({ dispatchWithin: '1' }))).toEqual(['alpha']);
    expect(names(await found({ dispatchWithin: '3' }))).toEqual(['echo', 'bravo', 'alpha']);
    expect(names(await found({ dispatchWithin: '7' }))).toEqual([
      'golf',
      'echo',
      'charlie',
      'bravo',
      'alpha',
    ]);
    // Filters narrow each other, with words too.
    expect(
      names(await found({ q: 'plywood', inStock: 'true', dispatchWithin: '3', maxPrice: '50000' })),
    ).toEqual(['alpha']);
  });
});

describe('sorts', () => {
  it('sorts by price either way, products without a price last, ties newest first', async () => {
    expect(names(await found({ sort: 'price_asc' }))).toEqual([
      'golf',
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'echo',
    ]);
    expect(names(await found({ sort: 'price_desc' }))).toEqual([
      'delta',
      'charlie',
      'bravo',
      'golf',
      'alpha',
      'echo',
    ]);
  });

  it('sorts by dispatch days, and newest first by default without words', async () => {
    expect(names(await found({ sort: 'dispatch' }))).toEqual([
      'alpha',
      'echo',
      'bravo',
      'golf',
      'charlie',
      'delta',
    ]);
    const newest = ['golf', 'echo', 'delta', 'charlie', 'bravo', 'alpha'];
    expect(names(await found({}))).toEqual(newest);
    expect(names(await found({ sort: 'newest' }))).toEqual(newest);
    // Relevance without words has nothing to rank: newest first, and it is not "ignored".
    const relevance = await search({ sort: 'relevance' });
    expect(names(relevance.hits.map((hit) => hit.id))).toEqual(newest);
    expect(relevance.ignored).toEqual([]);
  });

  it('ranks by relevance by default with words, and by the asked sort when given', async () => {
    // "charlie" matches one title exactly and others' words fuzzily at best.
    expect((await found({ q: 'charlie plywood' }))[0]).toBe(ids['charlie']);
    expect(names(await found({ q: 'plywood board', sort: 'price_asc' }))).toEqual([
      'golf',
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'echo',
    ]);
    expect(names(await found({ q: 'plywood board', sort: 'newest' })).at(0)).toBe('golf');
  });
});

describe('price bands and the in-stock count', () => {
  it('counts each fixed band and the products in stock', async () => {
    const res = await search({});
    expect(res.price).toEqual([
      { from: 0, to: 50_000, count: 2 },
      { from: 50_000, to: 200_000, count: 1 },
      { from: 200_000, to: 1_000_000, count: 1 },
      { from: 1_000_000, to: 5_000_000, count: 0 },
      { from: 5_000_000, to: null, count: 1 },
    ]);
    expect(res.inStock).toBe(5);
  });

  it('counts the bands without the price filter and stock without the stock filter', async () => {
    // A band's ends sent as the range select exactly what it counted.
    const band = await search({ minPrice: '50000', maxPrice: '200000' });
    expect(names(band.hits.map((hit) => hit.id))).toEqual(['bravo']);
    // The price filter does not narrow the bands, so the visitor can pick another.
    expect(band.price.map((b) => b.count)).toEqual([2, 1, 1, 0, 1]);
    // It narrows the stock count: bravo is out of stock.
    expect(band.inStock).toBe(0);

    const stocked = await search({ inStock: 'true' });
    expect(stocked.total).toBe(5);
    expect(stocked.inStock).toBe(5);
    // The stock filter narrows the bands: bravo's band empties.
    expect(stocked.price.map((b) => b.count)).toEqual([2, 0, 1, 0, 1]);

    const top = await search({ minPrice: '5000000' });
    expect(names(top.hits.map((hit) => hit.id))).toEqual(['delta']);
    expect(top.price.at(-1)?.count).toBe(1);
  });
});

describe('invalid values (S4)', () => {
  it('ignores invalid offer filters and sorts and names them', async () => {
    const res = await search({
      minPrice: 'abc',
      maxPrice: '-5',
      inStock: 'yes',
      dispatchWithin: '5',
      sort: 'cheapest',
    });
    expect(res.ignored.sort()).toEqual(
      ['dispatchWithin=5', 'inStock=yes', 'maxPrice=-5', 'minPrice=abc', 'sort=cheapest'].sort(),
    );
    expect(names(res.hits.map((hit) => hit.id))).toEqual([
      'golf',
      'echo',
      'delta',
      'charlie',
      'bravo',
      'alpha',
    ]);
    expect(res.price.map((b) => b.count)).toEqual([2, 1, 1, 0, 1]);
    // A repeated parameter: the first value applies, the rest are named.
    const repeated = await search({
      minPrice: ['150000', '1'],
      sort: ['price_asc', 'price_desc'],
      inStock: ['true', 'false'],
      dispatchWithin: ['7', '1'],
    });
    expect(repeated.ignored).toEqual([
      'minPrice=1',
      'inStock=false',
      'dispatchWithin=1',
      'sort=price_desc',
    ]);
    expect(names(repeated.hits.map((hit) => hit.id))).toEqual(['charlie']);
    expect(names((await search({ maxPrice: ['abc', '50000'] })).hits.map((h) => h.id))).toEqual(
      names(await found({})),
    );
    // Too many digits for paise, and a decimal, are not paise either.
    const odd = await search({ minPrice: '1'.repeat(16), maxPrice: '100.5' });
    expect(odd.ignored).toEqual([`minPrice=${'1'.repeat(16)}`, 'maxPrice=100.5']);
    expect(odd.total).toBe(6);
  });
});
