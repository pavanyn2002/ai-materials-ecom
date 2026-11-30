// Search filters drafted from a sentence, on the web (docs/design/grounded-assistance.md §3.4, A7;
// plan TD-20): the draft becomes exactly the page's own search link; each filter is said in
// words in English, Hindi and Kannada; anything not shaped as a draft reads as a failure; every
// reason has its words; the form asks with a POST and applies nothing by itself.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { discoverSearchDraft } from '../src/i18n/messages/discover-search-draft';
import {
  draftChips,
  draftHref,
  draftReasonKey,
  draftRequest,
  readSearchDraft,
  type SearchDraftView,
} from '../src/lib/storefront/search-draft';

vi.mock('../src/app/actions/search-draft', () => ({
  draftSearchFilters: async () => undefined,
}));

const { SearchDraft } = await import('../src/components/storefront/search-draft');

const DRAFT: SearchDraftView = {
  q: 'floor',
  category: { slug: 'floor-tiles', name: 'Floor tiles' },
  facets: [
    { key: 'finish', label: 'Finish', value: 'matt' },
    { key: 'colour', label: 'Colour', value: 'light_grey' },
  ],
  brands: ['Kajaria'],
  price: { minPaise: null, maxPaise: 8000 },
  inStock: true,
  dispatchWithin: 3,
  dropped: 1,
};

describe('a search draft on the web (§3.4)', () => {
  it('becomes the page’s own request and link: the category’s page with its filters', () => {
    expect(draftRequest(DRAFT)).toEqual({
      q: 'floor',
      category: 'floor-tiles',
      facets: [
        ['finish', 'matt'],
        ['colour', 'light_grey'],
      ],
      brands: ['Kajaria'],
      price: { min: null, max: 8000 },
      inStock: true,
      dispatchWithin: 3,
      sort: null,
      page: 1,
    });
    expect(draftHref(DRAFT)).toBe(
      '/categories/floor-tiles?q=floor&f.finish=matt&f.colour=light_grey&brand=Kajaria&price=-80&inStock=true&dispatchWithin=3',
    );
    expect(draftHref({ ...DRAFT, category: null, facets: [], price: null })).toBe(
      '/search?q=floor&brand=Kajaria&inStock=true&dispatchWithin=3',
    );
  });

  it('says each filter in words, in every language', () => {
    expect(draftChips(DRAFT, 'en')).toEqual([
      'In Floor tiles',
      'Finish: matt',
      'Colour: light grey',
      'Brand: Kajaria',
      'Up to ₹80',
      'In stock',
      'Ships within 3 days',
      'Words searched: floor',
    ]);
    expect(draftChips({ ...DRAFT, price: { minPaise: 5000, maxPaise: 8000 } }, 'en')).toContain(
      '₹50 to ₹80',
    );
    expect(draftChips({ ...DRAFT, price: { minPaise: 5000, maxPaise: null } }, 'en')).toContain(
      'From ₹50',
    );
    for (const language of ['hi', 'kn'] as const) {
      expect(draftChips(DRAFT, language)).toHaveLength(8);
      expect(draftChips(DRAFT, language)[5]).toBe(discoverSearchDraft[language].chipInStock);
    }
  });

  it('reads only what is shaped as a draft or a reason', () => {
    expect(readSearchDraft({ draft: DRAFT, meta: {} })).toEqual({ draft: DRAFT });
    expect(readSearchDraft({ draft: null, reason: 'quota' })).toEqual({
      draft: null,
      reason: 'quota',
    });
    const failed = { draft: null, reason: 'failed' };
    expect(readSearchDraft(undefined)).toEqual(failed);
    expect(readSearchDraft({ draft: null })).toEqual(failed);
    expect(readSearchDraft({ draft: { ...DRAFT, facets: 'x' } })).toEqual(failed);
    // A link is built from these: a slug or key that is not one is refused.
    expect(
      readSearchDraft({ draft: { ...DRAFT, category: { slug: '../admin', name: 'x' } } }),
    ).toEqual(failed);
    expect(
      readSearchDraft({ draft: { ...DRAFT, facets: [{ key: 'a&b', label: 'x', value: 'y' }] } }),
    ).toEqual(failed);
  });

  it('has words for every reason, and "not just now" for one it does not know', () => {
    const reasons = ['disabled', 'quota', 'nothing_drafted', 'sign_in', 'sentence', 'failed'];
    for (const language of ['en', 'hi', 'kn'] as const) {
      for (const reason of reasons) {
        expect(discoverSearchDraft[language][draftReasonKey(reason)], reason).toBeTruthy();
      }
    }
    expect(draftReasonKey('sign_in')).toBe('reasonSignIn');
    expect(draftReasonKey('refused')).toBe('reasonFailed');
  });

  it('asks with a form and shows nothing drafted before it is asked', () => {
    const html = renderToStaticMarkup(<SearchDraft />);
    expect(html).toContain('Describe what you need');
    expect(html).toContain('name="sentence"');
    expect(html).toContain('Draft filters');
    expect(html).not.toContain('Drafted by AI');
    expect(html).not.toContain('Search with these filters');
  });
});
