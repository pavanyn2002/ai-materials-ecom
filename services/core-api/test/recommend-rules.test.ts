// Recommendations' pure rules (docs/design/recommendations.md §5, §8): FBT counts over baskets
// (RC3), the merge across asked products, complete the look's order, the run's IST window (RC4)
// and a smart collection's rule against the live category (RC5).
import { fakeClock } from '@platform/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  createRecommendations,
  fbtWindow,
  lookCandidates,
  merge,
  pairCounts,
  ruleCheck,
  type CollectionRule,
  type RecommendPorts,
  type RuleFacet,
} from '../src/modules/growth';
import type { SettingsReader } from '../src/modules/settings';

const basket = (checkoutId: string, ...productIds: string[]) => ({ checkoutId, productIds });

describe('pairCounts (RC3)', () => {
  it('counts each basket once per product: a duplicate line adds nothing, a single product makes no pair', () => {
    const pairs = pairCounts(
      [
        basket('c1', 'a', 'b', 'a'),
        basket('c2', 'a', 'b'),
        basket('c3', 'a', 'b'),
        basket('c4', 'a'),
        basket('c5', 'b'),
      ],
      3,
      10,
    );
    expect(pairs).toEqual([
      { productId: 'a', otherProductId: 'b', together: 3, baskets: 4 },
      { productId: 'b', otherProductId: 'a', together: 3, baskets: 4 },
    ]);
  });

  it('keeps a pair seen in exactly the minimum, drops one seen once fewer', () => {
    const baskets = [
      basket('c1', 'a', 'b', 'c'),
      basket('c2', 'a', 'b', 'c'),
      basket('c3', 'a', 'b'),
    ];
    const kept = pairCounts(baskets, 3, 10).map((p) => `${p.productId}>${p.otherProductId}`);
    expect(kept).toEqual(['a>b', 'b>a']);
    expect(pairCounts(baskets, 2, 10)).toHaveLength(6);
  });

  it('ranks by together, then by id on a tie, and keeps the best per product', () => {
    const baskets = [
      ...['1', '2', '3', '4'].map((n) => basket(`x${n}`, 'a', 'z')),
      ...['1', '2', '3'].map((n) => basket(`y${n}`, 'a', 'c', 'b')),
    ];
    const ofA = pairCounts(baskets, 3, 10).filter((p) => p.productId === 'a');
    expect(ofA.map((p) => [p.otherProductId, p.together])).toEqual([
      ['z', 4],
      ['b', 3],
      ['c', 3],
    ]);
    expect(
      pairCounts(baskets, 3, 2)
        .filter((p) => p.productId === 'a')
        .map((p) => p.otherProductId),
    ).toEqual(['z', 'b']);
  });

  it('ranks a tie on together by the share of the candidate’s own baskets', () => {
    const baskets = [
      ...['1', '2', '3'].map((n) => basket(`y${n}`, 'a', 'b', 'c')),
      basket('z1', 'b'),
    ];
    const ofA = pairCounts(baskets, 3, 10).filter((p) => p.productId === 'a');
    // c: 3 of its 3 baskets; b: 3 of its 4. The stored baskets stay a's own.
    expect(ofA).toEqual([
      { productId: 'a', otherProductId: 'c', together: 3, baskets: 3 },
      { productId: 'a', otherProductId: 'b', together: 3, baskets: 3 },
    ]);
  });

  it('skips a basket of more distinct products than the cap', () => {
    const baskets = [1, 2, 3].map((n) => basket(`c${n}`, 'a', 'b'));
    const bulk = basket('bulk', 'a', 'b', 'c', 'd');
    expect(pairCounts([...baskets, bulk], 3, 10, 3)).toEqual([
      { productId: 'a', otherProductId: 'b', together: 3, baskets: 3 },
      { productId: 'b', otherProductId: 'a', together: 3, baskets: 3 },
    ]);
    expect(pairCounts([...baskets, bulk], 3, 10, 4)[0]).toMatchObject({ together: 4, baskets: 4 });
  });

  it('cuts at the top N of many', () => {
    const others = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, '0')}`);
    const baskets = [1, 2, 3].map((n) => basket(`c${n}`, 'a', ...others));
    const ofA = pairCounts(baskets, 3, 10).filter((p) => p.productId === 'a');
    expect(ofA.map((p) => p.otherProductId)).toEqual(others.slice(0, 10));
  });
});

describe('merge', () => {
  const pair = (productId: string, otherProductId: string, together: number, baskets: number) => ({
    productId,
    otherProductId,
    together,
    baskets,
  });

  it('sums together over the asked products, drops them, then ranks by the candidate’s share and id', () => {
    const ranked = merge(
      [
        pair('a', 'x', 3, 10),
        pair('b', 'x', 3, 10),
        pair('a', 'y', 5, 10),
        pair('a', 'b', 9, 10),
        pair('a', 'w', 3, 4),
        pair('b', 'v', 3, 50),
        pair('a', 'u', 3, 4),
        pair('q', 'z', 99, 100),
      ],
      ['a', 'b'],
      new Map([
        ['x', 20],
        ['y', 9],
        ['w', 6],
        ['v', 4],
        ['u', 4],
      ]),
    );
    // x 6, y 5, then u and v (3 of their own 4) before w (3 of its 6), whatever the asked
    // product's baskets; b is asked, z is not a pair of the asked.
    expect(ranked).toEqual(['x', 'y', 'u', 'v', 'w']);
  });
});

describe('lookCandidates', () => {
  const p = (id: string, categoryId: string) => ({ id, categoryId });
  const at = (day: number) => new Date(Date.UTC(2026, 9, day));

  it('takes other categories from the newest collection first, then room matches when too few', () => {
    const product = p('tile', 'tiles');
    const collections = [
      { publishedAt: at(1), products: [p('grout', 'grout'), p('tile', 'tiles'), p('mat', 'mats')] },
      {
        publishedAt: at(5),
        products: [p('tile2', 'tiles'), p('tap', 'taps'), p('grout', 'grout')],
      },
    ];
    const rooms = [p('mirror', 'mirrors'), p('tile3', 'tiles'), p('tap', 'taps')];
    expect(lookCandidates(product, collections, rooms, 8)).toEqual([
      'tap',
      'grout',
      'mat',
      'mirror',
    ]);
    expect(lookCandidates(product, collections, rooms, 3)).toEqual(['tap', 'grout', 'mat']);
    expect(lookCandidates(product, [], rooms, 8)).toEqual(['mirror', 'tap']);
  });
});

describe('fbtWindow (RC4)', () => {
  it('covers the IST days ending yesterday, by the IST day', () => {
    // 20:00 UTC on 12 Oct is 01:30 IST on 13 Oct.
    expect(fbtWindow(new Date('2026-10-12T20:00:00Z'), 180)).toEqual({
      day: '2026-10-13',
      from: '2026-04-16',
      to: '2026-10-13',
    });
    expect(fbtWindow(new Date('2026-10-12T18:00:00Z'), 7)).toEqual({
      day: '2026-10-12',
      from: '2026-10-05',
      to: '2026-10-12',
    });
  });
});

describe('ruleCheck (RC5)', () => {
  const facets: RuleFacet[] = [
    { key: 'finish', type: 'enum', options: ['matt', 'gloss'] },
    { key: 'room', type: 'multi_enum', options: ['bathroom', 'kitchen'] },
    { key: 'thickness', type: 'number' },
    { key: 'outdoor', type: 'boolean' },
    { key: 'size', type: 'text' },
  ];
  const limits = { min: 4, max: 48 };
  const rule = (extra: Partial<CollectionRule> = {}): CollectionRule => ({
    category: 'tiles',
    brands: [],
    filters: {},
    minPrice: null,
    maxPrice: null,
    sort: null,
    limit: 12,
    ...extra,
  });
  const fields = (r: CollectionRule, category: { facets: RuleFacet[] } | undefined = { facets }) =>
    ruleCheck(r, category, limits).map((p) => `${p.field}:${p.code}`);

  it('accepts search’s own query on the category’s facets and values', () => {
    expect(
      fields(
        rule({
          brands: ['Kajaria'],
          filters: {
            finish: ['matt'],
            room: ['bathroom', 'kitchen'],
            thickness: ['9.5'],
            outdoor: ['true'],
            size: ['600x600'],
          },
          minPrice: '0',
          maxPrice: '8000',
          sort: 'price_asc',
          limit: 48,
        }),
      ),
    ).toEqual([]);
  });

  it('names each bad key, value, sort, price and limit', () => {
    expect(ruleCheck(rule(), undefined, limits).map((p) => `${p.field}:${p.code}`)).toEqual([
      'category:unknown',
    ]);
    expect(fields(rule({ filters: { colour: ['red'] } }))).toEqual(['f.colour:not_a_facet']);
    expect(
      fields(
        rule({
          filters: { finish: ['satin'], thickness: ['thin'], outdoor: ['yes'], room: [] },
        }),
      ),
    ).toEqual([
      'f.finish:invalid_value',
      'f.thickness:invalid_value',
      'f.outdoor:invalid_value',
      'f.room:invalid_count',
    ]);
    expect(fields(rule({ sort: 'popular' as never }))).toEqual(['sort:invalid_value']);
    expect(fields(rule({ minPrice: '8000', maxPrice: '8000' }))).toEqual(['maxPrice:range']);
    expect(fields(rule({ minPrice: '-1' }))).toEqual(['minPrice:invalid_value']);
    expect(fields(rule({ limit: 3 }))).toEqual(['limit:out_of_range']);
    expect(fields(rule({ limit: 49 }))).toEqual(['limit:out_of_range']);
    expect(fields(rule({ brands: [' '] }))).toEqual(['brands:invalid_value']);
  });

  it('caps the values across all facets at search’s limit', () => {
    const numbers = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
    expect(fields(rule({ filters: { size: numbers(25), thickness: numbers(25) } }))).toEqual([]);
    expect(fields(rule({ filters: { size: numbers(25), thickness: numbers(26) } }))).toEqual([
      'filters:too_many',
    ]);
  });

  it('names conflicting limit settings instead of an impossible range', () => {
    const problems = ruleCheck(rule(), { facets }, { min: 20, max: 10 });
    expect(problems.map((p) => `${p.field}:${p.code}`)).toEqual(['limit:limits_conflict']);
    expect(problems[0]!.message).toMatch(/settings/);
  });
});

describe('the rails on read (§4)', () => {
  const look = (id: string, categoryId: string, rooms: string[]) => ({ id, categoryId, rooms });
  function world() {
    const clock = fakeClock(new Date('2026-10-22T06:00:00Z'));
    const settings = { at: (s: { default: unknown }) => s.default } as unknown as SettingsReader;
    const matches = Array.from({ length: 30 }, (_, i) =>
      look(`m${String(i).padStart(2, '0')}`, i % 2 ? 'mirrors' : 'lights', [
        i % 3 ? 'bathroom' : 'kitchen',
      ]),
    );
    const ports = {
      baskets: vi.fn(async () => []),
      products: vi.fn(async (ids: readonly string[]) =>
        [
          look('tap', 'taps', ['bathroom']),
          look('sink', 'taps', ['kitchen']),
          look('tile', 'tiles', []),
        ].filter((p) => ids.includes(p.id)),
      ),
      collectionsHolding: vi.fn(async () => []),
      roomMatches: vi.fn(
        async (rooms: readonly string[], _notCategoryId: string | null, limit: number) =>
          matches.filter((m) => m.rooms.some((r) => rooms.includes(r))).slice(0, limit),
      ),
      cards: vi.fn(async (ids: readonly string[]) =>
        ids.map((id) => ({ id, slug: id, title: id, brand: 'B', image: null, variantCount: 1 })),
      ),
    } satisfies RecommendPorts;
    const service = createRecommendations({ db: {} as never, clock, settings, ports });
    return { clock, ports, service };
  }

  it('reads the room matches once for all asked products and checks the candidates once', async () => {
    const { ports, service } = world();
    const answer = await service.recommend(['tap', 'sink', 'tile'], ['look']);
    expect(ports.roomMatches).toHaveBeenCalledTimes(1);
    expect(ports.roomMatches.mock.calls[0]![0]).toEqual(['bathroom', 'kitchen']);
    // Both products short of candidates are taps, so the read leaves taps out.
    expect(ports.roomMatches.mock.calls[0]![1]).toBe('taps');
    expect(ports.cards).toHaveBeenCalledTimes(1);
    expect(ports.cards.mock.calls[0]![0].length).toBeLessThanOrEqual(48);
    // The tap's bathroom matches first, then the sink's kitchen ones: each only its own room's.
    expect(answer.look.map((c) => c.id)).toEqual([
      'm01',
      'm02',
      'm04',
      'm05',
      'm07',
      'm08',
      'm10',
      'm11',
    ]);
  });

  it('answers the same products and kinds from a short cache, then checks them again', async () => {
    const { clock, ports, service } = world();
    const first = await service.recommend(['tap', 'sink'], ['look']);
    expect(await service.recommend(['sink', 'tap'], ['look'])).toEqual(first);
    expect(ports.cards).toHaveBeenCalledTimes(1);
    await service.recommend(['tap'], ['look']);
    expect(ports.cards).toHaveBeenCalledTimes(2);
    clock.advance(30_000);
    await service.recommend(['tap', 'sink'], ['look']);
    expect(ports.cards).toHaveBeenCalledTimes(3);
  });

  it('reads no rooms and checks nothing when the asked products have no candidates', async () => {
    const { ports, service } = world();
    expect((await service.recommend(['tile'], ['look'])).look).toEqual([]);
    expect(ports.roomMatches).not.toHaveBeenCalled();
    expect(ports.cards).not.toHaveBeenCalled();
  });
});
