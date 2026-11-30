'use server';
// Write a set-off off (docs/design/money-edges.md M2, §6; FG-12): what a payee still owes for a
// buyer's refund after its payout leaves the books as a loss, so one Finance person asks with a
// note and a second approves (as a payout retry, SVC-8); Payments refuses the asker as approver
// (MAKER_CHECKER). Anyone in Finance declines a request, the asker withdrawing their own included.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { textOf } from '../../../../lib/dispatch';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, payments, requireStaff } from '../../../../lib/server';
import { WRITE_OFF_PERMISSION } from '../../../../lib/set-offs';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery('/finance/set-offs', params));

function setOffId(form: FormData): string {
  const id = String(form.get('setOffId') ?? '').trim();
  return isId('sof', id) ? id : back({ error: 'form' });
}

const noteOf = (form: FormData): string =>
  textOf(String(form.get('note') ?? '').trim(), 3, 500) ?? back({ error: 'note' });

async function financeApi() {
  const staff = await requireStaff();
  if (!can(staff, WRITE_OFF_PERMISSION)) return back({ error: 'finance_forbidden' });
  return payments(staff.token);
}

export async function requestSetOffWriteOff(form: FormData) {
  const id = setOffId(form);
  const note = noteOf(form);
  const api = await financeApi();
  const { error } = await api.POST('/v1/set-offs/{setOffId}/write-off', {
    params: { path: { setOffId: id } },
    body: { note },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'set_off_write_off_requested' });
}

export async function approveSetOffWriteOff(form: FormData) {
  const id = setOffId(form);
  const api = await financeApi();
  const { error } = await api.POST('/v1/set-offs/{setOffId}/write-off/approve', {
    params: { path: { setOffId: id } },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'set_off_written_off' });
}

export async function rejectSetOffWriteOff(form: FormData) {
  const id = setOffId(form);
  const note = noteOf(form);
  const api = await financeApi();
  const { error } = await api.POST('/v1/set-offs/{setOffId}/write-off/reject', {
    params: { path: { setOffId: id } },
    body: { note },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'set_off_write_off_rejected' });
}
