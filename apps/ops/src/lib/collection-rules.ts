// Smart collections as Ops define them (docs/design/recommendations.md RC5, RC6): a rule is
// Search's own query (a category, its facet values, brands, a price range, a sort) and how many
// products it shows. The builder offers a category's facets as Search filters by them, the form is
// read and checked as core-api checks it, and core-api's per-field refusal (422 RULE_INVALID)
// travels back in the URL as codes, never text. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { categoryPaths, isSlug, type Category } from './catalogue';
import { paiseFromRupees } from './money';

export type CollectionRule = NonNullable<
  CoreApiPaths['/admin/catalogue/collections']['get']['responses'][200]['content']['application/json']['collections'][number]['rule']
>;
export type RuleSort = NonNullable<CollectionRule['sort']>;

/** Search's sorts, in Ops' words; without one, Search's default (newest). */
export const RULE_SORTS: Record<RuleSort, string> = {
  newest: 'Newest first',
  price_asc: 'Price, low to high',
  price_desc: 'Price, high to low',
  dispatch: 'Ships soonest',
  relevance: 'Best match',
};
const isSort = (value: string): value is RuleSort => Object.hasOwn(RULE_SORTS, value);

/** core-api's shape limits; the limit's own bounds are settings it checks on save. */
export const RULE_MAX_BRANDS = 20;
export const RULE_MAX_VALUES = 50;
/** Search answers at most 48 a page, so a rule shows at most that many. */
export const RULE_LIMIT_MAX = 48;
export const RULE_LIMIT_DEFAULT = 12;
const MAX_TEXT = 100;
const FACET_KEY = /^[a-z][a-z0-9_]{0,39}$/;

export interface RuleFacet {
  key: string;
  label: string;
  type: Category['attributes'][number]['type'];
  unit?: string | undefined;
  options?: string[] | undefined;
}

/**
 * A category's facets as Search filters by them: its own and every ancestor's (core-api's
 * `effectiveCategory`), top first.
 */
export function categoryFacets(categories: readonly Category[], id: string): RuleFacet[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const chain: Category[] = [];
  // The tree is at most three levels (catalogue.md I6); the bound guards a broken one.
  for (
    let c = byId.get(id);
    c && chain.length < 6;
    c = c.parentId ? byId.get(c.parentId) : undefined
  )
    chain.unshift(c);
  return chain.flatMap((c) =>
    c.attributes
      .filter((a) => a.facet)
      .map((a) => ({ key: a.key, label: a.label, type: a.type, unit: a.unit, options: a.options })),
  );
}

export interface RuleCategory {
  slug: string;
  label: string;
  facets: RuleFacet[];
}

/**
 * The categories a rule may name, by path, with their facets: the active ones, and the one the
 * rule names if it is archived since, so the editor shows what is saved (and why it finds nothing).
 */
export function ruleCategories(categories: readonly Category[], current?: string): RuleCategory[] {
  const paths = categoryPaths(categories);
  return categories
    .filter((c) => c.status === 'active' || c.slug === current)
    .map((c) => ({
      slug: c.slug,
      label: `${paths.get(c.id) ?? c.name}${c.status === 'active' ? '' : ' (archived)'}`,
      facets: categoryFacets(categories, c.id),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The rule builder's fields as the form sends them. */
export interface RuleFields {
  category: string;
  /** Comma-separated. */
  brands: string;
  /** `f.<key>` entries; a typed one may hold several values separated by commas. */
  filters: readonly (readonly [string, string])[];
  /** Rupees as typed; empty for none. */
  minPrice: string;
  maxPrice: string;
  sort: string;
  limit: string;
}

export interface RuleProblem {
  field: string;
  code: string;
}

export type RuleForm = { ok: true; rule: CollectionRule } | { ok: false; problems: RuleProblem[] };

// shortcut: a comma always separates values, so a text facet value cannot hold one; fine for
// today's facets (codes, sizes, numbers), revisit if a free-text facet needs commas.
const list = (raw: string) => [
  ...new Set(
    raw
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];

function readPrice(raw: string, field: string, problems: RuleProblem[]): string | null {
  if (!raw.trim()) return null;
  const paise = paiseFromRupees(raw);
  if (!paise) problems.push({ field, code: 'invalid_value' });
  return paise;
}

/** The builder's form as a rule, checked as core-api checks its shape; each problem by field. */
export function readRule(fields: RuleFields): RuleForm {
  const problems: RuleProblem[] = [];
  const category = fields.category.trim();
  if (!isSlug(category)) problems.push({ field: 'category', code: 'required' });
  const brands = list(fields.brands);
  if (brands.length > RULE_MAX_BRANDS || brands.some((b) => b.length > MAX_TEXT)) {
    problems.push({ field: 'brands', code: 'too_many' });
  }
  const filters: Record<string, string[]> = {};
  for (const [key, raw] of fields.filters) {
    if (!FACET_KEY.test(key)) continue;
    const values = [...new Set([...(filters[key] ?? []), ...list(raw)])];
    if (values.length > 0) filters[key] = values;
  }
  for (const [key, values] of Object.entries(filters)) {
    if (values.length > RULE_MAX_VALUES || values.some((v) => v.length > MAX_TEXT)) {
      problems.push({ field: `f.${key}`, code: 'invalid_count' });
    }
  }
  if (Object.values(filters).flat().length > RULE_MAX_VALUES) {
    problems.push({ field: 'filters', code: 'too_many' });
  }
  const minPrice = readPrice(fields.minPrice, 'minPrice', problems);
  const maxPrice = readPrice(fields.maxPrice, 'maxPrice', problems);
  if (minPrice && maxPrice && BigInt(minPrice) >= BigInt(maxPrice)) {
    problems.push({ field: 'maxPrice', code: 'range' });
  }
  const sortRaw = fields.sort.trim();
  if (sortRaw && !isSort(sortRaw)) problems.push({ field: 'sort', code: 'invalid_value' });
  const limit = /^\d{1,3}$/.test(fields.limit.trim()) ? Number(fields.limit.trim()) : NaN;
  if (!(limit >= 1 && limit <= RULE_LIMIT_MAX))
    problems.push({ field: 'limit', code: 'out_of_range' });
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    rule: {
      category,
      brands,
      filters,
      minPrice,
      maxPrice,
      sort: sortRaw && isSort(sortRaw) ? sortRaw : null,
      limit,
    },
  };
}

/** What each problem code says, under its field (core-api's `ruleCheck` codes and the form's). */
export const RULE_PROBLEM_TEXT: Record<string, string> = {
  required: 'Choose the category the collection draws from.',
  unknown: 'This category is archived or gone: choose a live one.',
  too_many: `At most ${RULE_MAX_BRANDS} brands, separated by commas, each up to ${MAX_TEXT} characters.`,
  invalid_value: 'This value is not one the category or Search takes.',
  not_a_facet: 'The category no longer filters by this: untick its values.',
  invalid_count: `Choose 1 to ${RULE_MAX_VALUES} values of up to ${MAX_TEXT} characters.`,
  range: 'The highest price must be above the lowest.',
  out_of_range: 'A number of products within the limits the catalogue settings allow.',
  limits_conflict:
    'The smart collection limits in the catalogue settings conflict: ask an admin to fix them.',
};

/** A field's own words where its code's say the wrong thing (`too_many` is brands' otherwise). */
const FIELD_PROBLEM_TEXT: Record<string, string> = {
  'filters:too_many': `At most ${RULE_MAX_VALUES} values across all the filters together.`,
};

const textOf = (field: string, code: string): string | undefined =>
  FIELD_PROBLEM_TEXT[`${field}:${code}`] ??
  (Object.hasOwn(RULE_PROBLEM_TEXT, code) ? RULE_PROBLEM_TEXT[code] : undefined);

const FIELD = /^(?:category|brands|filters|minPrice|maxPrice|sort|limit|f\.[a-z][a-z0-9_]{0,39})$/;
const MAX_PROBLEMS = 30;

/** Problems as a URL carries them: `field:code`, comma-joined; unknown shapes left out. */
export const encodeProblems = (problems: readonly RuleProblem[]): string =>
  problems
    .filter((p) => FIELD.test(p.field) && textOf(p.field, p.code))
    .slice(0, MAX_PROBLEMS)
    .map((p) => `${p.field}:${p.code}`)
    .join(',');

/** A URL's problems as text by field, the first per field; anything not ours is ignored. */
export function problemTexts(raw: string | undefined): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const entry of (raw ?? '').split(',').slice(0, MAX_PROBLEMS)) {
    const at = entry.lastIndexOf(':');
    const field = entry.slice(0, at);
    const code = entry.slice(at + 1);
    const text = at > 0 && FIELD.test(field) ? textOf(field, code) : undefined;
    if (text && !texts[field]) texts[field] = text;
  }
  return texts;
}

/** core-api's 422 RULE_INVALID problems (`details.problems`), or none in another error. */
export function apiProblems(error: unknown): RuleProblem[] {
  const problems = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details?.problems;
  if (!Array.isArray(problems)) return [];
  return problems.flatMap((p: unknown) => {
    const { field, code } = (p ?? {}) as { field?: unknown; code?: unknown };
    return typeof field === 'string' && typeof code === 'string' ? [{ field, code }] : [];
  });
}
