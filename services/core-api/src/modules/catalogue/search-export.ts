// The search export (docs/design/search.md §4, catalogue.md §4): what the search indexer reads.
// A product is findable when it is active under live categories (search S1). Each document
// carries the product's `version`, which search uses as its external version (S2).
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { CataloguePorts, ProductService } from './products';
import { ancestry, type AttributeDef } from './rules';
import { catalogueProducts } from './schema';
import type { Product, Store, Tree, Variant } from './store';

/** The most documents one call returns, by ids or a page. */
export const EXPORT_LIMIT = 200;

export type FacetValue = string | number | boolean;

export interface SearchDocument {
  id: string;
  slug: string;
  version: number;
  title: string;
  brand: string;
  description: string;
  category: { id: string; slug: string; name: string };
  /** The category and its ancestors' ids and names, root first. */
  categoryPath: string[];
  categoryNames: string[];
  /** Values of the attributes marked `facet`, from the product and every active variant. */
  facets: Record<string, FacetValue[]>;
  skus: string[];
  image: { id: string; url: string; thumb: string | null; medium: string | null } | null;
  publishedAt: string | null;
}

export interface ExportPage {
  documents: SearchDocument[];
  /** Asked-for ids that are not findable, with the version they have now (null when unknown). */
  gone: { id: string; version: number | null }[];
  /** The last id of a full page, to pass as `after`; null at the end and for lookups by id. */
  next: string | null;
}

const isLive = (tree: Tree, id: string) =>
  tree.byId.has(id) && ancestry(tree.byId, id).every((node) => node.status === 'active');

/** Live categories at or below `rootId` (or every live category), where products may be found. */
function liveCategories(tree: Tree, rootId: string | undefined): string[] {
  const below = (id: string): string[] => [
    id,
    ...tree.childrenOf(id).flatMap((child) => below(child.id)),
  ];
  const ids = rootId ? (tree.byId.has(rootId) ? below(rootId) : []) : [...tree.byId.keys()];
  return ids.filter((id) => isLive(tree, id));
}

/** Product values first, then each active variant's, in display order; each value once. */
function facetValues(
  defs: readonly AttributeDef[],
  product: Product,
  variants: readonly Variant[],
): Record<string, FacetValue[]> {
  const out: Record<string, FacetValue[]> = {};
  for (const def of defs.filter((d) => d.facet)) {
    const sources =
      def.level === 'product' ? [product.attributes] : variants.map((v) => v.attributes);
    const values = sources.flatMap((attributes) => {
      const value = attributes[def.key];
      if (value === undefined) return [];
      return Array.isArray(value) ? value : [value];
    });
    const unique = [...new Set(values)];
    if (unique.length > 0) out[def.key] = unique;
  }
  return out;
}

export function createSearchExport(deps: {
  store: Store;
  products: ProductService;
  ports: CataloguePorts;
}) {
  const { db } = deps.store;

  async function documentsOf(rows: readonly Product[], tree: Tree): Promise<SearchDocument[]> {
    if (rows.length === 0) return [];
    const [variants, images] = await Promise.all([
      deps.products.variantsOf(rows.map((p) => p.id)),
      deps.ports.publicImages(rows.flatMap((p) => p.imageIds)),
    ]);
    return rows.map((product) => {
      const path = ancestry(tree.byId, product.categoryId);
      const leaf = path.at(-1);
      const active = variants.filter((v) => v.productId === product.id && v.status === 'active');
      const image = product.imageIds
        .map((id) => images.find((candidate) => candidate.id === id && candidate.ready))
        .find((candidate) => candidate !== undefined);
      return {
        id: product.id,
        slug: product.slug,
        version: product.version,
        title: product.title,
        brand: product.brand,
        description: product.description,
        category: { id: product.categoryId, slug: leaf?.slug ?? '', name: leaf?.name ?? '' },
        categoryPath: path.map((node) => node.id),
        categoryNames: path.map((node) => node.name),
        facets: facetValues(tree.effective(product.categoryId).attributes, product, active),
        skus: active.map((v) => v.sku),
        image: image
          ? {
              id: image.id,
              url: image.url ?? '',
              thumb: image.variants['thumb'] ?? null,
              medium: image.variants['medium'] ?? null,
            }
          : null,
        publishedAt: product.publishedAt?.toISOString() ?? null,
      };
    });
  }

  return {
    /** The asked-for products: documents for the findable ones, versions for the rest. */
    async byIds(ids: readonly string[]): Promise<ExportPage> {
      const tree = await deps.store.tree();
      const rows = ids.length
        ? await db
            .select()
            .from(catalogueProducts)
            .where(inArray(catalogueProducts.id, [...ids]))
        : [];
      const findable = rows.filter((p) => p.status === 'active' && isLive(tree, p.categoryId));
      const found = new Set(findable.map((p) => p.id));
      const versions = new Map(rows.map((p) => [p.id, p.version]));
      return {
        documents: await documentsOf(findable, tree),
        gone: [...new Set(ids)]
          .filter((id) => !found.has(id))
          .map((id) => ({ id, version: versions.get(id) ?? null })),
        next: null,
      };
    },

    /** Findable products in id order after `after`, optionally at or below one category. */
    async page(query: { after?: string; limit: number; categoryId?: string }): Promise<ExportPage> {
      const tree = await deps.store.tree();
      const categories = liveCategories(tree, query.categoryId);
      if (categories.length === 0) return { documents: [], gone: [], next: null };
      const rows = await db
        .select()
        .from(catalogueProducts)
        .where(
          and(
            eq(catalogueProducts.status, 'active'),
            inArray(catalogueProducts.categoryId, categories),
            query.after ? gt(catalogueProducts.id, query.after) : undefined,
          ),
        )
        .orderBy(asc(catalogueProducts.id))
        .limit(query.limit + 1);
      const pageRows = rows.slice(0, query.limit);
      return {
        documents: await documentsOf(pageRows, tree),
        gone: [],
        next: rows.length > query.limit ? (pageRows.at(-1)?.id ?? null) : null,
      };
    },
  };
}

export type SearchExport = ReturnType<typeof createSearchExport>;
