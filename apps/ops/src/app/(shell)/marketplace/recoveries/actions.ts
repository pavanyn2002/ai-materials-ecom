'use server';
// Ops close a payment recovery in review (marketplace-orders.md §11, plan TD-07), saying what
// was done. Checks the staff member's permission, calls core-api as them (which checks the case's
// state and the order's city, records who closed it and audits it) and comes back to the list
// with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { noteOf } from '../../../../lib/network';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/marketplace/recoveries';
const ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;
const KINDS = ['stock_short', 'payment_unmatched'] as const;
const MAX_NOTE = 500;

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

export async function closeRecovery(form: FormData) {
  const id = text(form, 'orderId');
  const kind = KINDS.find((k) => k === text(form, 'kind'));
  if (!ORDER_ID.test(id) || !kind) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'commerce:manage')) return back({ error: 'forbidden' });
  const note = noteOf(text(form, 'note'), MAX_NOTE);
  if (!note) return back({ error: 'reason' });
  const { error } = await coreApi(staff.token).POST('/admin/seller-orders/{id}/recovery/close', {
    params: { path: { id } },
    body: { kind, note },
  });
  if (error) return back({ error: errorCode(error) });
  return back({ notice: 'recovery_closed' });
}
