// The promotions pages' shared read: the catalogue's categories, to choose a scope from and to name
// it by path. Only for staff who read the catalogue; null otherwise (or when the read fails), and
// the form then takes category ids typed.
import type { Category } from '../../../../lib/catalogue';
import { can, coreApi, type Staff } from '../../../../lib/server';

export async function categoriesFor(staff: Staff): Promise<Category[] | null> {
  if (!can(staff, 'catalogue:read')) return null;
  const res = await coreApi(staff.token)
    .GET('/admin/catalogue/categories')
    .catch(() => null);
  return res?.data?.categories ?? null;
}
