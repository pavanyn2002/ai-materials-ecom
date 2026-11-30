'use server';
// Ops void a warranty (warranties.md W5; ops-projects-catalogue.md, FS-05): `aftersales:manage`
// is checked first, then core-api as the staff member, which refuses a warranty already void and
// audits the reason. Back to the warranty with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { readVoid, WARRANTY_ID, warrantyHref } from '../../../../../lib/warranty';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

export async function voidWarranty(form: FormData) {
  const id = String(form.get('warrantyId') ?? '');
  if (!WARRANTY_ID.test(id)) redirect('/aftersales');
  const go = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(warrantyHref(id), params));
  const staff = await requireStaff();
  if (!can(staff, 'aftersales:manage')) return go({ error: 'aftersales_forbidden' });
  const read = readVoid(form);
  if (!read.ok) return go({ error: read.error });
  const { error } = await coreApi(staff.token).POST('/admin/warranties/{id}/void', {
    params: { path: { id } },
    body: read.body,
  });
  if (error) return go({ error: errorCode(error) });
  go({ notice: 'warranty_voided' });
}
