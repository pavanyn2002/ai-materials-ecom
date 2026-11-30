'use server';
// Propose a manual journal entry (payments-ledger.md §5 F9–F11, §11): an adjustment, a tax
// remittance, a reversal of a posted entry, or a write-off. Nothing posts until a different
// Finance person approves it in Approvals. The lines are checked here as in the form: at least
// two, each one positive debit or credit, debits equal to credits.
import { isId } from '@platform/kernel';
import { redirect } from 'next/navigation';
import { textOf } from '../../../../lib/dispatch';
import { entryLines, isEntryKind, type LineInput } from '../../../../lib/finance';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, payments, requireStaff } from '../../../../lib/server';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${withQuery('/finance/entries', params)}${params.error ? '#propose' : ''}`);

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const all = (form: FormData, name: string) => form.getAll(name).map((v) => String(v));

/** The form's line rows, in order: each field repeats once per row. */
function rowsOf(form: FormData): LineInput[] {
  const accounts = all(form, 'account');
  const parties = all(form, 'partyRef');
  const debits = all(form, 'debit');
  const credits = all(form, 'credit');
  return accounts.map((account, i) => ({
    account,
    partyRef: parties[i] ?? '',
    debit: debits[i] ?? '',
    credit: credits[i] ?? '',
  }));
}

export async function proposeEntry(form: FormData) {
  const kind = text(form, 'kind');
  if (!isEntryKind(kind)) return back({ error: 'entry_kind' });
  const description = textOf(text(form, 'description'), 5, 500);
  if (!description) return back({ error: 'entry_description' });
  const reversesEntryId = text(form, 'reversesEntryId');
  let lines: ReturnType<typeof entryLines>['lines'] = [];
  if (kind === 'reversal') {
    // Payments mirrors the reversed entry's postings itself; typed lines would be ignored.
    if (!isId('je', reversesEntryId)) return back({ error: 'entry_reverses' });
  } else {
    const check = entryLines(rowsOf(form));
    if (check.error) return back({ error: check.error });
    lines = check.lines;
  }
  const staff = await requireStaff();
  if (!can(staff, 'ledger:entry:create')) return back({ error: 'finance_forbidden' });
  const { error } = await payments(staff.token).POST('/v1/ledger/manual-entries', {
    body: { kind, description, lines, ...(kind === 'reversal' ? { reversesEntryId } : {}) },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'entry_proposed' });
}
