// Compare (docs/design/storefront.md SF5, §9 Q2): up to four variants of one leaf category, side by
// side on the category's attributes. The tray lives in the browser (localStorage); the compare
// page reads its items from its own URL, so a comparison can be shared. Pure, so tested alone.
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopCompare } from '../../i18n/messages/lib-shop-compare';
import type { Product, Variant } from './catalogue';
import { netQuantityText, SLUG, valueText } from './values';

export const MAX_COMPARE = 4;
export const COMPARE_KEY = 'brand_compare';
/** Told to this tab's buttons when the tray changes (other tabs hear `storage`). */
export const COMPARE_EVENT = 'brand-compare-changed';
const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;

export interface CompareItem {
  slug: string;
  sku: string;
}

export interface CompareState {
  /** The leaf category's slug the tray holds, or null when it is empty. */
  category: string | null;
  items: CompareItem[];
}

export const EMPTY: CompareState = { category: null, items: [] };

const valid = (item: Partial<CompareItem>): item is CompareItem =>
  typeof item.slug === 'string' &&
  typeof item.sku === 'string' &&
  item.slug.length <= 120 &&
  SLUG.test(item.slug) &&
  SKU.test(item.sku);

const same = (a: CompareItem, b: CompareItem) => a.slug === b.slug && a.sku === b.sku;

/** `slug~SKU`, as the compare page's URL carries an item. */
export const itemToken = (item: CompareItem) => `${item.slug}~${item.sku}`;

/** The items a URL names: well-formed ones, each once, the first four. */
export function parseItems(value: string | undefined): CompareItem[] {
  const items: CompareItem[] = [];
  for (const token of (value ?? '').split(',')) {
    const [slug, sku] = token.trim().split('~');
    const item = { slug, sku };
    if (valid(item) && !items.some((i) => same(i, item))) items.push(item);
    if (items.length === MAX_COMPARE) break;
  }
  return items;
}

/** The compare page for these items. */
export const compareHref = (items: readonly CompareItem[]) =>
  items.length === 0 ? '/compare' : `/compare?items=${items.map(itemToken).join(',')}`;

export type AddResult =
  { ok: true; state: CompareState } | { ok: false; reason: 'full' | 'other_category' | 'already' };

/** SF5: adds a variant of `category`, refusing a fifth, a second category or a repeat. */
export function addToCompare(state: CompareState, item: CompareItem, category: string): AddResult {
  if (state.items.some((i) => same(i, item))) return { ok: false, reason: 'already' };
  if (state.items.length > 0 && state.category !== category) {
    return { ok: false, reason: 'other_category' };
  }
  if (state.items.length >= MAX_COMPARE) return { ok: false, reason: 'full' };
  return { ok: true, state: { category, items: [...state.items, item] } };
}

/** Removes a variant; an empty tray holds no category. */
export function removeFromCompare(state: CompareState, item: CompareItem): CompareState {
  const items = state.items.filter((i) => !same(i, item));
  return { category: items.length > 0 ? state.category : null, items };
}

/** Starts again with just this variant (the answer to "other category"). */
export const startWith = (item: CompareItem, category: string): CompareState => ({
  category,
  items: [item],
});

/** The tray as the browser kept it; anything unexpected is an empty tray. */
export function decodeState(raw: string | null): CompareState {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<CompareState> | null;
    if (!value || typeof value.category !== 'string' || !Array.isArray(value.items)) return EMPTY;
    if (!SLUG.test(value.category)) return EMPTY;
    const items = value.items.filter(valid).slice(0, MAX_COMPARE);
    return items.length > 0 ? { category: value.category, items } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export const encodeState = (state: CompareState) => JSON.stringify(state);

/** Why the tray refused a variant, in words. */
export const addRefusal = (
  reason: Exclude<AddResult, { ok: true }>['reason'],
  locale: Locale,
): string => translator(locale, libShopCompare)(reason, { max: MAX_COMPARE });

export interface Column {
  item: CompareItem;
  product: Product;
  variant: Variant;
}

/** The leaf category a product is in: the last step of its path. */
export const leafOf = (product: Pick<Product, 'path'>) => product.path.at(-1)?.slug ?? null;

/** SF5: the columns of the first column's category, and how many others were left out. */
export function oneCategory(columns: readonly Column[]): { kept: Column[]; refused: number } {
  const leaf = columns[0] ? leafOf(columns[0].product) : null;
  const kept = columns.filter((c) => leafOf(c.product) === leaf);
  return { kept, refused: columns.length - kept.length };
}

export interface CompareRow {
  label: string;
  values: (string | null)[];
  /** Whether the columns disagree, so the row is marked. */
  differs: boolean;
}

/** The category's attributes side by side, then net quantity; rows nobody has are left out. */
export function compareRows(columns: readonly Column[], locale: Locale): CompareRow[] {
  const defs = columns[0]?.product.attributeDefs ?? [];
  const rows: CompareRow[] = defs.map((def) => ({
    label: def.label,
    values: columns.map((c) =>
      valueText(
        def,
        def.level === 'variant' ? c.variant.attributes[def.key] : c.product.attributes[def.key],
        locale,
      ),
    ),
    differs: false,
  }));
  rows.push({
    label: translator(locale, libShopCompare)('netQuantity'),
    values: columns.map((c) => netQuantityText(c.variant, locale)),
    differs: false,
  });
  return rows
    .filter((row) => row.values.some((v) => v !== null))
    .map((row) => ({ ...row, differs: new Set(row.values).size > 1 }));
}
