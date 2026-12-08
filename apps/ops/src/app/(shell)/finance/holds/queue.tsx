'use client';
import Link from 'next/link';
import { CODE, Facts, ROW_LINK } from '../../../../components/ds';
import { Badge, EmptyState, buttonLink, type Column, type Tone } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';

export interface HoldRow {
  id: string;
  status: string;
  statusLabel: string;
  tone: Tone;
  disputed: boolean;
  disputeRef: string | null;
  customerRef: string;
  /** The customer's name where the page could read it; null: the id is shown (FI-07). */
  customerName: string | null;
  purpose: string;
  purposeRef: string;
  amount: string;
  refunded: string;
  created: string;
  autoRelease: string | null;
  autoReleaseError: string | null;
}

const columns: Column<HoldRow>[] = [
  {
    key: 'status',
    header: 'State',
    render: (row) => (
      <span className="inline-flex flex-wrap gap-1">
        <Badge tone={row.tone}>{row.statusLabel}</Badge>
        {row.disputed && (
          <>
            {' '}
            <Badge tone="danger">Disputed</Badge>
          </>
        )}
      </span>
    ),
    width: '13rem',
  },
  {
    key: 'hold',
    header: 'Hold',
    render: (row) => (
      <Link href={`/finance/holds/${row.id}`} className={ROW_LINK}>
        <code className={CODE}>{row.id}</code>
      </Link>
    ),
  },
  {
    key: 'for',
    header: 'For',
    render: (row) => (
      <>
        {row.purpose} <code className={CODE}>{row.purposeRef}</code>
      </>
    ),
  },
  {
    key: 'customer',
    header: 'Customer',
    render: (row) => <NameOrId id={row.customerRef} name={row.customerName} />,
  },
  { key: 'created', header: 'Created', render: (row) => row.created, width: '11rem' },
  { key: 'amount', header: 'Amount', render: (row) => row.amount, align: 'end', width: '9rem' },
];

const csv: CsvColumn<HoldRow>[] = [
  { header: 'Hold', value: (row) => row.id },
  { header: 'State', value: (row) => row.statusLabel },
  { header: 'Disputed', value: (row) => (row.disputed ? 'yes' : 'no') },
  { header: 'Dispute', value: (row) => row.disputeRef },
  { header: 'For', value: (row) => row.purpose },
  { header: 'Reference', value: (row) => row.purposeRef },
  { header: 'Customer', value: (row) => row.customerRef },
  { header: 'Customer name', value: (row) => row.customerName },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Refunded', value: (row) => row.refunded },
  { header: 'Created', value: (row) => row.created },
];

const byStatus = (key: string, label: string): QueueView<HoldRow> => ({
  key,
  label,
  matches: (row) => row.status === key,
});

const views: QueueView<HoldRow>[] = [
  byStatus('held', 'Held'),
  { key: 'disputed', label: 'Disputed', matches: (row) => row.disputed },
  byStatus('releasing', 'Releasing'),
  byStatus('refunding', 'Refunding'),
  byStatus('released', 'Released'),
  byStatus('refunded', 'Refunded'),
  byStatus('requested', 'Waiting for payment'),
  byStatus('void', 'Void'),
  { key: 'all', label: 'All', matches: () => true },
];

function Preview({ row }: { row: HoldRow }) {
  const disputed = row.disputed ? ` · disputed (${row.disputeRef ?? 'no reference'})` : '';
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'state', label: 'State', value: `${row.statusLabel}${disputed}` },
          { key: 'amount', label: 'Amount', value: row.amount },
          { key: 'refunded', label: 'Refunded', value: row.refunded },
          {
            key: 'for',
            label: 'For',
            value: (
              <>
                {row.purpose} <code className={CODE}>{row.purposeRef}</code>
              </>
            ),
          },
          {
            key: 'customer',
            label: 'Customer',
            value: <NameOrId id={row.customerRef} name={row.customerName} />,
          },
          ...(row.autoRelease
            ? [{ key: 'release', label: 'Releases itself', value: row.autoRelease }]
            : []),
          ...(row.autoReleaseError
            ? [{ key: 'stopped', label: 'Auto-release stopped', value: row.autoReleaseError }]
            : []),
        ]}
      />
      <div data-ds className="flex flex-wrap gap-2">
        <Link href={`/finance/holds/${row.id}`} className={buttonLink('secondary')}>
          Open hold
        </Link>
      </div>
    </>
  );
}

export function HoldsQueue({ rows }: { rows: HoldRow[] }) {
  return (
    <WorkQueue
      title="Holds"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={<EmptyState title="No holds here" body="Try another view or clear the filters." />}
      preview={(row) => <Preview row={row} />}
    />
  );
}
