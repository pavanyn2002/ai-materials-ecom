'use client';
// The audit entries as a table: when, who, what, on which record, and the change folded away.
// In the admin's look (TF-UI-40): Ops' kit table and badge, the change in a small disclosure.
import { CODE, ROW_LINK } from '../../../components/ds';
import { Badge, Table, type Column } from '../../../components/kit';

interface Entry {
  id: string;
  actorType: string;
  actorId: string | null;
  action: string;
  aggregateType: string;
  aggregateId: string;
  /** Both services send it, but the generated types leave out `unknown` fields. */
  after?: unknown;
  requestId: string | null;
  createdAt: string;
}

const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Asia/Kolkata',
});

/** The change's summary: a text link that opens it in place. */
// i18n-ignore: class names
const SUMMARY = `${ROW_LINK} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`;

/** The change itself: the record after it, as JSON, wrapping within its column. */
// i18n-ignore: class names
const CHANGE =
  'mt-2 rounded-control bg-surface-sunken p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-ink';

/** People's names by user id; an id without one is shown as it is. */
type Names = Readonly<Record<string, string>>;

/** A person by name (their id on hover), else the id itself. */
function Who({ id, names }: { id: string; names: Names }) {
  const name = Object.hasOwn(names, id) ? names[id] : undefined;
  return name ? <span title={id}>{name}</span> : <code className={CODE}>{id}</code>;
}

/** Records whose id is a person's user id. */
const PERSON_RECORDS = new Set(['staff', 'user']);

const columnsFor = (names: Names): Column<Entry>[] => [
  {
    key: 'when',
    header: 'When (IST)',
    render: (e) => <time dateTime={e.createdAt}>{when.format(new Date(e.createdAt))}</time>,
    width: '13rem',
  },
  {
    key: 'actor',
    header: 'Actor',
    render: (e) => (
      <>
        <Badge>{e.actorType}</Badge>{' '}
        {e.actorId ? <Who id={e.actorId} names={names} /> : <code className={CODE}>—</code>}
      </>
    ),
  },
  { key: 'action', header: 'Action', render: (e) => <strong>{e.action}</strong> },
  {
    key: 'record',
    header: 'Record',
    render: (e) => (
      <>
        {e.aggregateType}{' '}
        {PERSON_RECORDS.has(e.aggregateType) ? (
          <Who id={e.aggregateId} names={names} />
        ) : (
          <code className={CODE}>{e.aggregateId}</code>
        )}
      </>
    ),
  },
  {
    key: 'change',
    header: 'Change',
    render: (e) =>
      e.after == null ? (
        '—'
      ) : (
        <details>
          <summary className={SUMMARY}>View</summary>
          <pre className={CHANGE}>{JSON.stringify(e.after, null, 2)}</pre>
        </details>
      ),
    width: '16rem',
  },
];

export function AuditTable({ entries, names = {} }: { entries: Entry[]; names?: Names }) {
  return (
    <Table
      caption="Audit entries"
      columns={columnsFor(names)}
      rows={entries}
      getRowId={(e) => e.id}
    />
  );
}
