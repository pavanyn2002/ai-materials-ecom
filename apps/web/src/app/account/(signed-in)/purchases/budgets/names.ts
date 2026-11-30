// What a business's budgets are called (docs/design/purchasing.md §10; TD-14): its sites by name
// and the catalogue's categories by name, read once a page. Server only.
import 'server-only';
import type { BudgetNames } from '../../../../../components/account/budget';
import { coreApi } from '../../../../../lib/account/session';

export async function budgetNamesFor(token: string, orgId: string) {
  const api = coreApi(token);
  const [contexts, tree] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/procurement-contexts', { params: { path: { orgId } } }),
    api.GET('/v1/catalogue/categories'),
  ]);
  const sites = contexts.data?.contexts ?? [];
  const categories = tree.data?.categories ?? [];
  const names: BudgetNames = {
    sites: new Map(sites.map((s) => [s.id, s.name])),
    categories: new Map(categories.map((c) => [c.id, c.name])),
  };
  return { names, sites, categories };
}
