// Manual entries: adjustments, tax remittances, reversals and write-offs, each waiting for a second
// Finance person or decided, and the form to propose one.
// In the admin's look (TF-UI-40): the admin's page head, the work queue, the form in a card.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { ENTRY_KIND_LABEL, namedLines } from '../../../../lib/finance';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { can, payments, requireStaff } from '../../../../lib/server';
import { sumPaise } from '../../../../lib/tax';
import { ProposeForm } from './propose-form';
import { EntriesQueue, type EntryRow } from './queue';

export const metadata: Metadata = { title: 'Manual entries' };

const STATUSES = ['pending', 'approved', 'rejected'] as const;

export default async function EntriesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'ledger:entry:read')) notFound();
  const query = await searchParams;
  const api = payments(staff.token);
  // One read per state (each the newest 200), so pending entries never drop off behind decided ones.
  const [accounts, ...lists] = await Promise.all([
    api.GET('/v1/ledger/accounts'),
    ...STATUSES.map((status) =>
      api.GET('/v1/ledger/manual-entries', { params: { query: { status } } }),
    ),
  ]);
  if (!accounts.data) throw new Error(`accounts: HTTP ${accounts.response.status}`);
  const entries = lists.flatMap((res) => {
    if (!res.data) throw new Error(`manual entries: HTTP ${res.response.status}`);
    return res.data.manualEntries;
  });
  const rows: EntryRow[] = entries
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((entry) => ({
      id: entry.id,
      kind: ENTRY_KIND_LABEL[entry.kind] ?? entry.kind,
      status: entry.status,
      description: entry.description,
      amount: rupees(
        sumPaise(entry.lines.map((l) => l.amountPaise).filter((p) => !p.startsWith('-'))),
      ),
      createdBy: entry.createdBy,
      created: moment(entry.createdAt),
      decidedBy: entry.decidedBy,
      decisionNote: entry.decisionNote,
      entryId: entry.entryId,
      reversesEntryId: entry.reversesEntryId,
      lines: namedLines(entry.lines, accounts.data.accounts),
    }));
  const accountOptions = accounts.data.accounts
    .filter((account) => account.active)
    .map((account) => ({
      value: account.code,
      label: `${account.name} (${account.code})${account.partyKinds.length > 0 ? `, per ${account.partyKinds.join('/')}` : ''}`,
    }));
  const pending = rows.filter((row) => row.status === 'pending').length;
  return (
    <Page>
      <OpsHead
        title="Manual entries"
        lede="Adjustments, tax remittances, reversals and write-offs. Each needs a second Finance person to approve it before it posts; decided entries stay here for the record."
        counts={[{ key: 'pending', value: pending, label: 'waiting for approval' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <EntriesQueue rows={rows} />
      {can(staff, 'ledger:entry:create') && <ProposeForm accounts={accountOptions} />}
    </Page>
  );
}
