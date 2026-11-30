// The variants a BOQ row may be (docs/design/boq.md §5.2): sellable variants of active products
// whose title, brand or category name has one of the row's words, with the facts converting its
// quantity needs (B4): a box's or roll's coverage and its unit, a paint pack's litres.
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { ancestry, type AttributeDef } from './rules';
import { catalogueProducts, catalogueVariants } from './schema';
import type { Store, Tree } from './store';

/** §5.2: at most this many candidates for a row. */
export const BOQ_CANDIDATE_LIMIT = 200;

export interface BoqCandidate {
  variantId: string;
  sku: string;
  productId: string;
  productSlug: string;
  title: string;
  brand: string;
  categoryNames: string[];
  attributes: Record<string, unknown>;
  attributeUnits: Record<string, string>;
  coverage: { per: string; unit: 'sqft' | 'sqm'; container: 'box' | 'roll' } | null;
  packLitres: string | null;
}

const isLive = (tree: Tree, id: string) =>
  ancestry(tree.byId, id).every((node) => node.status === 'active');
const subtree = (tree: Tree, id: string): string[] => [
  id,
  ...tree.childrenOf(id).flatMap((child) => subtree(tree, child.id)),
];
const areaUnit = (unit: string | undefined) =>
  unit === 'sqft' ? 'sqft' : unit === 'sqm' || unit === 'm2' ? 'sqm' : null;
const decimal = (value: unknown) =>
  typeof value === 'number' || typeof value === 'string' ? String(value) : null;

/** The litres in one pack: a `pack_size` in litres, else the declared net quantity. */
function litresOf(
  defs: readonly AttributeDef[],
  attributes: Record<string, unknown>,
  net: { quantity: string | null; unit: string | null },
): string | null {
  const pack = defs.find((d) => d.key === 'pack_size');
  if (pack?.unit === 'l' && decimal(attributes['pack_size']))
    return decimal(attributes['pack_size']);
  if (net.quantity === null) return null;
  if (net.unit === 'l') return net.quantity;
  // shortcut: millilitres as litres to 3 decimals, enough for any tin sold.
  if (net.unit === 'ml') return (Number(net.quantity) / 1000).toFixed(3);
  return null;
}

/** How many of the words `text` contains, as an integer SQL expression. */
const hits = (words: readonly string[], text: (pattern: string) => SQL) =>
  sql.join(
    words.map((w) => sql`(${text(`%${w}%`)})::int`),
    sql` + `,
  );

export function createBoqCandidates(store: Store) {
  /** Sellable variants (active, of an active product in a live category) by `where`, in order. */
  async function read(
    where: SQL | undefined,
    tree: Tree,
    limit: number,
    order: SQL[] = [],
  ): Promise<BoqCandidate[]> {
    const live = [...tree.byId.keys()].filter((id) => isLive(tree, id));
    if (live.length === 0) return [];
    const rows = await store.db
      .select({ variant: catalogueVariants, product: catalogueProducts })
      .from(catalogueVariants)
      .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
      .where(
        and(
          eq(catalogueVariants.status, 'active'),
          eq(catalogueProducts.status, 'active'),
          inArray(catalogueProducts.categoryId, live),
          where,
        ),
      )
      .orderBy(
        ...order,
        asc(catalogueProducts.title),
        asc(catalogueProducts.id),
        asc(catalogueVariants.position),
      )
      .limit(limit);
    return rows.map(({ variant, product }) => {
      const defs = tree.effective(product.categoryId).attributes;
      const attributes = { ...product.attributes, ...variant.attributes } as Record<
        string,
        unknown
      >;
      const coverageDef = defs.find(
        (d) => d.key === 'coverage_per_box' || d.key === 'coverage_per_roll',
      );
      const per = coverageDef ? decimal(attributes[coverageDef.key]) : null;
      const unit = areaUnit(coverageDef?.unit);
      return {
        variantId: variant.id,
        sku: variant.sku,
        productId: product.id,
        productSlug: product.slug,
        title: product.title,
        brand: product.brand,
        categoryNames: ancestry(tree.byId, product.categoryId).map((c) => c.name),
        attributes,
        attributeUnits: Object.fromEntries(defs.flatMap((d) => (d.unit ? [[d.key, d.unit]] : []))),
        coverage:
          coverageDef && per && unit
            ? {
                per,
                unit,
                container:
                  coverageDef.key === 'coverage_per_roll' ? ('roll' as const) : ('box' as const),
              }
            : null,
        packLitres: litresOf(defs, attributes, {
          quantity: variant.netQuantity,
          unit: variant.netQuantityUnit,
        }),
      };
    });
  }

  /**
   * §5.2: the variants with most of the words in their title or brand first, then in their
   * attributes; a category named by a word only adds its products after those. Ranked before the
   * limit, so a big category cannot crowd out the variant meant.
   */
  function candidatesOf(words: readonly string[], tree: Tree): Promise<BoqCandidate[]> {
    const categoryIds = [...tree.byId.values()]
      .filter((c) => words.some((w) => c.name.toLowerCase().includes(w)))
      .flatMap((c) => subtree(tree, c.id));
    const named = hits(
      words,
      (p) => sql`${catalogueProducts.title} ilike ${p} or ${catalogueProducts.brand} ilike ${p}`,
    );
    const described = hits(
      words,
      (p) =>
        sql`${catalogueProducts.attributes}::text ilike ${p} or ${catalogueVariants.attributes}::text ilike ${p}`,
    );
    return read(
      or(
        ...words.flatMap((w) => [
          ilike(catalogueProducts.title, `%${w}%`),
          ilike(catalogueProducts.brand, `%${w}%`),
        ]),
        ...(categoryIds.length > 0 ? [inArray(catalogueProducts.categoryId, categoryIds)] : []),
      ),
      tree,
      BOQ_CANDIDATE_LIMIT,
      [desc(named), desc(described)],
    );
  }

  return {
    /**
     * §5.2: each row's candidates, for many rows at once: the tree read once, a word set asked
     * once. Words are lower-case letters (the caller's), so they carry no LIKE wildcards.
     */
    async boqCandidates(wordSets: readonly (readonly string[])[]): Promise<BoqCandidate[][]> {
      const safeSets = wordSets.map((words) => words.filter((w) => /^\p{L}+$/u.test(w)));
      if (safeSets.every((s) => s.length === 0)) return safeSets.map(() => []);
      const tree = await store.tree();
      const asked = new Map<string, Promise<BoqCandidate[]>>();
      return Promise.all(
        safeSets.map((words) => {
          if (words.length === 0) return [];
          const key = [...words].sort().join(' ');
          if (!asked.has(key)) asked.set(key, candidatesOf(words, tree));
          return asked.get(key)!;
        }),
      );
    },

    /** These variants with the same facts, the sellable ones only. */
    async boqVariants(ids: readonly string[]): Promise<BoqCandidate[]> {
      if (ids.length === 0) return [];
      return read(inArray(catalogueVariants.id, [...ids]), await store.tree(), ids.length);
    },
  };
}
