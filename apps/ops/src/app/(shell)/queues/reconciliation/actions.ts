'use server';
// Finance's reconciliation actions (ops-finance.md §3, F2): run reconciliation or import the
// aggregator's settlement report for a day, and clear a break by explaining it or writing it off
// against an approved write-off entry. Each checks its permission, calls Payments as the staff
// member (which audits it) and comes back with a notice or the refusal as a code.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { isDay } from '../../../../lib/finance';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { textOf } from '../../../../lib/dispatch';
import { can, payments, requireStaff } from '../../../../lib/server';

const PAGE = '/queues/reconciliation';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function financeApi(permission: string) {
  const staff = await requireStaff();
  if (!can(staff, permission)) return back({ error: 'finance_forbidden' });
  return payments(staff.token);
}

export async function runReconciliation(form: FormData) {
  const runDate = text(form, 'runDate');
  if (!isDay(runDate)) return back({ error: 'run_date' });
  const api = await financeApi('finance:reconciliation:run');
  const { error } = await api.POST('/v1/reconciliation/run', { body: { runDate } });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'recon_run' });
}

export async function importSettlement(form: FormData) {
  const reportDate = text(form, 'reportDate');
  if (!isDay(reportDate)) return back({ error: 'run_date' });
  const api = await financeApi('finance:settlement:import');
  const { error } = await api.POST('/v1/settlement-reports/import', { body: { reportDate } });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'settlement_imported' });
}

export async function resolveBreak(form: FormData) {
  const breakId = text(form, 'breakId');
  const action = text(form, 'action');
  if (!isId('rb', breakId)) return back({ error: 'form' });
  if (action !== 'explain' && action !== 'write_off') return back({ error: 'break_action' });
  const note = textOf(text(form, 'note'), 3, 1000);
  if (!note) return back({ error: 'resolve_note' });
  const entryId = text(form, 'entryId');
  if (action === 'write_off' && !isId('je', entryId)) return back({ error: 'write_off_entry' });
  const api = await financeApi('finance:reconciliation:resolve');
  const { error } = await api.PATCH('/v1/reconciliation/breaks/{breakId}', {
    params: { path: { breakId } },
    body: { action, note, ...(action === 'write_off' ? { entryId } : {}) },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: action === 'explain' ? 'break_explained' : 'break_written_off' });
}
