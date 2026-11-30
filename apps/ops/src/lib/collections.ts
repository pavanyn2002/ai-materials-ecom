// Collections as Ops merchandise them (catalogue.md §3, marketplace-operations.md §4, M3): states
// in words with the moves the collection state machine allows, the editor's ordered product list
// (by product id or exact SKU), the form's reading, and the list's rows. Pure: unit-tested.
import type { SelectOption, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import {
  CATEGORY_ID,
  categoryOptions,
  categoryPaths,
  isSlug,
  PRODUCT_ID,
  PRODUCT_STATUS,
  type Category,
  type ProductSummary,
} from './catalogue';
import { moment } from './orders';
import { readCollectionTags } from './style';

export type Collection =
  CoreApiPaths['/admin/catalogue/collections']['get']['responses'][200]['content']['application/json']['collections'][number];
export type CollectionStatus = Collection['status'];

/** core-api's limits: products in a collection, and the category pages it is placed on. */
export const MAX_COLLECTION_PRODUCTS = 60;
export const MAX_PLACEMENTS = 20;
const MAX_TITLE = 120;
const MAX_DESCRIPTION = 2000;
const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;

export const COLLECTION_STATUS: Record<CollectionStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Published', tone: 'success' },
  archived: { label: 'Archived', tone: 'warning' },
};

export const isCollectionStatus = (value: string): value is CollectionStatus =>
  Object.hasOwn(COLLECTION_STATUS, value);

/** The moves the collection state machine allows (core-api's `COLLECTION`). */
const COLLECTION_MOVES: Record<CollectionStatus, readonly CollectionStatus[]> = {
  draft: ['published', 'archived'],
  published: ['draft', 'archived'],
  archived: ['draft'],
};

export const collectionMoves = (status: CollectionStatus) => COLLECTION_MOVES[status];

/** A move's button and what it does; back to draft reads differently from where it starts. */
export function collectionMove(
  from: CollectionStatus,
  to: CollectionStatus,
): { label: string; hint: string } {
  switch (to) {
    case 'published':
      return {
        label: 'Publish',
        hint: 'Shows on the storefront and on the category pages it is placed on. Every product must be live.',
      };
    case 'archived':
      return { label: 'Archive', hint: 'Off the storefront and out of the editors’ way.' };
    case 'draft':
      return from === 'published'
        ? { label: 'Unpublish', hint: 'Off the storefront until published again.' }
        : { label: 'Restore as draft', hint: 'Back to a draft to change and publish again.' };
  }
}

export type ProductToken = { kind: 'id'; id: string } | { kind: 'sku'; sku: string };

/** What Ops type to name a product: its id (prd_…), or an exact SKU. Null when it is neither. */
export function productToken(raw: string): ProductToken | null {
  const value = raw.trim();
  if (/^prd_/i.test(value)) {
    const id = `prd_${value.slice(4).toUpperCase()}`;
    return PRODUCT_ID.test(id) ? { kind: 'id', id } : null;
  }
  const sku = value.toUpperCase();
  return SKU.test(sku) ? { kind: 'sku', sku } : null;
}

export const tokenValue = (token: ProductToken) => (token.kind === 'id' ? token.id : token.sku);

export type ListEdit =
  | { ok: true; list: string[] }
  | { ok: false; error: 'collection_product' | 'collection_duplicate' | 'collection_full' };

/** The list with one more product at its end: by id or SKU, once each, up to the limit. */
export function addProduct(list: readonly string[], raw: string): ListEdit {
  const token = productToken(raw);
  if (!token) return { ok: false, error: 'collection_product' };
  const value = tokenValue(token);
  if (list.includes(value)) return { ok: false, error: 'collection_duplicate' };
  if (list.length >= MAX_COLLECTION_PRODUCTS) return { ok: false, error: 'collection_full' };
  return { ok: true, list: [...list, value] };
}

/** The list with one product moved up (-1) or down (+1); unchanged at either end. */
export function moveProduct(list: readonly string[], index: number, delta: -1 | 1): string[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

export const removeProduct = (list: readonly string[], index: number): string[] =>
  list.filter((_, i) => i !== index);

export interface CollectionFields {
  slug: string;
  title: string;
  description: string;
  /** The products in order, each a product id or an exact SKU. */
  products: readonly string[];
  categoryIds: readonly string[];
  /** Its style and room codes (style-quiz.md §2), from the editor's pickers. */
  styles: readonly string[];
  rooms: readonly string[];
}

export type CollectionForm =
  | {
      ok: true;
      body: {
        slug: string;
        title: string;
        description: string;
        categoryIds: string[];
        styles: string[];
        rooms: string[];
      };
      tokens: ProductToken[];
    }
  | {
      ok: false;
      error:
        | 'slug'
        | 'collection_title'
        | 'collection_description'
        | 'collection_products'
        | 'collection_categories'
        | 'collection_styles';
    };

/** The editor's form, checked as core-api will check it; SKUs are resolved afterwards. */
export function readCollection(fields: CollectionFields): CollectionForm {
  const slug = fields.slug.trim().toLowerCase();
  if (!isSlug(slug)) return { ok: false, error: 'slug' };
  const title = fields.title.trim();
  if (title.length < 2 || title.length > MAX_TITLE) return { ok: false, error: 'collection_title' };
  const description = fields.description.trim();
  if (description.length > MAX_DESCRIPTION) return { ok: false, error: 'collection_description' };
  const tokens = fields.products.map(productToken);
  const values = tokens.map((t) => (t ? tokenValue(t) : ''));
  if (
    tokens.some((t) => t === null) ||
    new Set(values).size !== values.length ||
    tokens.length > MAX_COLLECTION_PRODUCTS
  ) {
    return { ok: false, error: 'collection_products' };
  }
  const categoryIds = [...new Set(fields.categoryIds.map((id) => id.trim()))];
  if (categoryIds.length > MAX_PLACEMENTS || !categoryIds.every((id) => CATEGORY_ID.test(id))) {
    return { ok: false, error: 'collection_categories' };
  }
  const tags = readCollectionTags(fields.styles, fields.rooms);
  if (!tags.ok) return { ok: false, error: 'collection_styles' };
  return {
    ok: true,
    body: { slug, title, description, categoryIds, ...tags.body },
    tokens: tokens.filter((t) => t !== null),
  };
}

/** The product a SKU names among search rows: only an exact match of an active variant's SKU. */
export function productForSku(
  rows: readonly Pick<ProductSummary, 'id' | 'skus'>[],
  sku: string,
): string | null {
  return rows.find((row) => row.skus.includes(sku))?.id ?? null;
}

export type Resolved =
  | { ok: true; productIds: string[] }
  | { ok: false; error: 'collection_sku' | 'collection_products' };

/** The product ids in order once each SKU is resolved; a SKU and its product's id count once. */
export function resolveTokens(
  tokens: readonly ProductToken[],
  bySku: ReadonlyMap<string, string | null>,
): Resolved {
  const productIds: string[] = [];
  for (const token of tokens) {
    const id = token.kind === 'id' ? token.id : bySku.get(token.sku);
    if (!id) return { ok: false, error: 'collection_sku' };
    if (productIds.includes(id)) return { ok: false, error: 'collection_products' };
    productIds.push(id);
  }
  return { ok: true, productIds };
}

/** A product in the editor's list: what it is, and its state (a published collection needs all live). */
export interface OrderItem {
  /** A product id, or a SKU typed in the editor and resolved on saving. */
  value: string;
  title: string;
  state: { label: string; tone: Tone } | null;
}

/** The collection's products in its order, named from the catalogue where they still are. */
export function orderItems(
  productIds: readonly string[],
  found: ReadonlyMap<string, Pick<ProductSummary, 'title' | 'status'>>,
): OrderItem[] {
  return productIds.map((id) => {
    const product = found.get(id);
    return product
      ? { value: id, title: product.title, state: PRODUCT_STATUS[product.status] }
      : { value: id, title: id, state: { label: 'Not found in the catalogue', tone: 'danger' } };
  });
}

/**
 * The category pages a collection may show on (M3): every active category, leaf or parent, by its
 * path; one already placed but archived since stays listed so saving does not drop it unseen.
 */
export function placementOptions(
  categories: readonly Category[],
  placed: readonly string[],
): SelectOption[] {
  const paths = categoryPaths(categories);
  const active = categoryOptions(categories, { leavesOnly: false });
  const gone = placed
    .filter((id) => !active.some((o) => o.value === id))
    .map((id) => ({ value: id, label: `${paths.get(id) ?? id} (archived)` }));
  return [...active, ...gone];
}

export interface CollectionRow {
  id: string;
  slug: string;
  title: string;
  status: CollectionStatus;
  statusLabel: string;
  tone: Tone;
  /** "2 products", or for a smart collection "By rule, up to 12". */
  products: string;
  /** A smart collection whose rule no longer fits the tree finds nothing (RC6). */
  stale: boolean;
  placements: string;
  updated: string;
}

export function collectionRow(c: Collection, paths: ReadonlyMap<string, string>): CollectionRow {
  const status = COLLECTION_STATUS[c.status];
  const n = c.productIds.length;
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    status: c.status,
    statusLabel: status.label,
    tone: status.tone,
    products: c.rule
      ? `By rule, up to ${c.rule.limit}`
      : `${n} ${n === 1 ? 'product' : 'products'}`,
    stale: c.ruleStale,
    placements:
      c.categoryIds.length === 0
        ? 'No category pages'
        : c.categoryIds.map((id) => paths.get(id) ?? id).join('; '),
    updated: moment(c.updatedAt),
  };
}
