import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { approvalFor, ENTRY_KIND_LABEL, namedLines } from '../../../../lib/finance';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { can, payments, requireStaff, type Staff } from '../../../../lib/server';
import { staffNames } from '../../../../lib/staff-names';
import { sumPaise } from '../../../../lib/tax';
import { ApprovalsQueue, type ApprovalRow } from './queue';

export const metadata: Metadata = { title: 'Approvals' };

const REFUND_DECIDER = 'finance:hold:refund_disputed';
const ENTRY_DECIDER = 'ledger:entry:create';

async function refundRows(staff: Staff): Promise<ApprovalRow[]> {
  if (!can(staff, 'payments:hold:read')) return [];
  const res = await payments(staff.token).GET('/v1/refunds', {
    params: { query: { status: 'awaiting_approval' } },
  });
  if (!res.data) throw new Error(`refunds: HTTP ${res.response.status}`);
  return res.data.refunds.map((refund) => ({
    id: refund.id,
    type: 'refund',
    what: 'Refund of a disputed hold',
    amount: rupees(refund.amount.amountPaise),
    detail: refund.reason,
    holdId: refund.holdId,
    requestedBy: refund.requestedBy,
    requestedAt: refund.createdAt,
    requested: moment(refund.createdAt),
    approval: approvalFor(refund.requestedBy, staff.userId, can(staff, REFUND_DECIDER)),
    lines: [],
  }));
}

async function entryRows(staff: Staff): Promise<ApprovalRow[]> {
  if (!can(staff, 'ledger:entry:read')) return [];
  const api = payments(staff.token);
  const [res, accounts] = await Promise.all([
    api.GET('/v1/ledger/manual-entries', { params: { query: { status: 'pending' } } }),
    api.GET('/v1/ledger/accounts'),
  ]);
  if (!res.data) throw new Error(`manual entries: HTTP ${res.response.status}`);
  // The chart names each line's account; without it the codes are shown.
  const chart = accounts.data?.accounts ?? [];
  return res.data.manualEntries.map((entry) => ({
    id: entry.id,
    type: 'entry',
    what: `${ENTRY_KIND_LABEL[entry.kind] ?? entry.kind} entry`,
    amount: rupees(
      sumPaise(entry.lines.map((l) => l.amountPaise).filter((p) => !p.startsWith('-'))),
    ),
    detail: entry.description,
    holdId: null,
    requestedBy: entry.createdBy,
    requestedAt: entry.createdAt,
    requested: moment(entry.createdAt),
    approval: approvalFor(entry.createdBy, staff.userId, can(staff, ENTRY_DECIDER)),
    lines: namedLines(entry.lines, chart),
  }));
}

export default async function ApprovalsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, REFUND_DECIDER) && !can(staff, ENTRY_DECIDER)) notFound();
  const query = await searchParams;
  const [refunds, entries, names] = await Promise.all([
    refundRows(staff),
    entryRows(staff),
    staffNames(staff),
  ]);
  // Oldest first: what has waited longest is at the top. Who asked, by name where known.
  const rows = [...refunds, ...entries]
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))
    .map((row) => ({ ...row, requestedByName: names.get(row.requestedBy) }));
  const mine = rows.filter((row) => row.approval === 'decide').length;
  return (
    <Page>
      <OpsHead
        title="Approvals"
        lede="Refunds of disputed holds and manual journal entries need a second Finance person: the one who asked can never approve their own. Oldest first."
        counts={[
          { key: 'mine', value: mine, label: 'for you to decide' },
          { key: 'others', value: rows.length - mine, label: 'waiting for someone else' },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ApprovalsQueue rows={rows} />
    </Page>
  );
}
