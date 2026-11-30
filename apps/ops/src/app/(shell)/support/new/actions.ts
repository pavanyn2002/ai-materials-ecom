'use server';
// Logging a ticket from a call, conversation or email (support.md §4): checked here, then created
// in core-api as the staff member (which checks the links are the customer's, S2).
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { parseLogTicket, supportError } from '../../../../lib/support';

export async function logTicket(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'support:manage'))
    redirect(withQuery('/support', { error: 'support_forbidden' }));
  const parsed = parseLogTicket(form);
  if (!parsed.ok) redirect(withQuery('/support/new', { error: parsed.error }));
  const { data, error } = await coreApi(staff.token).POST('/admin/support/tickets', {
    body: parsed.value,
  });
  if (!data) redirect(withQuery('/support/new', { error: supportError(errorCode(error)) }));
  redirect(withQuery(`/support/${data.id}`, { notice: 'ticket_logged' }));
}
