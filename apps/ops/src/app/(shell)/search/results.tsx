'use client';
// One search section's matches as the kit's table (TF-UI-30): the name linked to its page, the id,
// a detail, its status and its date.
import Link from 'next/link';
import { CODE, ROW_LINK } from '../../../components/ds';
import { Badge, Table, type Column } from '../../../components/kit';
import type { ResultRow } from '../../../lib/search';

const columns: Column<ResultRow>[] = [
  {
    key: 'title',
    header: 'Name',
    render: (r) =>
      r.href ? (
        <Link href={r.href} className={ROW_LINK}>
          {r.title}
        </Link>
      ) : (
        <strong className="font-semibold">{r.title}</strong>
      ),
  },
  { key: 'id', header: 'Id', render: (r) => <code className={CODE}>{r.id}</code> },
  { key: 'detail', header: 'Detail', render: (r) => r.detail },
  { key: 'status', header: 'Status', render: (r) => <Badge>{r.status}</Badge>, width: '11rem' },
  { key: 'when', header: 'Date (IST)', render: (r) => r.when, align: 'end', width: '12rem' },
];

/** One search section's matches. */
export function ResultTable({ caption, rows }: { caption: string; rows: ResultRow[] }) {
  return (
    <Table
      caption={caption}
      columns={columns}
      rows={rows}
      getRowId={(r) => r.id}
      empty={<p className="text-sm text-ink-muted">None found.</p>}
    />
  );
}
