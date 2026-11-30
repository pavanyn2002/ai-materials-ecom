'use server';
// Recording a personal-data breach (dpdp-loose-ends.md §4): read here, then created in core-api as
// the staff member, which checks the permission and the times again and audits it.
import { redirect } from 'next/navigation';
import { parseNewBreach } from '../../../../lib/breaches';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export async function recordBreach(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'privacy:breaches:manage'))
    redirect(withQuery('/breaches', { error: 'forbidden' }));
  const parsed = parseNewBreach(form);
  if (!parsed.ok) redirect(withQuery('/breaches/new', { error: parsed.error }));
  const { data, error } = await coreApi(staff.token).POST('/admin/breaches', {
    body: parsed.value,
  });
  if (!data) redirect(withQuery('/breaches/new', { error: errorCode(error) }));
  redirect(withQuery(`/breaches/${data.breach.id}`, { notice: 'breach_recorded' }));
}
