'use client';
// The category requests work queue (seller-hub.md §3): one row per request, its facts in the
// preview and one form per decision its state allows.
import Link from 'next/link';
import { DecisionStep, Facts, Muted, ROW_LINK, STEP_FORM } from '../../../../../components/ds';
import { Badge, Button, EmptyState, TextArea, type Column } from '../../../../../components/kit';
import { WorkQueue, type QueueView } from '../../../../../components/work-queue';
import {
  allowedCategoryDecisions,
  CATEGORY_DECISION,
  CATEGORY_VIEWS,
  type CategoryRow,
} from '../../../../../lib/seller-categories';
import { decideCategory } from './actions';

const sellerLink = (row: CategoryRow) => (
  <Link href={`/queues/network/${row.orgId}`} className={ROW_LINK}>
    {row.seller}
  </Link>
);

const columns: Column<CategoryRow>[] = [
  {
    key: 'status',
    header: 'State',
    render: (row) => <Badge tone={row.tone}>{row.statusLabel}</Badge>,
    width: '8rem',
  },
  { key: 'seller', header: 'Seller', render: sellerLink },
  { key: 'category', header: 'Category', render: (row) => row.category },
  { key: 'waiting', header: 'Age', render: (row) => row.waiting, align: 'end', width: '5rem' },
];

const views: QueueView<CategoryRow>[] = CATEGORY_VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  matches: (row: CategoryRow) => row.status === view.key,
}));

/** One form per decision the state allows, each with its own note for the record. */
function Decide({ row }: { row: CategoryRow }) {
  const decisions = allowedCategoryDecisions(row.status);
  if (decisions.length === 0) {
    return <Muted data-ds>Nothing to decide: the seller asks again if it wants.</Muted>;
  }
  return (
    <div data-ds className="flex flex-col gap-4">
      {decisions.map((decision) => {
        const id = `category-${decision}-note`;
        return (
          <DecisionStep
            key={decision}
            id={`${id}-title`}
            title={CATEGORY_DECISION[decision].label}
            hint={CATEGORY_DECISION[decision].hint}
          >
            <form action={decideCategory} className={STEP_FORM}>
              <input type="hidden" name="orgId" value={row.orgId} />
              <input type="hidden" name="categoryId" value={row.categoryId} />
              <input type="hidden" name="decision" value={decision} />
              <TextArea
                label="Note for the seller and the record"
                name="note"
                required
                minLength={3}
                maxLength={1000}
                rows={3}
                fieldClassName="w-full"
              />
              <Button type="submit" variant={decision === 'approve' ? 'primary' : 'secondary'}>
                {CATEGORY_DECISION[decision].label}
              </Button>
            </form>
          </DecisionStep>
        );
      })}
    </div>
  );
}

function Preview({ row, canManage }: { row: CategoryRow; canManage: boolean }) {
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
          {
            key: 'seller',
            label: 'Seller',
            value: (
              <>
                {sellerLink(row)} ({row.party})
              </>
            ),
          },
          { key: 'category', label: 'Category', value: row.category },
          { key: 'note', label: 'The seller’s note', value: row.note ?? '—' },
          { key: 'ours', label: 'Our last note', value: row.decisionNote ?? '—' },
          { key: 'asked', label: 'Asked', value: `${row.waiting} ago` },
        ]}
      />
      {canManage ? (
        <Decide key={row.id} row={row} />
      ) : (
        <Muted data-ds>Your role can see this request but not decide on it.</Muted>
      )}
    </>
  );
}

export function CategoryQueue({
  rows,
  canManage,
  filtered,
}: {
  rows: CategoryRow[];
  canManage: boolean;
  filtered: boolean;
}) {
  return (
    <WorkQueue
      title="Category requests"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      empty={
        <EmptyState
          title="Nothing in this view"
          body={
            filtered
              ? 'This seller has no request in this view. Clear the filter or choose another view.'
              : 'Requests appear here when a seller asks to sell in a category from Seller Hub.'
          }
        />
      }
      preview={(row) => <Preview row={row} canManage={canManage} />}
    />
  );
}
