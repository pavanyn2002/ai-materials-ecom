// Search filters drafted from a sentence, on the web (docs/design/grounded-assistance.md §3.4;
// plan TD-20): core-api's draft as the page's own search request and link, and each filter
// in words for the shopper to check before applying. core-api decided what the catalogue has;
// this only lays it out. Search then answers the results and their stock as for any query, and
// its page shows the filters actually applied. Pure: unit-tested.
import { translator, type Locale } from '../../i18n/catalogue';
import { discoverSearchDraft } from '../../i18n/messages/discover-search-draft';
import { rupees } from '../account/format';
import { categoryPath } from './paths';
import { pageHref, type SearchRequest } from './search';

export const MAX_SENTENCE = 200;
export const MIN_SENTENCE = 3;

export interface SearchDraftView {
  q: string;
  category: { slug: string; name: string } | null;
  facets: { key: string; label: string; value: string }[];
  brands: string[];
  price: { minPaise: number | null; maxPaise: number | null } | null;
  inStock: boolean;
  dispatchWithin: number | null;
  dropped: number;
}

/** What asking answered: a draft, why there is none, or that the shopper must sign in first. */
export type SearchDraftState =
  { draft: SearchDraftView } | { draft: null; reason: string } | undefined;

type Key = keyof (typeof discoverSearchDraft)['en'];

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FACET_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** The draft as core-api sent it, or a failure for anything else (never trusted as shaped). */
export function readSearchDraft(data: unknown): Exclude<SearchDraftState, undefined> {
  const failed = { draft: null, reason: 'failed' } as const;
  const answer = data as { draft?: unknown; reason?: unknown } | undefined;
  if (!answer || typeof answer !== 'object') return failed;
  if (answer.draft === null) {
    return typeof answer.reason === 'string' ? { draft: null, reason: answer.reason } : failed;
  }
  const d = answer.draft as Partial<SearchDraftView> | undefined;
  if (
    !d ||
    typeof d.q !== 'string' ||
    !Array.isArray(d.facets) ||
    !Array.isArray(d.brands) ||
    (d.category !== null && !SLUG.test(d.category?.slug ?? '')) ||
    d.facets.some((f) => !FACET_KEY.test(f?.key ?? '') || typeof f.value !== 'string')
  ) {
    return failed;
  }
  return {
    draft: {
      q: d.q,
      category: d.category ?? null,
      facets: d.facets,
      brands: d.brands.map(String),
      price: d.price ?? null,
      inStock: d.inStock === true,
      dispatchWithin: typeof d.dispatchWithin === 'number' ? d.dispatchWithin : null,
      dropped: typeof d.dropped === 'number' ? d.dropped : 0,
    },
  };
}

/** The draft as the page's own request: exactly the filters its links and Search take. */
export const draftRequest = (draft: SearchDraftView): SearchRequest => ({
  q: draft.q,
  category: draft.category?.slug ?? null,
  facets: draft.facets.map((f) => [f.key, f.value] as const),
  brands: draft.brands,
  price: draft.price ? { min: draft.price.minPaise, max: draft.price.maxPaise } : null,
  inStock: draft.inStock,
  dispatchWithin: draft.dispatchWithin,
  sort: null,
  page: 1,
});

/** Where applying the draft goes: the category's page when it names one, else the search page. */
export const draftHref = (draft: SearchDraftView): string =>
  pageHref(draft.category ? categoryPath(draft.category.slug) : '/search', draftRequest(draft));

/** Each drafted filter in words, in the order the page's own filters show them. */
export function draftChips(draft: SearchDraftView, locale: Locale): string[] {
  const t = translator(locale, discoverSearchDraft);
  const price = draft.price;
  return [
    ...(draft.category ? [t('chipCategory', { name: draft.category.name })] : []),
    ...draft.facets.map((f) =>
      t('chipFacet', { label: f.label, value: f.value.replace(/_/g, ' ') }),
    ),
    ...draft.brands.map((brand) => t('chipBrand', { brand })),
    ...(price && price.minPaise !== null && price.maxPaise !== null
      ? [
          t('chipPriceBetween', {
            min: rupees(String(price.minPaise)),
            max: rupees(String(price.maxPaise)),
          }),
        ]
      : price && price.maxPaise !== null
        ? [t('chipPriceMax', { max: rupees(String(price.maxPaise)) })]
        : price && price.minPaise !== null
          ? [t('chipPriceMin', { min: rupees(String(price.minPaise)) })]
          : []),
    ...(draft.inStock ? [t('chipInStock')] : []),
    ...(draft.dispatchWithin ? [t('chipDispatch', { days: draft.dispatchWithin })] : []),
    ...(draft.q ? [t('chipWords', { words: draft.q })] : []),
  ];
}

const REASON_KEYS: Record<string, Key> = {
  disabled: 'reasonDisabled',
  quota: 'reasonQuota',
  nothing_drafted: 'reasonNothing',
  sign_in: 'reasonSignIn',
  sentence: 'reasonSentence',
};
/** Why there is no draft, in the shopper's words; anything else reads as "not just now". */
export const draftReasonKey = (reason: string): Key => REASON_KEYS[reason] ?? 'reasonFailed';
