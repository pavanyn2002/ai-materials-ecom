'use server';
// Retry a failed payout (payments-ledger.md §4.3, §10): a retry sends money again, so one Finance
// person asks and a second approves (SVC-8); Payments then sends a new transfer under the
// payout's key. Payments refuses the asker as approver (MAKER_CHECKER); `vendor_payable` stayed
// intact while the payout was failed.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { textOf } from '../../../../lib/dispatch';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, payments, requireStaff } from '../../../../lib/server';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery('/finance/payouts', params));

function payoutId(form: FormData): string {
  const id = String(form.get('payoutId') ?? '').trim();
  return isId('pay', id) ? id : back({ error: 'form' });
}

async function financeApi() {
  const staff = await requireStaff();
  if (!can(staff, 'finance:payout:retry')) return back({ error: 'finance_forbidden' });
  return payments(staff.token);
}

export async function requestPayoutRetry(form: FormData) {
  const id = payoutId(form);
  const api = await financeApi();
  const { error } = await api.POST('/v1/payouts/{payoutId}/retry', {
    params: { path: { payoutId: id } },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'payout_retry_requested' });
}

export async function approvePayoutRetry(form: FormData) {
  const id = payoutId(form);
  const api = await financeApi();
  const { error } = await api.POST('/v1/payouts/{payoutId}/retry/approve', {
    params: { path: { payoutId: id } },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'payout_retried' });
}

export async function rejectPayoutRetry(form: FormData) {
  const id = payoutId(form);
  const note = textOf(String(form.get('note') ?? '').trim(), 3, 500) ?? back({ error: 'note' });
  const api = await financeApi();
  const { error } = await api.POST('/v1/payouts/{payoutId}/retry/reject', {
    params: { path: { payoutId: id } },
    body: { note },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'payout_retry_rejected' });
}
