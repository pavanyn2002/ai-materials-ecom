// The query API against OpenSearch (docs/design/search.md §4, §8): synonyms, typos, facets and
// their counts, the category's facets only and visitor-typed syntax as plain words (S4), a SKU
// typed exactly first, brands, paging, and 503 before the index exists.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { facet, fakeCatalogue, startSearch, type TestSearch } from './harness';

let s: TestSearch;
const ids: Record<string, string> = {};

const THICKNESS = facet('thickness', 'number', { unit: 'mm' });
const GRADE = facet('grade', 'enum', { options: ['mr', 'bwr', 'bwp', 'marine'] });
const WATERPROOF = facet('water_resistant', 'boolean');
const FINISH = facet('finish', 'enum', { options: ['matt', 'glossy', 'suede'] });

beforeAll(async () => {
  const catalogue = fakeCatalogue();
  const boards = catalogue.category({ slug: 'boards', name: 'Boards', facets: [WATERPROOF] });
  const plywood = catalogue.category({
    slug: 'plywood-boards',
    name: 'Plywood',
    parentId: boards.id,
    facets: [THICKNESS, GRADE],
  });
  const laminates = catalogue.category({
    slug: 'laminates',
    name: 'Laminates & veneers',
    facets: [FINISH, THICKNESS],
  });
  const add = (key: string, input: Parameters<typeof catalogue.product>[0]) => {
    ids[key] = catalogue.product(input).id;
  };
  add('century', {
    title: 'Century BWP plywood',
    brand: 'Century',
    categoryId: plywood.id,
    description: 'Boiling water proof plywood for kitchens.',
    facets: { thickness: [12, 18], grade: ['bwp'], water_resistant: [true] },
    skus: ['CEN-BWP-12', 'CEN-BWP-18'],
  });
  add('greenply', {
    title: 'Greenply MR plywood',
    brand: 'Greenply',
    categoryId: plywood.id,
    facets: { thickness: [18], grade: ['mr'], water_resistant: [false] },
    skus: ['GRN-MR-18'],
  });
  add('marine', {
    title: 'Waterproof marine plywood',
    brand: 'Century',
    categoryId: plywood.id,
    facets: { thickness: [6], grade: ['marine'], water_resistant: [true] },
    skus: ['CEN-MAR-06'],
  });
  add('laminate', {
    title: 'Greenlam suede laminate sheet',
    brand: 'Greenlam',
    categoryId: laminates.id,
    facets: { finish: ['suede'], thickness: [1] },
    skus: ['GLM-SUEDE-1'],
  });
  add('veneer', {
    title: 'Oak veneer',
    brand: 'Greenlam',
    categoryId: laminates.id,
    // A product whose words mention plywood only in passing, and another's SKU in its title.
    description: 'Natural oak veneer to press on plywood. Matches CEN BWP 18 boards.',
    facets: { finish: ['matt'], thickness: [0.5] },
    skus: ['GLM-OAK-05'],
  });
  s = await startSearch({ catalogue });
  await s.indexAll();
});
afterAll(async () => {
  await s?.close();
});

const search = async (query: Record<string, string | string[] | number>) => {
  const res = await s.client().GET('/v1/search/products', {
    params: { query: query as never },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
};
const found = async (query: Record<string, string | string[] | number>) =>
  (await search(query)).hits.map((hit) => hit.id);

describe('words', () => {
  it('finds plywood for "ply" and laminates for "lam" (synonyms, §2)', async () => {
    expect(await found({ q: 'ply' })).toEqual(
      expect.arrayContaining([ids['century'], ids['greenply'], ids['marine']]),
    );
    expect(await found({ q: 'ply' })).not.toContain(ids['laminate']);
    expect(await found({ q: 'lam' })).toContain(ids['laminate']);
    // `wp => waterproof`: the marine board's title says waterproof.
    expect(await found({ q: 'wp plywood' })).toEqual([ids['marine']]);
  });

  it('tolerates typos ("plywod"), but not in words of three letters or fewer', async () => {
    expect(await found({ q: 'plywod' })).toEqual(
      expect.arrayContaining([ids['century'], ids['greenply'], ids['marine']]),
    );
    // Two edits reach "laminates" and "veneers" in the other's category name; the title wins.
    expect((await found({ q: 'lamnate' }))[0]).toBe(ids['laminate']);
    expect((await found({ q: 'venner' }))[0]).toBe(ids['veneer']);
    expect(await found({ q: 'oaj' })).toEqual([]);
    expect(await found({ q: 'oak' })).toEqual([ids['veneer']]);
  });

  it('matches words across title, brand and category, ranking the title first', async () => {
    expect(await found({ q: 'century plywood' })).toEqual(
      expect.arrayContaining([ids['century'], ids['marine']]),
    );
    expect((await found({ q: 'veneers greenlam' })).sort()).toEqual(
      [ids['laminate'], ids['veneer']].sort(),
    );
    // Description words count, below titles: the veneer mentions plywood only in its text.
    const plywood = await found({ q: 'plywood' });
    expect(plywood.slice(0, 3).sort()).toEqual(
      [ids['century'], ids['greenply'], ids['marine']].sort(),
    );
    expect(plywood.at(-1)).toBe(ids['veneer']);
  });

  it('puts a SKU typed exactly first', async () => {
    const hits = await found({ q: 'cen-bwp-18' });
    expect(hits[0]).toBe(ids['century']);
    expect(await found({ q: 'GLM-OAK-05' })).toEqual([ids['veneer']]);
  });

  it('treats query syntax typed by a visitor as words (S4)', async () => {
    for (const q of [
      'title:*',
      '*:*',
      '"plywood',
      'plywood]',
      '[ply)',
      'ply AND (',
      '{"match_all":{}}',
      'brand:Century^10',
      '\\',
      '/ply.*/',
      'ply~5',
      '   ',
      'ply\u0000wood',
    ]) {
      const res = await s.client().GET('/v1/search/products', { params: { query: { q } } });
      expect(res.response.status, q).toBe(200);
    }
    expect(await found({ q: '"plywood"' })).toContain(ids['century']);
    expect(await found({ q: '(marine)' })).toEqual([ids['marine']]);
    expect(await found({ q: 'title:*' })).toEqual([]);
    expect(await found({ q: '*:*' })).toEqual([]);
  });

  it('refuses a query longer than 100 characters, and pages of more than 48', async () => {
    const long = await s.client().GET('/v1/search/products', {
      params: { query: { q: 'p'.repeat(101) } },
    });
    expect(long.response.status).toBe(400);
    const big = await s.client().GET('/v1/search/products', { params: { query: { size: 49 } } });
    expect(big.response.status).toBe(400);
  });
});

describe('facets', () => {
  it('counts each value of the category’s facets, its own and inherited (§4)', async () => {
    const res = await search({ category: 'plywood-boards' });
    expect(res.total).toBe(3);
    expect(res.facets).toEqual([
      {
        key: 'water_resistant',
        label: 'water resistant',
        type: 'boolean',
        values: [
          { value: 'true', count: 2, selected: false },
          { value: 'false', count: 1, selected: false },
        ],
      },
      {
        key: 'thickness',
        label: 'thickness',
        type: 'number',
        unit: 'mm',
        values: [
          { value: '6', count: 1, selected: false },
          { value: '12', count: 1, selected: false },
          { value: '18', count: 2, selected: false },
        ],
      },
      {
        key: 'grade',
        label: 'grade',
        type: 'enum',
        values: [
          { value: 'mr', count: 1, selected: false },
          { value: 'bwp', count: 1, selected: false },
          { value: 'marine', count: 1, selected: false },
        ],
      },
    ]);
    expect(res.brands).toEqual([
      { value: 'Century', count: 2, selected: false },
      { value: 'Greenply', count: 1, selected: false },
    ]);
  });

  it('filters by facet values; each facet counts with the other filters only', async () => {
    const res = await search({ category: 'plywood-boards', 'f.thickness': '18' });
    expect(res.hits.map((h) => h.id).sort()).toEqual([ids['century'], ids['greenply']].sort());
    expect(res.total).toBe(2);
    const thickness = res.facets.find((f) => f.key === 'thickness')!;
    // Its own filter does not narrow its counts, so the visitor can pick another thickness.
    expect(thickness.values).toEqual([
      { value: '6', count: 1, selected: false },
      { value: '12', count: 1, selected: false },
      { value: '18', count: 2, selected: true },
    ]);
    const grade = res.facets.find((f) => f.key === 'grade')!;
    expect(grade.values.map((v) => [v.value, v.count])).toEqual([
      ['mr', 1],
      ['bwp', 1],
    ]);

    // Values of one facet widen (or); facets narrow each other (and). "18.0" is 18.
    const either = await search({
      category: 'plywood-boards',
      'f.thickness': ['6', '18.0'],
      'f.grade': 'bwp',
    });
    expect(either.hits.map((h) => h.id)).toEqual([ids['century']]);
    const inherited = await search({ category: 'boards', 'f.water_resistant': 'true' });
    expect(inherited.hits.map((h) => h.id).sort()).toEqual([ids['century'], ids['marine']].sort());
  });

  it('applies only the category’s own facet keys and values, and says what it left out (S4)', async () => {
    const res = await search({
      category: 'plywood-boards',
      'f.finish': 'suede',
      'f.grade': 'platinum',
      'f.thickness': 'thick',
      'f.no_such': 'x',
    });
    expect(res.total).toBe(3);
    expect(res.facets.map((f) => f.key)).toEqual(['water_resistant', 'thickness', 'grade']);
    expect(res.ignored.sort()).toEqual(
      ['finish=suede', 'grade=platinum', 'no_such=x', 'thickness=thick'].sort(),
    );
    // Without a category there are no facets to filter on.
    const bare = await search({ q: 'plywood', 'f.thickness': '18' });
    expect(bare.facets).toEqual([]);
    expect(bare.ignored).toEqual(['thickness=18']);
    expect(bare.total).toBe(4);
    // A laminate's facets are its own category's, not plywood's.
    const laminates = await search({ category: 'laminates' });
    expect(laminates.facets.map((f) => f.key)).toEqual(['finish', 'thickness']);
  });

  it('filters by brand with or without a category, and answers 404 for an unknown category', async () => {
    const res = await search({ q: 'plywood', brand: 'Century' });
    expect(res.hits.map((h) => h.id).sort()).toEqual([ids['century'], ids['marine']].sort());
    expect(res.brands.find((b) => b.value === 'Century')).toEqual({
      value: 'Century',
      count: 2,
      selected: true,
    });
    const missing = await s.client().GET('/v1/search/products', {
      params: { query: { category: 'no-such-category' } },
    });
    expect(missing.response.status).toBe(404);
  });
});

describe('results', () => {
  it('answers hits with slug, brand, image and category, newest first without words, in pages', async () => {
    const all = await search({ size: 2 });
    expect(all.total).toBe(5);
    expect(all.hits).toHaveLength(2);
    expect(all.hits[0]).toEqual({
      id: ids['veneer'],
      slug: 'oak-veneer',
      title: 'Oak veneer',
      brand: 'Greenlam',
      image: null,
      category: { id: expect.any(String), slug: 'laminates', name: 'Laminates & veneers' },
      price: '100000',
      inStock: true,
      dispatchDays: 2,
    });
    const third = await search({ size: 2, page: 3 });
    expect(third.hits.map((h) => h.id)).toEqual([ids['century']]);
  });

  it('answers 503 SEARCH_UNAVAILABLE while the index does not exist yet', async () => {
    const empty = await startSearch({ ensure: false });
    const res = await empty
      .client()
      .GET('/v1/search/products', { params: { query: { q: 'ply' } } });
    expect(res.response.status).toBe(503);
    expect(res.error?.error.code).toBe('SEARCH_UNAVAILABLE');
    await empty.close();
  });
});
