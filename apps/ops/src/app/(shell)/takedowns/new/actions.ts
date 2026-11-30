'use server';
// Recording a takedown order (intermediary-takedowns.md §4): read here, then created in core-api as
// the staff member, which checks the permission, the ids and the receipt again and audits it.
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { parseNewTakedown } from '../../../../lib/takedowns';

export async function recordTakedown(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'takedowns:manage')) redirect(withQuery('/takedowns', { error: 'forbidden' }));
  const parsed = parseNewTakedown(form);
  if (!parsed.ok) redirect(withQuery('/takedowns/new', { error: parsed.error }));
  const { data, error } = await coreApi(staff.token).POST('/admin/takedowns', {
    body: parsed.value,
  });
  if (!data) redirect(withQuery('/takedowns/new', { error: errorCode(error) }));
  redirect(withQuery(`/takedowns/${data.order.id}`, { notice: 'takedown_recorded' }));
}
