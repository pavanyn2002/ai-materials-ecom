'use server';
// Finance on one hold (ops-finance.md §3, payments-ledger.md §4.1): refund it, in one step when no
// one disputes it (`payments:hold:refund`) or to a second approver when disputed
// (`finance:hold:refund_disputed`, F1); mark it disputed, or (Finance only) clear one dispute by
// its reference. The refund carries the Idempotency-Key the form was rendered with, so a double
// submit refunds once. A promoted order's refund also returns the platform's contribution on the
// refunded part (promotions.md §5, P5): it goes back to the platform, never to the customer.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { textOf } from '../../../../../lib/dispatch';
import { isDisputeRef, isIdempotencyKey } from '../../../../../lib/finance';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { paiseFromRupees } from '../../../../../lib/money';
import { paiseOrZero } from '../../../../../lib/pricing';
import { can, payments, requireStaff } from '../../../../../lib/server';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

function holdOf(form: FormData) {
  const holdId = text(form, 'holdId');
  if (!isId('hold', holdId)) redirect('/finance/holds');
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(`/finance/holds/${holdId}`, params));
  return { holdId, back };
}

export async function refundHold(form: FormData) {
  const { holdId, back } = holdOf(form);
  const key = text(form, 'idempotencyKey');
  if (!isIdempotencyKey(key)) return back({ error: 'form' });
  const amountPaise = paiseFromRupees(text(form, 'amount'));
  if (!amountPaise) return back({ error: 'refund_amount' });
  // Empty or 0: none of the platform's contribution goes back with this refund.
  const contribution = text(form, 'contribution');
  const contributionPaise = contribution ? paiseOrZero(contribution) : '0';
  if (contributionPaise === null) return back({ error: 'refund_contribution' });
  const reason = textOf(text(form, 'reason'), 3, 200);
  if (!reason) return back({ error: 'reason' });
  const staff = await requireStaff();
  const api = payments(staff.token);
  // Which permission applies depends on the hold as it is now, not as the form showed it.
  const hold = await api.GET('/v1/holds/{holdId}', { params: { path: { holdId } } });
  if (!hold.data) return back({ error: errorCode(hold.error) });
  const permission = hold.data.disputed ? 'finance:hold:refund_disputed' : 'payments:hold:refund';
  if (!can(staff, permission)) return back({ error: 'finance_forbidden' });
  const { data, error } = await api.POST('/v1/holds/{holdId}/refund', {
    params: { path: { holdId }, header: { 'idempotency-key': key } },
    body: { amountPaise, reason, ...(contributionPaise !== '0' ? { contributionPaise } : {}) },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: data.status === 'awaiting_approval' ? 'refund_awaiting' : 'refund_requested' });
}

/** Raising a dispute is Support's and Finance's; clearing one is Finance's alone (R1-52). */
async function staffWith(
  permission: 'payments:hold:dispute' | 'finance:hold:clear_dispute',
  back: (params: { error: string }) => never,
) {
  const staff = await requireStaff();
  if (!can(staff, permission)) return back({ error: 'finance_forbidden' });
  return payments(staff.token);
}

export async function disputeHold(form: FormData) {
  const { holdId, back } = holdOf(form);
  const disputeRef = text(form, 'disputeRef');
  if (!isDisputeRef(disputeRef)) return back({ error: 'dispute_ref' });
  const api = await staffWith('payments:hold:dispute', back);
  const { error } = await api.POST('/v1/holds/{holdId}/dispute', {
    params: { path: { holdId } },
    body: { disputeRef },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'hold_disputed' });
}

/** Clears one dispute by its reference; others on the hold, whoever raised them, stay. */
export async function clearDispute(form: FormData) {
  const { holdId, back } = holdOf(form);
  const disputeRef = text(form, 'disputeRef');
  if (!isDisputeRef(disputeRef)) return back({ error: 'dispute_ref' });
  const api = await staffWith('finance:hold:clear_dispute', back);
  const { error } = await api.DELETE('/v1/holds/{holdId}/dispute', {
    params: { path: { holdId } },
    body: { disputeRef },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'dispute_cleared' });
}
