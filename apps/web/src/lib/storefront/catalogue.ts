// What the storefront reads from Catalogue without signing in (docs/design/storefront.md §4, §6):
// the live category tree with each category's facets, a product with its variants and the
// declarations the law asks for (SF3), and a category's own list for when Search is down. Values
// are shown as Catalogue holds them, in words.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopCatalogue } from '../../i18n/messages/lib-shop-catalogue';
import type { Fetch } from '../fetch';
import { Image } from '../image';
import { isSlug, netQuantityText, valueText } from './values';

export {
  decimalText,
  isSlug,
  netQuantityText,
  optionWord,
  SLUG,
  unitWord,
  valueText,
} from './values';

/** The tree changes when Ops edit it; ten minutes old is fine for navigation. */
export const TREE_TTL_SECONDS = 600;
/** A product page's facts; five minutes, like price lists (public-site.md Q12). */
export const PRODUCT_TTL_SECONDS = 300;
/** A category's list, the fallback when Search is down. */
export const LIST_TTL_SECONDS = 60;

export type { Fetch } from '../fetch';

const AttributeType = z.enum(['text', 'number', 'boolean', 'enum', 'multi_enum']);
const AttributeDef = z.object({
  key: z.string(),
  label: z.string(),
  type: AttributeType,
  unit: z.string().optional(),
  options: z.array(z.string()).optional(),
});
export type AttributeDef = z.infer<typeof AttributeDef>;

const Category = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  slug: z.string(),
  name: z.string(),
  position: z.number(),
  facets: z.array(AttributeDef),
});
export type Category = z.infer<typeof Category>;

export { Image } from '../image';

const Variant = z.object({
  id: z.string(),
  sku: z.string(),
  attributes: z.record(z.string(), z.unknown()),
  gtin: z.string().nullable(),
  mrpPaise: z.string().nullable(),
  netQuantity: z.string().nullable(),
  netQuantityUnit: z.string().nullable(),
});
export type Variant = z.infer<typeof Variant>;

const Product = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  description: z.string(),
  path: z.array(z.object({ slug: z.string(), name: z.string() })),
  attributes: z.record(z.string(), z.unknown()),
  attributeDefs: z.array(AttributeDef.extend({ level: z.enum(['product', 'variant']) })),
  images: z.array(Image),
  variants: z.array(Variant),
  declarations: z
    .object({
      genericName: z.string().nullable(),
      manufacturerName: z.string().nullable(),
      manufacturerAddress: z.string().nullable(),
      countryOfOrigin: z.string().nullable(),
      importerName: z.string().nullable(),
      importerAddress: z.string().nullable(),
      consumerCare: z.string().nullable(),
    })
    .nullable(),
  bis: z
    .object({
      scheme: z.enum(['licence', 'registration']),
      standard: z.string().nullable(),
      number: z.string().nullable(),
      validUntil: z.string().nullable(),
    })
    .nullable(),
});
export type Product = z.infer<typeof Product>;
export type ProductDef = Product['attributeDefs'][number];

/** A product as a card: Catalogue's lists and collections answer these. */
export const Card = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  image: Image.nullable(),
  variantCount: z.number(),
});
export type CatalogueCard = z.infer<typeof Card>;

/** The live tree, or null when core-api cannot answer (pages then show what they can). */
export async function categoryTree(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<Category[] | null> {
  try {
    const res = await fetchImpl(new URL('/v1/catalogue/categories', coreApiUrl).toString(), {
      next: { tags: ['catalogue:tree'], revalidate: TREE_TTL_SECONDS },
    });
    if (!res.ok) return null;
    const parsed = z.object({ categories: z.array(Category) }).safeParse(await res.json());
    return parsed.success ? parsed.data.categories : null;
  } catch {
    return null;
  }
}

/** The product on sale with this slug, or null when there is none; core-api failing throws. */
export async function productPage(
  coreApiUrl: string,
  slug: string,
  fetchImpl: Fetch = fetch,
): Promise<Product | null> {
  if (!isSlug(slug)) return null;
  const res = await fetchImpl(new URL(`/v1/catalogue/products/${slug}`, coreApiUrl).toString(), {
    next: { tags: [`product:${slug}`], revalidate: PRODUCT_TTL_SECONDS },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`product page answered ${res.status}`);
  return Product.parse(await res.json());
}

/**
 * buyer-extras.md DL14 (FG-13): the slug a merged duplicate's page now lives at, or null when the
 * slug was not merged or core-api cannot answer (the page is then simply not found).
 */
export async function productRedirect(
  coreApiUrl: string,
  slug: string,
  fetchImpl: Fetch = fetch,
): Promise<string | null> {
  if (!isSlug(slug)) return null;
  try {
    const res = await fetchImpl(
      new URL(`/v1/catalogue/product-redirects/${slug}`, coreApiUrl).toString(),
      { next: { tags: [`product:${slug}`], revalidate: PRODUCT_TTL_SECONDS } },
    );
    if (!res.ok) return null;
    const parsed = z.object({ slug: z.string() }).safeParse(await res.json());
    return parsed.success && isSlug(parsed.data.slug) && parsed.data.slug !== slug
      ? parsed.data.slug
      : null;
  } catch {
    return null;
  }
}

/** A category's products from Catalogue itself, oldest first: the list when Search is down. */
export async function categoryList(
  coreApiUrl: string,
  slug: string,
  cursor: string | undefined,
  fetchImpl: Fetch = fetch,
): Promise<{ products: CatalogueCard[]; next: string | null } | null> {
  const url = new URL(`/v1/catalogue/categories/${slug}/products`, coreApiUrl);
  if (cursor && /^prd_[0-9A-HJKMNP-TV-Z]{26}$/.test(cursor)) url.searchParams.set('cursor', cursor);
  try {
    const res = await fetchImpl(url.toString(), {
      next: { tags: ['catalogue:lists'], revalidate: LIST_TTL_SECONDS },
    });
    if (!res.ok) return null;
    const parsed = z
      .object({ products: z.array(Card), next: z.string().nullable() })
      .safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The tree by slug and by parent, in Catalogue's order. */
export function treeIndex(categories: readonly Category[]) {
  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const children = (id: string | null) => categories.filter((c) => c.parentId === id);
  const ancestry = (category: Category): Category[] => {
    const trail: Category[] = [];
    for (
      let at: Category | undefined = category;
      at;
      at = at.parentId ? byId.get(at.parentId) : undefined
    ) {
      trail.unshift(at);
      if (trail.length > 3) break;
    }
    return trail;
  };
  return { bySlug, byId, roots: children(null), children, ancestry };
}

/** The variant asked for by SKU, else by id (an alternative's link), else the first on sale. */
export const chosenVariant = (
  product: Product,
  sku: string | undefined,
  variantId?: string,
): Variant | undefined =>
  product.variants.find((v) => v.sku === sku) ??
  (variantId ? product.variants.find((v) => v.id === variantId) : undefined) ??
  product.variants[0];

/**
 * What tells a variant apart, e.g. "Glossy · 800 x 800": the variant-level values that differ
 * between the product's variants (all of them for a product with one), else its SKU.
 */
export function variantLabel(product: Product, variant: Variant, locale: Locale): string {
  const defs = product.attributeDefs.filter((def) => def.level === 'variant');
  const text = (def: ProductDef, v: Variant) => valueText(def, v.attributes[def.key], locale);
  const differing = defs.filter(
    (def) => new Set(product.variants.map((v) => text(def, v))).size > 1,
  );
  const parts = (differing.length > 0 ? differing : defs)
    .map((def) => text(def, variant))
    .filter((t): t is string => t !== null);
  return parts.length > 0 ? parts.join(' · ') : variant.sku;
}

/** A fact of the product or the variant by key: the variant's own value wins. */
export function factOf(product: Product, variant: Variant | undefined, key: string): unknown {
  const own = variant?.attributes[key];
  return own === undefined || own === null || own === '' ? product.attributes[key] : own;
}

export interface SpecRow {
  label: string;
  value: string;
}

/** The category's attributes with this product's values, in the category's order. */
export function specRows(
  product: Product,
  variant: Variant | undefined,
  locale: Locale,
): SpecRow[] {
  return product.attributeDefs.flatMap((def) => {
    const value = valueText(
      def,
      def.level === 'variant' ? variant?.attributes[def.key] : product.attributes[def.key],
      locale,
    );
    return value === null ? [] : [{ label: def.label, value }];
  });
}

/** A country by its ISO code in words, or the code when we have no name for it. */
function countryName(code: string, locale: Locale): string {
  const key = `country_${code}`;
  return hasKey(libShopCatalogue, key) ? translator(locale, libShopCatalogue)(key) : code;
}

/**
 * SF3: the Legal Metrology declarations as Catalogue holds them, each with its legal name, and
 * the variant's MRP and net quantity. Empty when the category is not under it.
 */
export function declarationRows(
  product: Product,
  variant: Variant | undefined,
  mrpText: (paise: string) => string,
  locale: Locale,
): SpecRow[] {
  const d = product.declarations;
  if (!d) return [];
  const t = translator(locale, libShopCatalogue);
  const rows: [string, string | null][] = [
    [t('genericName'), d.genericName],
    [
      t('manufacturer'),
      [d.manufacturerName, d.manufacturerAddress].filter(Boolean).join(', ') || null,
    ],
    [t('countryOfOrigin'), d.countryOfOrigin ? countryName(d.countryOfOrigin, locale) : null],
    [t('importer'), [d.importerName, d.importerAddress].filter(Boolean).join(', ') || null],
    [t('netQuantity'), variant ? netQuantityText(variant, locale) : null],
    [t('mrp'), variant?.mrpPaise ? mrpText(variant.mrpPaise) : null],
    [t('consumerCare'), d.consumerCare],
  ];
  return rows.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}

/** SF3: the BIS standard and the licence or registration under a Quality Control Order. */
export function bisText(bis: Product['bis'], locale: Locale): string | null {
  if (!bis) return null;
  const t = translator(locale, libShopCatalogue);
  const values = { standard: bis.standard ? `${bis.standard}, ` : '', scheme: bis.scheme };
  return bis.number ? t('bisNumber', { ...values, number: bis.number }) : t('bisNoNumber', values);
}

/** A card of Catalogue's own list (the fallback when Search is down). */
export const listCard = (card: CatalogueCard, category: string | null = null) => ({
  href: `/products/${card.slug}`,
  title: card.title,
  brand: card.brand,
  category,
  image: card.image,
});
