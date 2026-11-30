// The catalogue pages' shared reads: the category tree (paths, leaves, placements), sellers' names
// from Network (offers and proposals carry only org ids), and the products a collection names.
import type { Category, ProductSummary } from '../../../lib/catalogue';
import { can, coreApi, type Staff } from '../../../lib/server';
import type { StyleTerm } from '../../../lib/style';

export async function categoriesOf(staff: Staff): Promise<Category[]> {
  const res = await coreApi(staff.token).GET('/admin/catalogue/categories');
  if (!res.data) throw new Error(`catalogue categories: HTTP ${res.response.status}`);
  return res.data.categories;
}

/** Sellers' legal names by org id; null without network:read, and the ids show instead. */
export async function sellerNames(staff: Staff): Promise<Map<string, string> | null> {
  if (!can(staff, 'network:read')) return null;
  const res = await coreApi(staff.token)
    .GET('/admin/network/parties', { params: { query: { kind: 'seller' } } })
    .catch(() => null);
  return new Map((res?.data?.parties ?? []).map((p) => [p.orgId, p.legalName]));
}

/**
 * Each product a collection names, as the products list shows it, or undefined for one that has
 * left the catalogue: one read by id (at most 60, a collection's limit).
 */
export async function productsByIds(
  staff: Staff,
  ids: readonly string[],
): Promise<Map<string, ProductSummary>> {
  if (ids.length === 0) return new Map();
  const res = await coreApi(staff.token)
    .GET('/admin/catalogue/products', { params: { query: { id: [...ids] } } })
    .catch(() => null);
  return new Map((res?.data?.products ?? []).map((p) => [p.id, p]));
}

/** The styles and rooms (style-quiz.md ST1), every status, for pickers and the terms page. */
export async function styleTermsOf(staff: Staff): Promise<StyleTerm[]> {
  const res = await coreApi(staff.token).GET('/admin/growth/style-terms');
  if (!res.data) throw new Error(`style terms: HTTP ${res.response.status}`);
  return res.data.terms;
}
