'use client';
// The vendors and sellers work queue (R1-41): one row per party, its facts in the preview and the
// way to its record.
import Link from 'next/link';
import { CODE, Facts, ROW_LINK } from '../../../../components/ds';
import { Badge, EmptyState, buttonLink, type Column } from '../../../../components/kit';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import { PARTY_VIEWS, type PartyRow } from '../../../../lib/network';

const columns: Column<PartyRow>[] = [
  {
    key: 'status',
    header: 'State',
    render: (row) => <Badge tone={row.tone}>{row.statusLabel}</Badge>,
    width: '9rem',
  },
  {
    key: 'name',
    header: 'Legal name',
    render: (row) => (
      <>
        <Link href={`/queues/network/${row.orgId}`} className={ROW_LINK}>
          {row.name}
        </Link>
        {row.invited && (
          <>
            {' '}
            <Badge tone="info">{row.invited}</Badge>
          </>
        )}
      </>
    ),
  },
  { key: 'kind', header: 'Kind', render: (row) => row.kind, width: '7rem' },
  { key: 'gst', header: 'GSTIN', render: (row) => <code className={CODE}>{row.gst}</code> },
  { key: 'place', header: 'Registered in', render: (row) => row.place },
  { key: 'waiting', header: 'Age', render: (row) => row.waiting, align: 'end', width: '5rem' },
];

const views: QueueView<PartyRow>[] = PARTY_VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  matches: (row: PartyRow) => row.status === view.key,
}));

function Preview({ row }: { row: PartyRow }) {
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          {
            key: 'state',
            label: 'State',
            value: <Badge tone={row.tone}>{row.statusLabel}</Badge>,
          },
          { key: 'name', label: 'Legal name', value: row.name },
          { key: 'kind', label: 'Kind', value: row.kind },
          ...(row.invited
            ? [
                {
                  key: 'invited',
                  label: 'Invitation',
                  value: <Badge tone="info">{row.invited}</Badge>,
                },
              ]
            : []),
          { key: 'pan', label: 'PAN', value: <code className={CODE}>{row.pan}</code> },
          { key: 'gst', label: 'GSTIN', value: <code className={CODE}>{row.gst}</code> },
          { key: 'place', label: 'Registered in', value: row.place },
          { key: 'org', label: 'Organisation', value: <code className={CODE}>{row.orgId}</code> },
        ]}
      />
      <div data-ds>
        <Link href={`/queues/network/${row.orgId}`} className={buttonLink('primary')}>
          Open party
        </Link>
      </div>
    </>
  );
}

export function NetworkQueue({ rows, filtered }: { rows: PartyRow[]; filtered: boolean }) {
  return (
    <WorkQueue
      title="Vendors and sellers"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.orgId}
      views={views}
      empty={
        <EmptyState
          title="Nothing in this view"
          body={
            filtered
              ? 'No party matches the filter in this view. Clear the filter or choose another view.'
              : 'Applications appear here when a vendor or seller submits for review.'
          }
        />
      }
      preview={(row) => <Preview row={row} />}
    />
  );
}
