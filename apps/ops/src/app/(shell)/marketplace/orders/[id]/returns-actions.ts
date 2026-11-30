'use server';
// Ops' decisions on a marketplace order's returns and credits (docs/design/returns.md R2, R3, R6,
// R7, TD-11; ops-order-operations.md, FS-01): authorise or reject a return the supplier refused or
// objected to, ask a failed refund again, and credit a shortfall of goods that never arrived. Each
// needs the claims permission; core-api checks the return's state again, records who decided and
// why, and audits it. Back to the order's returns with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { readReturnDecision, readShortfall, RETURN_ID } from '../../../../../lib/order-returns';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;
const CLAIMS = 'commerce:claims:resolve';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${withQuery(`/marketplace/orders/${id}`, params)}#returns`);

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function context(form: FormData) {
  const id = text(form, 'orderId');
  if (!ORDER_ID.test(id)) redirect('/marketplace');
  const staff = await requireStaff();
  if (!can(staff, CLAIMS)) back(id, { error: 'forbidden' });
  return { id, api: coreApi(staff.token) };
}

function returnOf(form: FormData, id: string): string {
  const returnId = text(form, 'returnId');
  return RETURN_ID.test(returnId) ? returnId : back(id, { error: 'form' });
}

export async function decideReturn(form: FormData) {
  const { id, api } = await context(form);
  const returnId = returnOf(form, id);
  const read = readReturnDecision(form);
  if (!read.ok) return back(id, { error: read.error });
  const { error } = await api.POST('/admin/seller-orders/{id}/returns/{returnId}/decision', {
    params: { path: { id, returnId } },
    body: read.body,
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, {
    notice: read.body.decision === 'authorise' ? 'return_authorised' : 'return_rejected',
  });
}

export async function retryReturnRefund(form: FormData) {
  const { id, api } = await context(form);
  const returnId = returnOf(form, id);
  const { error } = await api.POST('/admin/seller-orders/{id}/returns/{returnId}/refund/retry', {
    params: { path: { id, returnId } },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'refund_retried' });
}

export async function creditShortfall(form: FormData) {
  const { id, api } = await context(form);
  // The lines that may be credited as core-api has them now; it checks them again on the write.
  const current = await api.GET('/admin/seller-orders/{id}/returns', {
    params: { path: { id } },
  });
  if (!current.data) return back(id, { error: errorCode(current.error) });
  const read = readShortfall(form, current.data.returnable);
  if (!read.ok) return back(id, { error: read.error });
  const { error } = await api.POST('/admin/seller-orders/{id}/shortfall', {
    params: { path: { id } },
    body: read.body,
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'shortfall_credited' });
}
