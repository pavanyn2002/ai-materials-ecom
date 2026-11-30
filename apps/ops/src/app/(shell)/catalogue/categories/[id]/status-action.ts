'use server';
// Ops activate or archive a category (catalogue.md §3; ops-projects-catalogue.md, FS-05).
// `catalogue:manage` is checked first; core-api refuses archiving a category that still holds
// active products or categories, and audits the move. Back to the category with a notice or the
// refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const CATEGORY_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;

export async function setCategoryStatus(form: FormData) {
  const id = String(form.get('categoryId') ?? '');
  if (!CATEGORY_ID.test(id)) redirect('/catalogue/categories');
  const status = form.get('status');
  const go = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(`/catalogue/categories/${id}`, params));
  if (status !== 'active' && status !== 'archived') return go({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return go({ error: 'catalogue_forbidden' });
  const { error } = await coreApi(staff.token).POST('/admin/catalogue/categories/{id}/status', {
    params: { path: { id } },
    body: { status },
  });
  if (error) return go({ error: errorCode(error) });
  go({ notice: status === 'active' ? 'category_activated' : 'category_archived' });
}
