'use server';
// The second person's decision (ops-finance.md F1, payments-ledger.md §11): approve or reject a
// refund of a disputed hold, or a manual journal entry. Payments refuses the requester
// (MAKER_CHECKER) and a decided item (NOT_PENDING); the screen only offers it to others.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { textOf } from '../../../../lib/dispatch';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, payments, requireStaff } from '../../../../lib/server';

const PAGE = '/finance/approvals';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function financeApi(permission: string) {
  const staff = await requireStaff();
  if (!can(staff, permission)) return back({ error: 'finance_forbidden' });
  return payments(staff.token);
}

function refundId(form: FormData): string {
  const id = text(form, 'refundId');
  return isId('rf', id) ? id : back({ error: 'form' });
}

function entryId(form: FormData): string {
  const id = text(form, 'manualEntryId');
  return isId('mje', id) ? id : back({ error: 'form' });
}

const note = (form: FormData): string =>
  textOf(text(form, 'note'), 3, 500) ?? back({ error: 'note' });

export async function approveRefund(form: FormData) {
  const id = refundId(form);
  const api = await financeApi('finance:hold:refund_disputed');
  const { error } = await api.POST('/v1/refunds/{refundId}/approve', {
    params: { path: { refundId: id } },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'refund_approved' });
}

export async function rejectRefund(form: FormData) {
  const id = refundId(form);
  const body = { note: note(form) };
  const api = await financeApi('finance:hold:refund_disputed');
  const { error } = await api.POST('/v1/refunds/{refundId}/reject', {
    params: { path: { refundId: id } },
    body,
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'refund_rejected' });
}

export async function approveEntry(form: FormData) {
  const id = entryId(form);
  const api = await financeApi('ledger:entry:create');
  const { error } = await api.POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
    params: { path: { manualEntryId: id } },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'entry_approved' });
}

export async function rejectEntry(form: FormData) {
  const id = entryId(form);
  const body = { note: note(form) };
  const api = await financeApi('ledger:entry:create');
  const { error } = await api.POST('/v1/ledger/manual-entries/{manualEntryId}/reject', {
    params: { path: { manualEntryId: id } },
    body,
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'entry_rejected' });
}
