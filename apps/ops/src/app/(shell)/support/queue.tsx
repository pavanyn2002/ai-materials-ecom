'use client';
import Link from 'next/link';
import { Facts, ROW_LINK } from '../../../components/ds';
import { Badge, EmptyState, SlaBadge, buttonLink, type Column } from '../../../components/kit';
import { NameOrId } from '../../../components/person';
import { WorkQueue, type QueueView } from '../../../components/work-queue';
import type { CsvColumn } from '../../../lib/csv';
import { CHANNELS, DESK_VIEWS, KINDS, STATUSES, TEAMS, type TicketRow } from '../../../lib/support';

const Deadline = ({ row }: { row: TicketRow }) =>
  row.sla ? <SlaBadge state={row.sla.state} due={row.sla.label} /> : <span>None</span>;

const Customer = ({ row }: { row: TicketRow }) =>
  row.customerId ? <NameOrId id={row.customerId} name={row.customerName} /> : <>Unknown caller</>;

const Status = ({ row }: { row: TicketRow }) => (
  <Badge tone={STATUSES[row.status].tone}>{STATUSES[row.status].label}</Badge>
);

const columns: Column<TicketRow>[] = [
  { key: 'deadline', header: 'Deadline', render: (row) => <Deadline row={row} />, width: '12rem' },
  { key: 'kind', header: 'Kind', render: (row) => KINDS[row.kind], width: '7rem' },
  {
    key: 'subject',
    header: 'Subject',
    render: (row) => (
      <Link href={`/support/${row.id}`} className={ROW_LINK}>
        {row.subject}
      </Link>
    ),
  },
  {
    key: 'team',
    header: 'Team',
    render: (row) => `${TEAMS[row.team]} · L${row.level}`,
    width: '8rem',
  },
  { key: 'customer', header: 'Customer', render: (row) => <Customer row={row} /> },
  { key: 'status', header: 'Status', render: (row) => <Status row={row} />, width: '11rem' },
];

const csv: CsvColumn<TicketRow>[] = [
  { header: 'Ticket', value: (row) => row.id },
  { header: 'Kind', value: (row) => KINDS[row.kind] },
  { header: 'Subject', value: (row) => row.subject },
  { header: 'Status', value: (row) => STATUSES[row.status].label },
  { header: 'Deadline', value: (row) => row.sla?.label ?? '' },
  { header: 'Breached', value: (row) => (row.breached ? 'yes' : 'no') },
  { header: 'Team', value: (row) => TEAMS[row.team] },
  { header: 'Level', value: (row) => row.level },
  { header: 'Customer', value: (row) => row.customerId },
  { header: 'Assignee', value: (row) => row.assigneeId },
  { header: 'Channel', value: (row) => CHANNELS[row.channel] },
  { header: 'Opened', value: (row) => row.createdAt },
];

const views: QueueView<TicketRow>[] = DESK_VIEWS;

function Preview({ row }: { row: TicketRow }) {
  const assigned = row.mine ? ' · assigned to you' : row.assigneeId ? '' : ' · unassigned';
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'subject', label: 'Subject', value: row.subject },
          { key: 'deadline', label: 'Deadline', value: <Deadline row={row} /> },
          { key: 'kind', label: 'Kind', value: KINDS[row.kind] },
          { key: 'status', label: 'Status', value: <Status row={row} /> },
          {
            key: 'team',
            label: 'Team',
            value: `${TEAMS[row.team]}, level ${row.level}${assigned}`,
          },
          { key: 'channel', label: 'Channel', value: CHANNELS[row.channel] },
          { key: 'customer', label: 'Customer', value: <Customer row={row} /> },
        ]}
      />
      <div data-ds className="flex flex-wrap gap-2">
        <Link href={`/support/${row.id}`} className={buttonLink('primary')}>
          Open ticket
        </Link>
      </div>
    </>
  );
}

export function SupportQueue({ rows }: { rows: TicketRow[] }) {
  return (
    <WorkQueue
      title="Support tickets"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={
        <EmptyState
          title="Nothing in this view"
          body="Tickets arrive from customers on the web, or log one from a call, message or email."
        />
      }
      preview={(row) => <Preview row={row} />}
    />
  );
}
