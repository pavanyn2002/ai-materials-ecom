'use client';
import Link from 'next/link';
import { CODE, Facts, ROW_LINK, SECTION_TITLE } from '../../../../components/ds';
import { Badge, Button, EmptyState, type Column } from '../../../../components/kit';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';
import { REVIEW_STATUS, REVIEW_STATUSES, stars, type ReviewRow } from '../../../../lib/reviews';
import { publishSelected } from './actions';
import { Moderation } from './moderation';

function Stars({ rating }: { rating: number }) {
  const { glyphs, label } = stars(rating);
  return (
    <span className="tracking-wider whitespace-nowrap text-warning-fg">
      <span aria-hidden="true">{glyphs}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

const columns: Column<ReviewRow>[] = [
  {
    key: 'rating',
    header: 'Rating',
    render: (row) => <Stars rating={row.rating} />,
    width: '7rem',
  },
  { key: 'excerpt', header: 'Review', render: (row) => row.excerpt },
  { key: 'reviewer', header: 'Reviewer', render: (row) => row.displayName },
  { key: 'org', header: 'Organisation', render: (row) => row.org },
  { key: 'kind', header: 'Kind', render: (row) => row.kind, width: '9rem' },
  { key: 'age', header: 'Age', render: (row) => row.age, align: 'end', width: '5rem' },
];

const csv: CsvColumn<ReviewRow>[] = [
  { header: 'Review', value: (row) => row.id },
  { header: 'State', value: (row) => REVIEW_STATUS[row.status].label },
  { header: 'Rating', value: (row) => row.rating },
  { header: 'Text', value: (row) => row.body },
  { header: 'Reviewer', value: (row) => row.displayName },
  { header: 'Organisation', value: (row) => row.org },
  { header: 'Kind', value: (row) => row.kind },
  { header: 'Subject', value: (row) => row.subjectId },
  { header: 'Age', value: (row) => row.age },
];

/** Bulk: publish the selected pending reviews, each on the version shown. */
function PublishSelected({ selected }: { selected: ReviewRow[] }) {
  const pending = selected.filter((row) => row.status === 'pending');
  return (
    <form action={publishSelected}>
      {pending.map((row) => (
        <input key={row.id} type="hidden" name="review" value={`${row.id}@${row.version}`} />
      ))}
      <Button type="submit" size="sm" disabled={pending.length === 0}>
        Publish {pending.length} selected
      </Button>
    </form>
  );
}

const views: QueueView<ReviewRow>[] = REVIEW_STATUSES.map((status) => ({
  key: status,
  label: REVIEW_STATUS[status].label,
  matches: (row: ReviewRow) => row.status === status,
}));

function Photos({ row }: { row: ReviewRow }) {
  if (row.photos.length === 0) return <>None</>;
  return (
    <ul className="flex flex-wrap gap-2">
      {row.photos.map((p, i) => {
        const name = `Photo ${i + 1} of ${row.photos.length}`;
        if (!p.mediumUrl) return <li key={p.id}>{name}: not ready</li>;
        return (
          <li key={p.id}>
            <a href={p.mediumUrl} target="_blank" rel="noopener noreferrer" className={ROW_LINK}>
              {p.thumbUrl ? (
                <img
                  src={p.thumbUrl}
                  alt={`${name}, opens full size`}
                  width={72}
                  height={72}
                  loading="lazy"
                  className="rounded-sm object-cover"
                />
              ) : (
                `${name}, open full size`
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function Preview({ row, canModerate }: { row: ReviewRow; canModerate: boolean }) {
  const status = REVIEW_STATUS[row.status];
  const subject = <code className={CODE}>{row.subjectId}</code>;
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'rating', label: 'Rating', value: <Stars rating={row.rating} /> },
          { key: 'state', label: 'State', value: <Badge tone={status.tone}>{status.label}</Badge> },
          { key: 'reviewer', label: 'Reviewer', value: row.displayName },
          { key: 'org', label: 'Organisation', value: row.org },
          {
            key: 'subject',
            label: row.kind,
            value: row.subjectHref ? (
              <Link href={row.subjectHref} className={ROW_LINK}>
                {subject}
              </Link>
            ) : (
              subject
            ),
          },
          { key: 'photos', label: 'Photos', value: <Photos row={row} /> },
          ...(row.rejectReason
            ? [
                { key: 'reason', label: 'Reason', value: row.rejectReason },
                { key: 'note', label: 'Note to the customer', value: row.rejectNote ?? '—' },
              ]
            : []),
        ]}
      />
      <div data-ds className="flex flex-col gap-1">
        <h3 className={SECTION_TITLE}>Review</h3>
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-ink">
          {row.body ?? 'No text: a rating only.'}
        </p>
      </div>
      {canModerate && <Moderation key={`${row.id}:${row.version}`} row={row} />}
    </>
  );
}

export function ReviewQueue({ rows, canModerate }: { rows: ReviewRow[]; canModerate: boolean }) {
  return (
    <WorkQueue
      title="Reviews"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      empty={
        <EmptyState
          title="Nothing in this view"
          body="Reviews appear here when a customer reviews finished work."
        />
      }
      bulk={{
        csv,
        ...(canModerate ? { actions: (selected: ReviewRow[]) => <PublishSelected selected={selected} /> } : {}), // prettier-ignore
      }}
      preview={(row) => <Preview row={row} canModerate={canModerate} />}
    />
  );
}
