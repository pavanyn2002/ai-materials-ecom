// The categories page's rules (docs/design/seller-hub.md §3, S2): the live tree in reading order
// with each category's request, what an approval above it covers, and each state in words.
// Pure: unit-tested.
import type { CatalogueCategory, CategoryApprovalStatus, SellerCategoryView } from './types';

export const APPROVAL_STATUS: Record<
  CategoryApprovalStatus,
  { label: string; tone: 'safe' | 'waiting' | 'problem' | 'done' }
> = {
  requested: { label: 'Asked: with us', tone: 'waiting' },
  approved: { label: 'Approved', tone: 'safe' },
  rejected: { label: 'Not approved', tone: 'problem' },
  revoked: { label: 'Approval ended', tone: 'problem' },
  withdrawn: { label: 'Withdrawn', tone: 'done' },
};

export interface CategoryRow {
  id: string;
  name: string;
  /** 0 for a top-level category. */
  depth: number;
  request: SellerCategoryView | undefined;
  /** An approved category above this one, which already covers it. */
  coveredBy: string | null;
  /** Whether the seller may ask for it now: not asked, not approved, not covered. */
  canAsk: boolean;
  /** Whether the seller may withdraw it now: asked or approved. */
  canWithdraw: boolean;
}

/** The tree depth first, siblings in the catalogue's order, each with its request. */
export function categoryRows(
  tree: readonly CatalogueCategory[],
  requests: readonly SellerCategoryView[],
): CategoryRow[] {
  const byParent = new Map<string | null, CatalogueCategory[]>();
  for (const category of tree) {
    const siblings = byParent.get(category.parentId) ?? [];
    byParent.set(category.parentId, [...siblings, category]);
  }
  const ids = new Set(tree.map((c) => c.id));
  const requestOf = new Map(requests.map((r) => [r.categoryId, r]));
  const walk = (
    nodes: readonly CatalogueCategory[],
    depth: number,
    covered: string | null,
  ): CategoryRow[] =>
    nodes.flatMap((category) => {
      const request = requestOf.get(category.id);
      const status = request?.status;
      const open = status === 'requested' || status === 'approved';
      const row: CategoryRow = {
        id: category.id,
        name: category.name,
        depth,
        request,
        coveredBy: covered,
        canAsk: !open && covered === null,
        canWithdraw: open,
      };
      const below = covered ?? (status === 'approved' ? category.name : null);
      return [row, ...walk(byParent.get(category.id) ?? [], depth + 1, below)];
    });
  // Roots, and categories whose parent is not live, which show at the top level.
  return walk(
    tree.filter((c) => c.parentId === null || !ids.has(c.parentId)),
    0,
    null,
  );
}

/** The categories the seller may sell in now, for the template's choice: approved ones first. */
export function templateChoices(rows: readonly CategoryRow[]): CategoryRow[] {
  const sellable = rows.filter((r) => r.request?.status === 'approved' || r.coveredBy !== null);
  const others = rows.filter((r) => !sellable.includes(r));
  return [...sellable, ...others];
}
