// Duplicate products and their merge (docs/design/buyer-extras.md DL12–DL14; FG-13): which
// products look like duplicates, whether two may be merged, and which of the duplicate's variants
// are twins of the kept product's (the same variant-attribute values, catalogue I2). Pure.

/** A title or brand as compared: lower case, letters and digits only, single-spaced. */
export const titleKey = (text: string): string =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export interface ProductKeyFacts {
  id: string;
  categoryId: string;
  brand: string;
  title: string;
  status: string;
  mergedIntoId: string | null;
}

/** At most this many groups a read; a group lists its products oldest id first. */
export const MAX_DUPLICATE_GROUPS = 50;

/**
 * D10: products in one category with the same brand and title once keyed, two or more to a group,
 * merged ones left out. Groups are ordered by their first product's id, for a stable page.
 */
export function duplicateGroups<P extends ProductKeyFacts>(products: readonly P[]): P[][] {
  const groups = new Map<string, P[]>();
  for (const p of products) {
    if (p.mergedIntoId !== null) continue;
    const key = `${p.categoryId}|${titleKey(p.brand)}|${titleKey(p.title)}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => [...g].sort((a, b) => a.id.localeCompare(b.id)))
    .sort((a, b) => a[0]!.id.localeCompare(b[0]!.id))
    .slice(0, MAX_DUPLICATE_GROUPS);
}

export const MERGE_PROBLEMS = [
  'same_product',
  'other_category',
  'already_merged',
  'kept_archived',
] as const;
export type MergeProblem = (typeof MERGE_PROBLEMS)[number];

/** DL12: why the duplicate cannot be merged into the kept product, or null. */
export function mergeProblem(
  kept: Pick<ProductKeyFacts, 'id' | 'categoryId' | 'status' | 'mergedIntoId'>,
  duplicate: Pick<ProductKeyFacts, 'id' | 'categoryId' | 'mergedIntoId'>,
): MergeProblem | null {
  if (kept.id === duplicate.id) return 'same_product';
  if (kept.mergedIntoId !== null || duplicate.mergedIntoId !== null) return 'already_merged';
  if (kept.status === 'archived') return 'kept_archived';
  if (kept.categoryId !== duplicate.categoryId) return 'other_category';
  return null;
}

export interface VariantKeyFacts {
  id: string;
  status: string;
  attributes: Record<string, unknown>;
}

/** A variant's options on the category's variant axes, as one comparable string. */
export const variantSignature = (
  attributes: Record<string, unknown>,
  axes: readonly string[],
): string => JSON.stringify(axes.map((key) => attributes[key] ?? null));

/**
 * DL13: each of the duplicate's variants and its twin among the kept product's active variants
 * (same options on the variant axes), or null. Only an active variant has a twin: a discontinued
 * one moves as it is, as I2 asks nothing of it.
 */
export function pairTwins(
  kept: readonly VariantKeyFacts[],
  duplicate: readonly VariantKeyFacts[],
  axes: readonly string[],
): { variantId: string; twinId: string | null }[] {
  const bySignature = new Map<string, string>();
  for (const v of kept) {
    if (v.status !== 'active') continue;
    const signature = variantSignature(v.attributes, axes);
    if (!bySignature.has(signature)) bySignature.set(signature, v.id);
  }
  return duplicate.map((v) => ({
    variantId: v.id,
    twinId:
      v.status === 'active'
        ? (bySignature.get(variantSignature(v.attributes, axes)) ?? null)
        : null,
  }));
}

/** DL13: collections' product lists with the duplicate replaced by the kept product, once. */
export function replaceInList(
  ids: readonly string[],
  duplicateId: string,
  keptId: string,
): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const next = id === duplicateId ? keptId : id;
    if (!out.includes(next)) out.push(next);
  }
  return out;
}

/** DL14: at most this many merges are followed to find where a slug now lives. */
export const MAX_REDIRECT_HOPS = 5;
