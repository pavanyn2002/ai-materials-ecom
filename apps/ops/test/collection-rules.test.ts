// Smart collections and frequently bought together as Ops see them (recommendations.md RC5, §4):
// the rule builder's facets and categories, the rule form's reading, core-api's per-field refusal
// through the URL, a smart collection's row, and a product's pairs.
import { describe, expect, it } from 'vitest';
import type { Category } from '../src/lib/catalogue';
import {
  apiProblems,
  categoryFacets,
  encodeProblems,
  problemTexts,
  readRule,
  ruleCategories,
  RULE_PROBLEM_TEXT,
  type RuleFields,
} from '../src/lib/collection-rules';
import { collectionRow, type Collection } from '../src/lib/collections';
import { fbtRows, runText } from '../src/lib/fbt';
import { errorText } from '../src/lib/messages';

type Attribute = Category['attributes'][number];
const attr = (key: string, over: Partial<Attribute> = {}): Attribute => ({
  key,
  label: key[0]!.toUpperCase() + key.slice(1),
  type: 'enum',
  options: ['matt', 'glossy'],
  level: 'product',
  required: false,
  facet: true,
  ...over,
});

const category = (
  id: string,
  slug: string,
  parentId: string | null,
  attributes: Attribute[] = [],
  status: Category['status'] = 'active',
): Category => ({
  id,
  parentId,
  slug,
  name: slug[0]!.toUpperCase() + slug.slice(1),
  position: 0,
  status,
  attributes,
  legalMetrology: false,
  bisScheme: null,
  bisStandard: null,
  bis: null,
  specKeys: [],
  installationPackageId: null,
  updatedAt: '2026-10-01T00:00:00Z',
});

const TREE = [
  category('cat_t', 'tiles', null, [attr('finish'), attr('grade', { facet: false })]),
  category('cat_f', 'floor', 'cat_t', [attr('size', { type: 'text', options: undefined })]),
  category('cat_o', 'old', 'cat_t', [], 'archived'),
];

describe('the rule builder’s categories and facets', () => {
  it('offers a category’s own facets and its ancestors’, top first, never a plain attribute', () => {
    expect(categoryFacets(TREE, 'cat_f').map((f) => f.key)).toEqual(['finish', 'size']);
    expect(categoryFacets(TREE, 'cat_t').map((f) => f.key)).toEqual(['finish']);
    expect(categoryFacets(TREE, 'cat_x')).toEqual([]);
  });

  it('lists live categories by path, and an archived one only when the rule names it', () => {
    expect(ruleCategories(TREE).map((c) => [c.slug, c.label])).toEqual([
      ['tiles', 'Tiles'],
      ['floor', 'Tiles › Floor'],
    ]);
    expect(ruleCategories(TREE, 'old').map((c) => c.label)).toContain('Tiles › Old (archived)');
  });
});

const fields = (over: Partial<RuleFields> = {}): RuleFields => ({
  category: 'floor',
  brands: ' Kajaria, Somany ,Kajaria,',
  filters: [
    ['finish', 'matt'],
    ['size', '600x600, 800x800'],
    ['size', '600x600'],
    ['Bad Key', 'x'],
    ['grade', ' '],
  ],
  minPrice: '',
  maxPrice: '₹80',
  sort: 'price_asc',
  limit: '12',
  ...over,
});

describe('reading the rule form (RC5)', () => {
  it('reads Search’s query: values once each, prices in paise, empty ones left out', () => {
    expect(readRule(fields())).toEqual({
      ok: true,
      rule: {
        category: 'floor',
        brands: ['Kajaria', 'Somany'],
        filters: { finish: ['matt'], size: ['600x600', '800x800'] },
        minPrice: null,
        maxPrice: '8000',
        sort: 'price_asc',
        limit: 12,
      },
    });
    expect(readRule(fields({ sort: '', brands: '' }))).toMatchObject({
      ok: true,
      rule: { sort: null, brands: [] },
    });
  });

  it('names every bad field', () => {
    const read = readRule({
      category: 'Not a slug',
      brands: Array.from({ length: 21 }, (_, i) => `B${i}`).join(','),
      filters: [['finish', 'x'.repeat(101)]],
      minPrice: 'ten',
      maxPrice: '',
      sort: 'cheapest',
      limit: '0',
    });
    expect(read.ok ? [] : read.problems).toEqual([
      { field: 'category', code: 'required' },
      { field: 'brands', code: 'too_many' },
      { field: 'f.finish', code: 'invalid_count' },
      { field: 'minPrice', code: 'invalid_value' },
      { field: 'sort', code: 'invalid_value' },
      { field: 'limit', code: 'out_of_range' },
    ]);
  });

  it('wants the highest price above the lowest, and at most 48 products', () => {
    const read = readRule(fields({ minPrice: '100', maxPrice: '80', limit: '49' }));
    expect(read.ok ? [] : read.problems).toEqual([
      { field: 'maxPrice', code: 'range' },
      { field: 'limit', code: 'out_of_range' },
    ]);
    expect(readRule(fields({ limit: '1.5' })).ok).toBe(false);
  });

  it('takes at most 50 values across all the filters together', () => {
    const values = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(',');
    const read = readRule(
      fields({
        filters: [
          ['finish', values('f', 30)],
          ['size', values('s', 21)],
        ],
      }),
    );
    expect(read.ok ? [] : read.problems).toEqual([{ field: 'filters', code: 'too_many' }]);
    const fits = readRule(
      fields({
        filters: [
          ['finish', values('f', 30)],
          ['size', values('s', 20)],
        ],
      }),
    );
    expect(fits.ok).toBe(true);
  });
});

describe('core-api’s refusal by field (422 RULE_INVALID)', () => {
  const refusal = {
    error: {
      code: 'RULE_INVALID',
      message: 'The rule does not fit the category.',
      details: {
        problems: [
          { field: 'f.finish', code: 'not_a_facet', message: '"finish" is not…' },
          { field: 'limit', code: 'out_of_range', message: 'Between 4 and 48.' },
          { field: 'brands', code: 42 },
        ],
      },
    },
  };

  it('reads the problems core-api names', () => {
    expect(apiProblems(refusal)).toEqual([
      { field: 'f.finish', code: 'not_a_facet' },
      { field: 'limit', code: 'out_of_range' },
    ]);
    expect(apiProblems({ error: { code: 'FORBIDDEN' } })).toEqual([]);
    expect(apiProblems(undefined)).toEqual([]);
  });

  it('carries codes through the URL and shows our words, never the URL’s', () => {
    const encoded = encodeProblems([
      ...apiProblems(refusal),
      { field: '<script>', code: 'unknown' },
      { field: 'sort', code: 'made_up' },
    ]);
    expect(encoded).toBe('f.finish:not_a_facet,limit:out_of_range');
    expect(problemTexts(encoded)).toEqual({
      'f.finish': RULE_PROBLEM_TEXT['not_a_facet'],
      limit: RULE_PROBLEM_TEXT['out_of_range'],
    });
    expect(problemTexts('limit:Say anything,f.Bad:range,:range,category:unknown')).toEqual({
      category: RULE_PROBLEM_TEXT['unknown'],
    });
    expect(problemTexts(undefined)).toEqual({});
    expect(errorText('rule_invalid')).toMatch(/fields marked/);
  });

  it('words the whole filters’ count and the settings’ conflict in their own terms', () => {
    const encoded = encodeProblems([
      { field: 'filters', code: 'too_many' },
      { field: 'brands', code: 'too_many' },
      { field: 'limit', code: 'limits_conflict' },
    ]);
    expect(encoded).toBe('filters:too_many,brands:too_many,limit:limits_conflict');
    const texts = problemTexts(encoded);
    expect(texts['filters']).toMatch(/50 values across all the filters/);
    expect(texts['brands']).toBe(RULE_PROBLEM_TEXT['too_many']);
    expect(texts['limit']).toMatch(/settings conflict/);
  });

  it('has its own words when none of core-api’s problems can be marked', () => {
    expect(encodeProblems([{ field: 'mystery', code: 'what' }])).toBe('');
    expect(errorText('rule_refused')).toMatch(/check its category, filters and limit/);
  });
});

describe('a smart collection’s row', () => {
  const smart: Collection = {
    id: 'col_01JZ0000000000000000000001',
    slug: 'matt-under-80',
    title: 'Matt floor tiles under ₹80',
    description: '',
    status: 'published',
    productIds: [],
    categoryIds: [],
    styles: [],
    rooms: [],
    rule: {
      category: 'floor',
      brands: [],
      filters: {},
      minPrice: null,
      maxPrice: '8000',
      sort: null,
      limit: 12,
    },
    ruleStale: true,
    publishedAt: '2026-10-10T00:00:00Z',
    updatedAt: '2026-10-17T06:30:00Z',
  };

  it('says it is by rule and flags a rule that finds nothing', () => {
    expect(collectionRow(smart, new Map())).toMatchObject({
      products: 'By rule, up to 12',
      stale: true,
    });
  });
});

describe('a product’s frequently bought together (§4)', () => {
  it('names each pair from the catalogue, with its share of the baskets', () => {
    const rows = fbtRows(
      [
        { productId: 'prd_a', together: 4, baskets: 10 },
        { productId: 'prd_gone', together: 3, baskets: 0 },
      ],
      new Map([['prd_a', { title: 'Tile adhesive' }]]),
    );
    expect(rows).toEqual([
      { productId: 'prd_a', title: 'Tile adhesive', together: 4, baskets: 10, share: '40%' },
      { productId: 'prd_gone', title: 'prd_gone', together: 3, baskets: 0, share: '—' },
    ]);
  });

  it('says the run’s window up to the day before it ends, and its baskets', () => {
    const text = runText({
      day: '2026-10-22',
      windowFrom: '2026-04-25',
      windowTo: '2026-10-22',
      baskets: 1240,
      pairs: 88,
      finishedAt: '2026-10-21T21:00:00Z',
    });
    expect(text).toMatch(/^Deliveries 25 Apr 2026 to 21 Oct 2026: 1,240 baskets, counted /);
    expect(text).toContain('22 Oct 2026');
  });
});
