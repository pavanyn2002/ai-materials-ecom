'use server';
// Ops merge a duplicate product into the one kept (buyer-extras.md DL12, DL13; FG-13), from the
// duplicates list or the kept product's page. Checks the staff member may manage the catalogue and
// calls core-api as them, which merges in one transaction and audits it; back on the kept product
// with what moved, or where it was asked with the refusal.
import { redirect } from 'next/navigation';
import { PRODUCT_ID } from '../../../../lib/catalogue';
import { mergeErrorCode, outcomeQuery, productIdFrom } from '../../../../lib/buyer-extras';
import { withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export async function mergeProduct(form: FormData) {
  const keptId = String(form.get('keptId') ?? '');
  const fromProduct = form.get('from') === 'product' && PRODUCT_ID.test(keptId);
  const page = fromProduct ? `/catalogue/products/${keptId}` : '/catalogue/duplicates';
  const back = (error: string): never => redirect(`${withQuery(page, { error })}#merge`);
  const duplicateId = productIdFrom(String(form.get('duplicateId') ?? ''));
  if (!PRODUCT_ID.test(keptId) || !duplicateId) return back('merge_form');
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return back('catalogue_forbidden');
  const res = await coreApi(staff.token).POST('/admin/catalogue/products/{id}/merge', {
    params: { path: { id: keptId } },
    body: { duplicateId },
  });
  if (res.error || !res.data) return back(mergeErrorCode(res.error));
  redirect(
    withQuery(`/catalogue/products/${keptId}`, {
      notice: 'product_merged',
      merged: outcomeQuery(res.data),
    }),
  );
}
