// Search filters drafted from a sentence (docs/design/grounded-assistance.md §3.4; plan
// TD-20): the model chooses only among the catalogue's live categories, their facets' options
// and its brands; what it names beyond them is dropped, a price it did not read in the sentence
// is dropped, the words searched are the visitor's own; signed-in people only; its own switch.
import { newId } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SEARCH_FILTERS_PROMPT, searchDraftRules } from '../src/modules/catalogue';
import { configValues } from '../src/modules/settings';
import { commerceFixtures } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

const { checkSearchDraft, filtersAnything, vocabularyOf, vocabularyText, SearchDraftOutput } =
  searchDraftRules;

const def = (key: string, options: string[], facet = true) => ({
  key,
  label: key,
  type: 'enum' as const,
  options,
  level: 'product' as const,
  required: false,
  facet,
});
const VOCABULARY = vocabularyOf(
  [
    {
      slug: 'floor-tiles',
      name: 'Floor tiles',
      attributes: [
        def('finish', ['matt', 'glossy']),
        def('colour', ['grey', 'ivory']),
        def('grade', ['premium'], false),
        { ...def('size', []), type: 'text' as const, options: undefined },
      ],
    },
    { slug: 'paint', name: 'Paint', attributes: [def('sheen', ['matt', 'silk'])] },
  ],
  ['Kajaria', 'Somany'],
  [1, 3, 7],
);
const SENTENCE = 'matt grey floor tiles by Kajaria under 80 in stock within 3 days';
const answer = (over: Record<string, unknown> = {}) =>
  SearchDraftOutput.parse({
    category: 'c1',
    filters: [
      { facet: 'a1', value: 'Matt' },
      { facet: 'a2', value: 'grey' },
    ],
    brands: ['b1'],
    minPrice: null,
    maxPrice: 80,
    inStock: true,
    dispatchWithin: 3,
    words: 'floor tiles',
    ...over,
  });

describe('a search draft’s rules (§3.4)', () => {
  it('offers only listed choices of facets, keyed, never an id', () => {
    expect(VOCABULARY.categories[0]!.facets.map((f) => [f.key, f.attribute])).toEqual([
      ['a1', 'finish'],
      ['a2', 'colour'],
    ]);
    expect(vocabularyText(VOCABULARY)).toBe(
      [
        'c1: Floor tiles',
        '  a1 finish: matt | glossy',
        '  a2 colour: grey | ivory',
        'c2: Paint',
        '  a1 sheen: matt | silk',
      ].join('\n'),
    );
  });

  it('keeps what the catalogue has and the visitor wrote, as Search takes it', () => {
    expect(checkSearchDraft(answer(), VOCABULARY, SENTENCE)).toEqual({
      q: 'floor tiles',
      category: { slug: 'floor-tiles', name: 'Floor tiles' },
      facets: [
        { key: 'finish', label: 'finish', value: 'matt' },
        { key: 'colour', label: 'colour', value: 'grey' },
      ],
      brands: ['Kajaria'],
      price: { minPaise: null, maxPaise: 8000 },
      inStock: true,
      dispatchWithin: 3,
      dropped: 0,
    });
  });

  it('drops a category, facet, choice or brand that was not offered, and counts it', () => {
    const draft = checkSearchDraft(
      answer({
        filters: [
          { facet: 'a1', value: 'satin' },
          { facet: 'a9', value: 'grey' },
          { facet: 'a2', value: 'ivory' },
        ],
        brands: ['b1', 'b7'],
      }),
      VOCABULARY,
      SENTENCE,
    );
    expect(draft.facets).toEqual([{ key: 'colour', label: 'colour', value: 'ivory' }]);
    expect(draft.brands).toEqual(['Kajaria']);
    expect(draft.dropped).toBe(3);
    const lost = checkSearchDraft(answer({ category: 'c9' }), VOCABULARY, SENTENCE);
    expect(lost.category).toBeNull();
    // A facet belongs to its category: without one, none is kept.
    expect(lost.facets).toEqual([]);
    expect(lost.dropped).toBe(3);
  });

  it('drops a price, a window or "in stock" the visitor did not write', () => {
    const draft = checkSearchDraft(
      answer({ minPrice: 50, maxPrice: 100, dispatchWithin: 7 }),
      VOCABULARY,
      'matt grey floor tiles',
    );
    expect(draft).toMatchObject({ price: null, dispatchWithin: null, inStock: false, dropped: 4 });
    // "Out of stock" does not ask for what is in stock.
    expect(
      checkSearchDraft(answer({}), VOCABULARY, 'matt grey floor tiles even if out of stock')
        .inStock,
    ).toBe(false);
    // A window the storefront does not offer, though written.
    expect(
      checkSearchDraft(answer({ dispatchWithin: 5 }), VOCABULARY, `${SENTENCE} or 5 days`)
        .dispatchWithin,
    ).toBeNull();
    // Written the other way round: the range is put right, not refused.
    expect(
      checkSearchDraft(answer({ minPrice: 80, maxPrice: 3 }), VOCABULARY, SENTENCE).price,
    ).toEqual({ minPaise: 300, maxPaise: 8000 });
  });

  it('searches the visitor’s own words: invented ones fall back to the sentence', () => {
    expect(checkSearchDraft(answer({ words: 'cheap marble' }), VOCABULARY, SENTENCE).q).toBe(
      SENTENCE,
    );
    expect(checkSearchDraft(answer({ words: '' }), VOCABULARY, SENTENCE).q).toBe('');
    const nothing = checkSearchDraft(
      answer({
        category: null,
        filters: [],
        brands: [],
        maxPrice: null,
        inStock: false,
        dispatchWithin: null,
      }),
      VOCABULARY,
      SENTENCE,
    );
    expect(filtersAnything(nothing)).toBe(false);
  });

  it('declares a prompt whose mock and sample hold to its schema and its own rules', () => {
    const { sample } = SEARCH_FILTERS_PROMPT;
    const mocked = SEARCH_FILTERS_PROMPT.mock(sample);
    expect(SearchDraftOutput.safeParse(mocked).success).toBe(true);
    expect(checkSearchDraft(mocked, sample.vocabulary, sample.sentence)).toMatchObject({
      category: { slug: 'floor-tiles' },
      facets: [
        { key: 'finish', value: 'matt' },
        { key: 'colour', value: 'grey' },
      ],
      brands: ['Kajaria'],
      price: { minPaise: null, maxPaise: 8000 },
      inStock: true,
      dropped: 0,
    });
  });
});

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const shopper = () => h.client('household-owner');
const draft = (sentence: string, who = shopper()) =>
  who.POST('/v1/catalogue/search-draft', { body: { sentence } });

async function catalogue() {
  const set = await f.setUp();
  const res = await f.admin().PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id: set.tilesId } },
    body: {
      slug: 'tiles',
      name: 'tiles',
      attributes: [def('finish', ['matt', 'gloss']), def('colour', ['grey', 'ivory'])],
      specKeys: [],
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return set;
}

describe('a search draft over HTTP (§3.4, A1, A6, A7)', () => {
  it('drafts filters the catalogue has from the shopper’s sentence, and sends no id', async () => {
    const set = await catalogue();
    const res = await draft('grey matt tiles under 900 in stock');
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data).toMatchObject({
      draft: {
        category: { slug: 'tiles', name: 'tiles' },
        facets: [
          { key: 'finish', value: 'matt' },
          { key: 'colour', value: 'grey' },
        ],
        price: { minPaise: null, maxPaise: 90000 },
        inStock: true,
        dropped: 0,
      },
      meta: { aiGenerated: true, purpose: 'search_filters_draft' },
    });
    const sent = JSON.stringify(h.ai.requests.at(-1)!.parts);
    expect(sent).toContain('grey matt tiles under 900 in stock');
    expect(sent).not.toContain(set.tilesId);
  });

  it('drops what a model invents, and says when nothing is left to filter by', async () => {
    await catalogue();
    h.ai.answer({
      category: 'c99',
      filters: [{ facet: 'a1', value: 'matt' }],
      brands: ['b99'],
      minPrice: null,
      maxPrice: 5,
      inStock: true,
      dispatchWithin: null,
      words: 'buy now',
    });
    expect((await draft('something for my floor')).data).toEqual({
      draft: null,
      reason: 'nothing_drafted',
    });
  });

  it('is for signed-in people, answers why there is none, and has its own switch', async () => {
    await catalogue();
    expect((await draft('grey matt tiles', h.client())).response.status).toBe(401);
    h.ai.inject('fail');
    expect((await draft('grey matt tiles')).data).toEqual({ draft: null, reason: 'failed' });
    const calls = h.ai.requests.length;
    h.clock.advance(1_000);
    const now = h.clock.now();
    await h.service.db.insert(configValues).values({
      id: newId('cfv'),
      key: 'catalogue.search_draft.enabled',
      scope: 'default',
      value: false,
      validFrom: now,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: now,
      activatedBy: 'system',
      activatedAt: now,
    });
    await h.deps.settings.reload();
    expect((await draft('grey matt tiles')).data).toEqual({ draft: null, reason: 'disabled' });
    expect(h.ai.requests).toHaveLength(calls);
  });
});
