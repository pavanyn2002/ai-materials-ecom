// Moodboard rules (docs/design/storefront.md §2, SF6, SF7): the limits a customer's boards keep and
// the shape of a guest board's reference. Pure, so tested without a database.

/** SF6: boards a customer keeps, and things on each. */
export const MAX_BOARDS = 20;
export const MAX_ITEMS = 60;
export const MAX_NAME = 60;

/** SF7: the guest board's reference, a random UUID minted by `web` when the board was started. */
export const CLIENT_REF = /^[A-Za-z0-9-]{8,64}$/;

/** What a board item points at: a product, or one of its variants. */
export interface ItemKey {
  productId: string;
  sku: string | null;
}

/** Items name the same thing when product and variant both match. */
export const sameItem = (a: ItemKey, b: ItemKey) => a.productId === b.productId && a.sku === b.sku;

export type SkipReason = 'not_on_sale' | 'sku_unknown';

/** The product as the board keeps it, from Catalogue's public read. */
export interface BoardProduct {
  id: string;
  slug: string;
  title: string;
  brand: string;
  categoryName: string;
  /** The first ready image's thumbnail, else its original, else null. */
  imageUrl: string | null;
  skus: readonly string[];
}

/** Whether the product can be saved with this SKU; null when it can. */
export function skipReason(
  product: BoardProduct | undefined,
  sku: string | null | undefined,
): SkipReason | null {
  if (!product) return 'not_on_sale';
  if (sku && !product.skus.includes(sku)) return 'sku_unknown';
  return null;
}
