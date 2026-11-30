'use server';
// Ops act on a data request that needs a person (docs/design/data-rights.md §3): retry it once
// the cause is fixed, or close it with the reason the customer reads. core-api checks the
// permission and the state again, and audits each step.
import { redirect } from 'next/navigation';
import { DATA_REQUEST_ID } from '../../../../../lib/data-requests';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(`/queues/data-requests/${id}`, params));

export async function retryDataRequest(form: FormData) {
  const id = String(form.get('requestId') ?? '').trim();
  if (!DATA_REQUEST_ID.test(id)) redirect('/queues/data-requests');
  const staff = await requireStaff();
  if (!can(staff, 'privacy:requests:manage')) back(id, { error: 'forbidden' });
  const { error } = await coreApi(staff.token).POST('/admin/data-requests/{id}/retry', {
    params: { path: { id } },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'data_request_retried' });
}

export async function rejectDataRequest(form: FormData) {
  const id = String(form.get('requestId') ?? '').trim();
  const reason = String(form.get('reason') ?? '').trim();
  if (!DATA_REQUEST_ID.test(id)) redirect('/queues/data-requests');
  if (reason.length < 5 || reason.length > 500) back(id, { error: 'data_request_reason' });
  const staff = await requireStaff();
  if (!can(staff, 'privacy:requests:manage')) back(id, { error: 'forbidden' });
  const { error } = await coreApi(staff.token).POST('/admin/data-requests/{id}/reject', {
    params: { path: { id } },
    body: { reason },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'data_request_rejected' });
}
