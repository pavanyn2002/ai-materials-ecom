'use client';
// The manual entries' work queue: by state, each entry's facts, lines and the way to decide it.
// In the admin's look (TF-UI-40): the preview's facts and links on Ops' blocks.
import Link from 'next/link';
import { CODE, Facts, ROW_LINK } from '../../../../components/ds';
import { Badge, EmptyState, type Column, type Tone } from '../../../../components/kit';
import { EntryLines, type EntryLineView } from '../../../../components/entry-lines';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';

export interface EntryRow {
  id: string;
  kind: string;
  status: string;
  description: string;
  amount: string;
  createdBy: string;
  created: string;
  decidedBy: string | null;
  decisionNote: string | null;
  entryId: string | null;
  reversesEntryId: string | null;
  lines: EntryLineView[];
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for approval', tone: 'warning' },
  approved: { label: 'Approved and posted', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};
const statusOf = (status: string) => STATUS[status] ?? { label: status, tone: 'neutral' as Tone };

const columns: Column<EntryRow>[] = [
  {
    key: 'status',
    header: 'State',
    render: (row) => <Badge tone={statusOf(row.status).tone}>{statusOf(row.status).label}</Badge>,
    width: '13rem',
  },
  { key: 'kind', header: 'Kind', render: (row) => <strong>{row.kind}</strong> },
  { key: 'description', header: 'Description', render: (row) => row.description },
  { key: 'created', header: 'Proposed', render: (row) => row.created, width: '11rem' },
  { key: 'amount', header: 'Amount', render: (row) => row.amount, align: 'end', width: '9rem' },
];

const csv: CsvColumn<EntryRow>[] = [
  { header: 'Manual entry', value: (row) => row.id },
  { header: 'Kind', value: (row) => row.kind },
  { header: 'State', value: (row) => statusOf(row.status).label },
  { header: 'Description', value: (row) => row.description },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Proposed by', value: (row) => row.createdBy },
  { header: 'Proposed', value: (row) => row.created },
  { header: 'Decided by', value: (row) => row.decidedBy },
  { header: 'Decision note', value: (row) => row.decisionNote },
  { header: 'Journal entry', value: (row) => row.entryId },
];

const views: QueueView<EntryRow>[] = [
  { key: 'pending', label: 'Waiting for approval', matches: (row) => row.status === 'pending' },
  { key: 'approved', label: 'Approved', matches: (row) => row.status === 'approved' },
  { key: 'rejected', label: 'Rejected', matches: (row) => row.status === 'rejected' },
  { key: 'all', label: 'All', matches: () => true },
];

const code = (value: string) => <code className={CODE}>{value}</code>;

function Preview({ row }: { row: EntryRow }) {
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'state', label: 'State', value: statusOf(row.status).label },
          { key: 'kind', label: 'Kind', value: row.kind },
          { key: 'description', label: 'Description', value: row.description },
          {
            key: 'by',
            label: 'Proposed by',
            value: (
              <>
                {code(row.createdBy)}, {row.created}
              </>
            ),
          },
          ...(row.reversesEntryId
            ? [{ key: 'reverses', label: 'Reverses', value: code(row.reversesEntryId) }]
            : []),
          ...(row.decidedBy
            ? [{ key: 'decided', label: 'Decided by', value: code(row.decidedBy) }]
            : []),
          ...(row.decisionNote ? [{ key: 'note', label: 'Note', value: row.decisionNote }] : []),
          ...(row.entryId
            ? [{ key: 'entry', label: 'Journal entry', value: code(row.entryId) }]
            : []),
        ]}
      />
      {row.lines.length > 0 && <EntryLines lines={row.lines} caption={`Lines of ${row.id}`} />}
      {row.status === 'pending' && (
        <p data-ds className="text-sm">
          <Link href="/finance/approvals" className={ROW_LINK}>
            Decide it in Approvals
          </Link>
        </p>
      )}
    </>
  );
}

export function EntriesQueue({ rows }: { rows: EntryRow[] }) {
  return (
    <WorkQueue
      title="Manual entries"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={<EmptyState title="No entries here" body="Try another view, or propose one below." />}
      preview={(row) => <Preview row={row} />}
    />
  );
}
