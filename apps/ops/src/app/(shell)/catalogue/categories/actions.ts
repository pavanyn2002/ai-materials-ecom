'use server';
// A category's interchangeable attributes (docs/design/alternatives.md §3): Ops tick the attributes
// whose equal values make two of its products stand in for each other. Checks catalogue:manage,
// reads the category fresh and PUTs it back whole with the new keys (core-api checks each is an
// attribute it has, regroups its products and audits the change), then comes back with a notice
// or the refusal as a code.
import { redirect } from 'next/navigation';
import { CATEGORY_ID } from '../../../../lib/catalogue';
import { PACKAGE_ID } from '../../../../lib/installation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { categoryAttributes, categoryBody, readSpecKeys } from '../../../../lib/spec-keys';
import { categoriesOf } from '../data';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(`/catalogue/categories/${id}`, params));

export async function saveSpecKeys(form: FormData) {
  const id = String(form.get('categoryId') ?? '').trim();
  if (!CATEGORY_ID.test(id)) redirect('/catalogue/categories');
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return back(id, { error: 'catalogue_forbidden' });
  const categories = await categoriesOf(staff);
  const category = categories.find((c) => c.id === id);
  if (!category) return back(id, { error: 'category_missing' });
  const read = readSpecKeys(form.getAll('specKey').map(String), categoryAttributes(categories, id));
  if (!read.ok) return back(id, { error: read.error });
  const { error } = await coreApi(staff.token).PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id } },
    body: categoryBody(category, read.specKeys),
  });
  if (error) {
    const code = errorCode(error);
    return back(id, { error: code === 'FORBIDDEN' ? 'catalogue_forbidden' : code });
  }
  back(id, { notice: 'category_spec_keys_saved' });
}

/**
 * The category's installation package (installation.md §2): core-api refuses one not booked as a
 * quick job; none clears it, and the category inherits its parent's.
 */
export async function saveInstallation(form: FormData) {
  const id = String(form.get('categoryId') ?? '').trim();
  if (!CATEGORY_ID.test(id)) redirect('/catalogue/categories');
  const packageId = String(form.get('packageId') ?? '').trim();
  if (packageId && !PACKAGE_ID.test(packageId)) {
    return back(id, { error: 'installation_package_unknown' });
  }
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return back(id, { error: 'catalogue_forbidden' });
  const category = (await categoriesOf(staff)).find((c) => c.id === id);
  if (!category) return back(id, { error: 'category_missing' });
  const { error } = await coreApi(staff.token).PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id } },
    body: {
      ...categoryBody(category, category.specKeys),
      installationPackageId: packageId || null,
    },
  });
  if (error) {
    const code = errorCode(error);
    return back(id, { error: code === 'FORBIDDEN' ? 'catalogue_forbidden' : code });
  }
  back(id, { notice: 'category_installation_saved' });
}
