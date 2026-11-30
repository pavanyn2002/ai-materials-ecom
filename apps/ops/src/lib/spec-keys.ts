// A category's interchangeable attributes (docs/design/alternatives.md §2, §3, A3): the attributes
// it has (its ancestors' from the top, then its own), the editor's reading of the ticked ones, the
// whole category as core-api's PUT takes it back, and the keys in words. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import { categoryPaths, type Category } from './catalogue';

/** core-api's limit on a category's spec keys. */
export const MAX_SPEC_KEYS = 8;
/** The tree is at most three levels (catalogue.md I6); the bound guards a broken one. */
const MAX_DEPTH = 6;

export interface CategoryAttribute {
  key: string;
  label: string;
  unit: string | null;
  level: 'product' | 'variant';
  /** The ancestor it is inherited from, by name; null for the category's own. */
  from: string | null;
}

/** The category and its ancestors, the top first; empty for an id the tree lacks. */
function lineage(categories: readonly Category[], id: string): Category[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const chain: Category[] = [];
  let current = byId.get(id);
  for (let depth = 0; current && depth < MAX_DEPTH; depth += 1) {
    chain.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return chain;
}

/** Every attribute the category has: inherited ones from the top down, then its own. */
export function categoryAttributes(
  categories: readonly Category[],
  id: string,
): CategoryAttribute[] {
  return lineage(categories, id).flatMap((c) =>
    c.attributes.map((a) => ({
      key: a.key,
      label: a.label,
      unit: a.unit ?? null,
      level: a.level,
      from: c.id === id ? null : c.name,
    })),
  );
}

export type SpecKeysForm =
  | { ok: true; specKeys: string[] }
  | { ok: false; error: 'spec_keys_unknown' | 'spec_keys_too_many' };

/**
 * The ticked attributes: each one the category has, once, at most 8, in the category's order.
 * None ticked is valid: the category then offers no alternatives (A3).
 */
export function readSpecKeys(
  values: readonly string[],
  available: readonly Pick<CategoryAttribute, 'key'>[],
): SpecKeysForm {
  const chosen = new Set(values.map((v) => v.trim()).filter(Boolean));
  const keys = available.map((a) => a.key);
  if ([...chosen].some((k) => !keys.includes(k))) return { ok: false, error: 'spec_keys_unknown' };
  if (chosen.size > MAX_SPEC_KEYS) return { ok: false, error: 'spec_keys_too_many' };
  return { ok: true, specKeys: keys.filter((k) => chosen.has(k)) };
}

/** The category as its PUT takes it: every field as it is (a PUT replaces them), new spec keys. */
export function categoryBody(category: Category, specKeys: readonly string[]) {
  return {
    slug: category.slug,
    name: category.name,
    position: category.position,
    attributes: category.attributes,
    legalMetrology: category.legalMetrology,
    bisScheme: category.bisScheme,
    bisStandard: category.bisStandard,
    specKeys: [...specKeys],
  };
}

/** "Size, finish and grade", by their labels; a key no longer an attribute shows as itself. */
export function specKeysText(
  specKeys: readonly string[],
  attributes: readonly Pick<CategoryAttribute, 'key' | 'label'>[],
): string {
  if (specKeys.length === 0) return 'None set: no alternatives are offered';
  const labels = specKeys.map((k) => attributes.find((a) => a.key === k)?.label ?? k);
  return labels.length === 1
    ? labels[0]!
    : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)!}`;
}

/** An attribute's words beside its checkbox: "in mm · from Tiles · set per variant". */
export function attributeNote(a: CategoryAttribute): string {
  return [
    a.unit ? `in ${a.unit}` : null,
    a.from ? `from ${a.from}` : null,
    a.level === 'variant' ? 'set per variant' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export interface CategoryRow {
  id: string;
  path: string;
  slug: string;
  statusLabel: string;
  tone: Tone;
  attributes: number;
  interchangeable: string;
  hasSpecKeys: boolean;
}

/** The categories list's rows, in path order. */
export function categoryRows(categories: readonly Category[]): CategoryRow[] {
  const paths = categoryPaths(categories);
  return categories
    .map((c) => {
      const attributes = categoryAttributes(categories, c.id);
      return {
        id: c.id,
        path: paths.get(c.id) ?? c.name,
        slug: c.slug,
        statusLabel: c.status === 'active' ? 'Active' : 'Archived',
        tone: (c.status === 'active' ? 'success' : 'neutral') as Tone,
        attributes: attributes.length,
        interchangeable: specKeysText(c.specKeys, attributes),
        hasSpecKeys: c.specKeys.length > 0,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}
