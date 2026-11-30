// Spec groups (docs/design/alternatives.md §2, A1, A3): the attributes Ops name on a category make
// two of its products interchangeable; each variant keeps the values of those attributes as one key,
// so its alternatives are one indexed read. Recomputed whenever a product, a variant or the
// category's interchangeable attributes change.
import type { Tx } from '@platform/outbox';
import { inArray } from 'drizzle-orm';
import { ancestry, type Attributes } from './rules';
import { catalogueProducts, catalogueVariants } from './schema';
import type { Category, Tree } from './store';

/**
 * The nearest category, itself first, that names interchangeable attributes (A3), with only the
 * keys it still has as attributes: one removed later is ignored (§4).
 */
export function specDefiner(
  tree: Tree,
  categoryId: string,
): Pick<Category, 'id' | 'specKeys'> | null {
  if (!tree.byId.has(categoryId)) return null;
  const definer = ancestry(tree.byId, categoryId)
    .reverse()
    .find((c) => c.specKeys.length > 0);
  if (!definer) return null;
  const specKeys = liveSpecKeys(tree, definer);
  return specKeys.length > 0 ? { id: definer.id, specKeys } : null;
}

/** A category's spec keys that are still attributes it has, its own or inherited. */
export function liveSpecKeys(tree: Tree, category: Pick<Category, 'id' | 'specKeys'>): string[] {
  const keys = new Set(tree.effective(category.id).attributes.map((a) => a.key));
  return category.specKeys.filter((k) => keys.has(k));
}

/** A variant's group: its definer and the values of its keys; null when a value is missing. */
export function specGroupOf(
  definer: Pick<Category, 'id' | 'specKeys'> | null,
  product: Attributes,
  variant: Attributes,
): string | null {
  if (!definer) return null;
  const parts: string[] = [];
  for (const key of [...definer.specKeys].sort()) {
    const value = variant[key] ?? product[key];
    if (value === undefined || value === null || value === '') return null;
    const canonical = Array.isArray(value) ? [...value].sort() : value;
    parts.push(`${key}=${JSON.stringify(canonical)}`);
  }
  return `${definer.id}|${parts.join('&')}`;
}

/** Every category at and below `id`. */
export function subtreeIds(tree: Tree, id: string): string[] {
  return [id, ...tree.childrenOf(id).flatMap((child) => subtreeIds(tree, child.id))];
}

/** Recomputes the spec group of every variant of these products, in the caller's transaction. */
export async function regroup(tx: Tx, tree: Tree, productIds: readonly string[]): Promise<void> {
  if (productIds.length === 0) return;
  const products = await tx
    .select({
      id: catalogueProducts.id,
      categoryId: catalogueProducts.categoryId,
      attributes: catalogueProducts.attributes,
    })
    .from(catalogueProducts)
    .where(inArray(catalogueProducts.id, [...productIds]));
  const variants = await tx
    .select({
      id: catalogueVariants.id,
      productId: catalogueVariants.productId,
      attributes: catalogueVariants.attributes,
      specGroup: catalogueVariants.specGroup,
    })
    .from(catalogueVariants)
    .where(inArray(catalogueVariants.productId, [...productIds]));
  const byId = new Map(products.map((p) => [p.id, p]));
  const changes = new Map<string | null, string[]>();
  for (const v of variants) {
    const product = byId.get(v.productId);
    if (!product) continue;
    const group = specGroupOf(
      specDefiner(tree, product.categoryId),
      product.attributes,
      v.attributes,
    );
    if (group === v.specGroup) continue;
    changes.set(group, [...(changes.get(group) ?? []), v.id]);
  }
  for (const [group, ids] of changes) {
    await tx
      .update(catalogueVariants)
      .set({ specGroup: group })
      .where(inArray(catalogueVariants.id, ids));
  }
}
