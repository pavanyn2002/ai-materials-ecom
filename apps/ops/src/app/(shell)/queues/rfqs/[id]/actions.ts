'use server';
// Ops cancel an open RFQ (rfqs.md §3, §4): checks commerce:manage, calls core-api as the staff
// member (which refuses an RFQ that is not open, RFQ_NOT_OPEN, and audits the move) and comes
// back to the RFQ with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { RFQ_ID } from '../../../../../lib/rfqs';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(`${withQuery(`/queues/rfqs/${id}`, params)}${anchor}`);

export async function cancelRfq(form: FormData) {
  const id = String(form.get('rfqId') ?? '').trim();
  if (!RFQ_ID.test(id)) redirect('/queues/rfqs');
  const staff = await requireStaff();
  if (!can(staff, 'commerce:manage')) back(id, { error: 'forbidden' }, '#cancel');
  const { error } = await coreApi(staff.token).POST('/admin/rfqs/{id}/cancel', {
    params: { path: { id } },
  });
  if (error) back(id, { error: errorCode(error) }, '#cancel');
  back(id, { notice: 'rfq_cancelled' });
}
