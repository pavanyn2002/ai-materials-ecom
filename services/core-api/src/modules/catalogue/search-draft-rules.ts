// Search filters drafted from a visitor's sentence (docs/design/grounded-assistance.md §3.4;
// plan TD-20), pure: the vocabulary the model chooses from (the catalogue's live categories,
// their facets' options and its brands, each under a short key) and the check of its answer.
// Whatever names a category, facet, option or brand that was not offered is dropped; a price or
// a dispatch window must be a number the visitor wrote; the words searched are the visitor's
// own. What is left is a draft the page shows as filters the visitor applies or removes; Search
// answers the results and their stock as for any query.
import { z } from 'zod';
import type { AttributeDef } from './rules';

export interface DraftFacet {
  key: string;
  /** The attribute's key, as Search takes `f.<key>`. */
  attribute: string;
  label: string;
  options: string[];
}
export interface DraftCategory {
  key: string;
  slug: string;
  name: string;
  facets: DraftFacet[];
}
export interface DraftVocabulary {
  categories: DraftCategory[];
  brands: { key: string; name: string }[];
  /** The "ships within" choices in force, in days. */
  dispatchWindows: number[];
}

/** The most options of one facet the model is shown; a facet with more shows its first. */
export const MAX_FACET_OPTIONS = 30;
export const MAX_SENTENCE = 200;
/** As Search takes `q`. */
export const MAX_WORDS = 100;
/** In rupees: more than any listing costs (the storefront's own bound). */
const MAX_RUPEES = 99_999_999;

/** A category's facets a draft may choose: its listed choices only (typed values are not guessed). */
export function draftFacets(attributes: readonly AttributeDef[]): Omit<DraftFacet, 'key'>[] {
  return attributes
    .filter(
      (def) =>
        def.facet &&
        (def.type === 'enum' || def.type === 'multi_enum') &&
        (def.options?.length ?? 0) > 0,
    )
    .map((def) => ({
      attribute: def.key,
      label: def.label,
      options: (def.options ?? []).slice(0, MAX_FACET_OPTIONS),
    }));
}

/** The vocabulary with its keys: `c1`…, each category's facets `a1`…, brands `b1`…. */
export function vocabularyOf(
  categories: readonly { slug: string; name: string; attributes: readonly AttributeDef[] }[],
  brands: readonly string[],
  dispatchWindows: readonly number[],
): DraftVocabulary {
  return {
    categories: categories.map((c, i) => ({
      key: `c${i + 1}`,
      slug: c.slug,
      name: c.name,
      facets: draftFacets(c.attributes).map((f, j) => ({ ...f, key: `a${j + 1}` })),
    })),
    brands: brands.map((name, i) => ({ key: `b${i + 1}`, name })),
    dispatchWindows: [...dispatchWindows],
  };
}

/** The vocabulary as the model reads it. */
export function vocabularyText(v: DraftVocabulary): string {
  const lines: string[] = [];
  for (const c of v.categories) {
    lines.push(`${c.key}: ${c.name}`);
    for (const f of c.facets) lines.push(`  ${f.key} ${f.label}: ${f.options.join(' | ')}`);
  }
  return lines.join('\n') || '(none)';
}

export const SearchDraftOutput = z.object({
  /** A category's key, or null when the sentence names none. */
  category: z.string().max(8).nullable(),
  filters: z.array(z.object({ facet: z.string().max(8), value: z.string().max(200) })).max(10),
  brands: z.array(z.string().max(8)).max(5),
  /** Whole rupees, only when the sentence writes the figure. */
  minPrice: z.number().int().min(0).max(MAX_RUPEES).nullable(),
  maxPrice: z.number().int().min(0).max(MAX_RUPEES).nullable(),
  inStock: z.boolean(),
  dispatchWithin: z.number().int().min(1).max(60).nullable(),
  /** The words left to search for, taken from the sentence. */
  words: z.string().max(MAX_WORDS),
});
export type SearchDraftOutput = z.infer<typeof SearchDraftOutput>;

/** A draft as the page applies it: exactly what Search's own filters take. */
export interface SearchDraft {
  q: string;
  category: { slug: string; name: string } | null;
  facets: { key: string; label: string; value: string }[];
  brands: string[];
  /** In paise, either end open. */
  price: { minPaise: number | null; maxPaise: number | null } | null;
  inStock: boolean;
  dispatchWithin: number | null;
  /** How many things the model named that the catalogue does not have; they were left out. */
  dropped: number;
}

/** The words by which a visitor asks for what can be had now. */
const STOCK_WORDS = ['stock', 'instock', 'available', 'availability', 'ready'];
const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const numbersOf = (text: string) =>
  new Set((text.match(/\d[\d,]*/g) ?? []).map((n) => String(Number(n.replace(/,/g, '')))));

/** Whether the draft filters anything: without one, there is nothing to show. */
export const filtersAnything = (d: SearchDraft): boolean =>
  d.category !== null ||
  d.facets.length > 0 ||
  d.brands.length > 0 ||
  d.price !== null ||
  d.inStock ||
  d.dispatchWithin !== null;

/**
 * The model's answer held to the vocabulary and the visitor's sentence. Nothing is refused whole:
 * each part that is not grounded is dropped and counted, and the words searched fall back to the
 * sentence itself when the model's are not all the visitor's own.
 */
export function checkSearchDraft(
  output: SearchDraftOutput,
  vocabulary: DraftVocabulary,
  sentence: string,
): SearchDraft {
  let dropped = 0;
  const category = vocabulary.categories.find((c) => c.key === output.category) ?? null;
  if (output.category !== null && !category) dropped += 1;

  const facets: SearchDraft['facets'] = [];
  for (const filter of output.filters) {
    const facet = category?.facets.find((f) => f.key === filter.facet);
    const wanted = filter.value.trim().toLowerCase();
    const value = facet?.options.find((o) => o.toLowerCase() === wanted);
    if (!facet || value === undefined) {
      dropped += 1;
      continue;
    }
    if (!facets.some((f) => f.key === facet.attribute && f.value === value)) {
      facets.push({ key: facet.attribute, label: facet.label, value });
    }
  }

  const brands: string[] = [];
  for (const key of output.brands) {
    const brand = vocabulary.brands.find((b) => b.key === key);
    if (!brand) dropped += 1;
    else if (!brands.includes(brand.name)) brands.push(brand.name);
  }

  // A figure the visitor did not write is not theirs: dropped, never guessed.
  const written = numbersOf(sentence);
  const rupees = (value: number | null) => {
    if (value === null) return null;
    if (written.has(String(value))) return value;
    dropped += 1;
    return null;
  };
  let min = rupees(output.minPrice);
  let max = rupees(output.maxPrice);
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  const price =
    min === null && max === null
      ? null
      : { minPaise: min === null ? null : min * 100, maxPaise: max === null ? null : max * 100 };

  let dispatchWithin = output.dispatchWithin;
  if (
    dispatchWithin !== null &&
    (!vocabulary.dispatchWindows.includes(dispatchWithin) || !written.has(String(dispatchWithin)))
  ) {
    dropped += 1;
    dispatchWithin = null;
  }

  const own = new Set(tokens(sentence));
  // "In stock" only when the visitor's words ask for it.
  const inStock =
    output.inStock &&
    STOCK_WORDS.some((w) => own.has(w)) &&
    !/\b(out of|no|not in) stock\b/i.test(sentence);
  if (output.inStock && !inStock) dropped += 1;
  const words = output.words.trim();
  const q = tokens(words).every((w) => own.has(w)) ? words : sentence.trim().slice(0, MAX_WORDS);

  return {
    q,
    category: category ? { slug: category.slug, name: category.name } : null,
    facets,
    brands,
    price,
    inStock,
    dispatchWithin,
    dropped,
  };
}
