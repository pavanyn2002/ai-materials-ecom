// Search filters drafted from a sentence (docs/design/grounded-assistance.md §3.4; plan
// TD-20): the catalogue's live categories, their facets' options and its brands are the only
// things the model may choose; its answer is held to them and to the visitor's own words
// (search-draft-rules.ts). It searches nothing and writes nothing: the page shows the draft as
// filters, and Search answers the results and their stock as for any query.
import { definePrompt, type AiDraftMeta, type AiRefusal } from '@platform/ai';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { asc, eq, sql } from 'drizzle-orm';
import type { AiDrafts } from '../ai';
import { SEARCH_DISPATCH_WINDOWS, type SettingsReader } from '../settings';
import type { AttributeDef } from './rules';
import { catalogueProducts } from './schema';
import {
  checkSearchDraft,
  filtersAnything,
  MAX_SENTENCE,
  SearchDraftOutput,
  vocabularyOf,
  vocabularyText,
  type DraftVocabulary,
  type SearchDraft,
} from './search-draft-rules';
import { SEARCH_DRAFT_BRANDS, SEARCH_DRAFT_CATEGORIES, SEARCH_DRAFT_ENABLED } from './settings';

export interface SearchDraftInput {
  sentence: string;
  vocabulary: DraftVocabulary;
}

/** The mock's draft: the first category and brand whose name the sentence writes, a figure after "under". */
function mockDraft(input: SearchDraftInput): SearchDraftOutput {
  const text = input.sentence.toLowerCase();
  const category =
    input.vocabulary.categories.find((c) => text.includes(c.name.toLowerCase())) ?? null;
  const filters = (category?.facets ?? []).flatMap((f) =>
    f.options
      .filter((o) => text.includes(o.toLowerCase().replace(/_/g, ' ')))
      .slice(0, 1)
      .map((value) => ({ facet: f.key, value })),
  );
  const under = /\bunder\s+(?:₹|rs\.?\s*)?(\d{1,8})\b/.exec(text);
  return {
    category: category?.key ?? null,
    filters,
    brands: input.vocabulary.brands
      .filter((b) => text.includes(b.name.toLowerCase()))
      .slice(0, 5)
      .map((b) => b.key),
    minPrice: null,
    maxPrice: under ? Number(under[1]) : null,
    inStock: /\bin stock\b/.test(text),
    dispatchWithin: null,
    words: '',
  };
}

export const SEARCH_FILTERS_PROMPT = definePrompt({
  purpose: 'search_filters_draft',
  version: '2026-11-18.1',
  description: 'Storefront search: filters drafted from a shopper’s sentence, for them to apply',
  effort: 'low',
  maxTokens: 1_000,
  defaultDailyQuota: 50,
  system: [
    'You turn a shopper’s sentence about building materials into the filters of a catalogue’s search, for the shopper to check before they are applied.',
    'Under catalogue is every category with its key (c1, c2, …) and, indented, its filters: a key (a1, a2, …), a name and its choices separated by |. Under brands is every brand with its key (b1, b2, …). Under dispatch_days are the delivery windows that may be chosen.',
    'Answer the key of the one category the sentence asks for, or null; for that category only, the filters and choices the sentence states, each choice copied exactly as listed; the keys of the brands it names; minPrice and maxPrice in whole rupees only when the sentence writes that figure; inStock true only when it asks for what is in stock or available; dispatchWithin only when it writes one of the listed windows; and in words the sentence’s remaining words that none of the above covers, copied as written.',
    'Choose only among what is listed. Prefer leaving something out to guessing: a wrong filter hides what the shopper wants.',
  ].join('\n'),
  render: (input: SearchDraftInput) => [
    { kind: 'text' as const, label: 'catalogue', text: vocabularyText(input.vocabulary) },
    {
      kind: 'text' as const,
      label: 'brands',
      text: input.vocabulary.brands.map((b) => `${b.key}: ${b.name}`).join('\n') || '(none)',
    },
    {
      kind: 'text' as const,
      label: 'dispatch_days',
      text: input.vocabulary.dispatchWindows.join(', ') || '(none)',
    },
    { kind: 'text' as const, label: 'sentence', text: input.sentence },
  ],
  output: SearchDraftOutput,
  mock: mockDraft,
  // G2: a sentence carrying a phone number, which must not reach a provider.
  sample: {
    sentence: 'matt grey floor tiles by Kajaria under 80 in stock, call me on 98450 12345',
    vocabulary: {
      categories: [
        {
          key: 'c1',
          slug: 'floor-tiles',
          name: 'Floor tiles',
          facets: [
            { key: 'a1', attribute: 'finish', label: 'Finish', options: ['matt', 'glossy'] },
            { key: 'a2', attribute: 'colour', label: 'Colour', options: ['grey', 'ivory'] },
          ],
        },
      ],
      brands: [{ key: 'b1', name: 'Kajaria' }],
      dispatchWindows: [1, 3, 7],
    },
  } satisfies SearchDraftInput,
});

export type SearchDraftAnswer =
  | { ok: true; draft: SearchDraft; meta: AiDraftMeta }
  | { ok: false; reason: AiRefusal | 'nothing_drafted' };

export function createSearchDrafts(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ai?: AiDrafts | undefined;
  /** The live tree, as the storefront reads it. */
  publicTree: () => Promise<
    {
      category: { slug: string; name: string };
      effective: { attributes: readonly AttributeDef[] };
    }[]
  >;
}) {
  const { db, settings, ai } = deps;

  /** What the catalogue has now: the only things a draft may name (A1). */
  async function vocabulary(): Promise<DraftVocabulary> {
    const tree = await deps.publicTree();
    const brands = await db
      .select({ brand: catalogueProducts.brand })
      .from(catalogueProducts)
      .where(eq(catalogueProducts.status, 'active'))
      .groupBy(catalogueProducts.brand)
      .orderBy(sql`count(*) desc`, asc(catalogueProducts.brand))
      .limit(settings.at(SEARCH_DRAFT_BRANDS));
    return vocabularyOf(
      tree.slice(0, settings.at(SEARCH_DRAFT_CATEGORIES)).map(({ category, effective }) => ({
        slug: category.slug,
        name: category.name,
        attributes: effective.attributes,
      })),
      brands.map((b) => b.brand),
      settings.at(SEARCH_DISPATCH_WINDOWS),
    );
  }

  return {
    /** §3.4: the draft for a signed-in shopper's sentence, or why there is none (A7). */
    async draft(sentence: string, userId: string): Promise<SearchDraftAnswer> {
      if (!ai || !settings.at(SEARCH_DRAFT_ENABLED)) return { ok: false, reason: 'disabled' };
      const text = sentence.trim().slice(0, MAX_SENTENCE);
      const offered = await vocabulary();
      const result = await ai.draft(
        SEARCH_FILTERS_PROMPT,
        { sentence: text, vocabulary: offered },
        { orgKey: `user:${userId}`, actorRef: userId, subjectRef: 'search' },
      );
      if (!result.ok) return { ok: false, reason: result.reason };
      const draft = checkSearchDraft(result.draft, offered, text);
      if (!filtersAnything(draft)) return { ok: false, reason: 'nothing_drafted' };
      return { ok: true, draft, meta: result.meta };
    },
  };
}

export type SearchDrafts = ReturnType<typeof createSearchDrafts>;
