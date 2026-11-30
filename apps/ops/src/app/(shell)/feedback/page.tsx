// Feedback at the final release (docs/design/two-way-feedback.md §4): the latest ratings vendors
// gave customers (for Ops and matching only, never shown to the customer or publicly) and both
// sides' ratings of us, with each side's average (the platform score KPI's source). In the
// admin's look (TF-UI-30): the head, the two views as tabs, the ratings in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../components/ds';
import { one, type SearchParams } from '../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../components/kit';
import { TabLinks } from '../../../components/tab-links';
import {
  feedbackView,
  jobHref,
  KIND_LABEL,
  ratingText,
  ratingTone,
  SIDE_LABEL,
  TAGS,
  type FeedbackList,
  type OpsCustomerRating,
  type OpsPlatformRating,
} from '../../../lib/feedback';
import { moment } from '../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../lib/server';

export const metadata: Metadata = { title: 'Feedback' };

const TABS = [
  { key: 'customers', label: 'Vendors on customers', href: '/feedback' },
  { key: 'platform', label: 'Ratings of us', href: '/feedback?view=platform' },
] as const;

/** A second, quieter line in a cell. */
// i18n-ignore: class names
const NOTE = 'text-ink-muted mt-0.5 text-xs';

function Job({ kind, id }: { kind: OpsCustomerRating['subjectKind']; id: string }) {
  const href = jobHref(kind, id);
  return (
    <>
      {KIND_LABEL[kind]}{' '}
      {href ? (
        <Link href={href} className={ROW_LINK}>
          <code className={CODE}>{id}</code>
        </Link>
      ) : (
        <code className={CODE}>{id}</code>
      )}
    </>
  );
}

function CustomerRatings({ rows, lowRating }: { rows: OpsCustomerRating[]; lowRating: number }) {
  if (rows.length === 0) {
    return <EmptyState title="No ratings yet" body="Vendors rate customers at each release." />;
  }
  return (
    <TableScroll label={`Ratings of customers: ${rows.length}`}>
      <table>
        <caption className="sr-only">Ratings of customers: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Rating</th>
            <th scope="col">Customer</th>
            <th scope="col">Vendor</th>
            <th scope="col">Job</th>
            <th scope="col">What fits, and words</th>
            <th scope="col">Given</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <Badge tone={ratingTone(r.rating, lowRating)}>{ratingText(r.rating)}</Badge>
              </td>
              <td>
                <code className={CODE}>{r.customerId}</code>
              </td>
              <td>{r.orgName ?? <code className={CODE}>{r.vendorOrgId}</code>}</td>
              <td>
                <Job kind={r.subjectKind} id={r.subjectId} />
              </td>
              <td>
                {r.tags.map((t) => TAGS[t].label).join(', ') || '—'}
                {r.comment ? <p className={NOTE}>“{r.comment}”</p> : null}
              </td>
              <td className="whitespace-nowrap">{moment(r.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function PlatformRatings({
  rows,
  summary,
  lowRating,
}: {
  rows: OpsPlatformRating[];
  summary: FeedbackList['summary'];
  /** F6's low rating in force, as core-api answers it. */
  lowRating: number;
}) {
  return (
    <>
      {summary ? (
        <p
          data-slot="rating-averages"
          className="flex flex-wrap gap-x-6 gap-y-1 border-b border-border px-5 py-3 text-sm text-ink-muted"
        >
          {(['customer', 'vendor'] as const).map((side) => (
            <span key={side}>
              {SIDE_LABEL[side]}s:{' '}
              <strong className="text-base font-semibold text-ink tabular-nums">
                {summary[side].average === null ? '—' : summary[side].average}
              </strong>{' '}
              of 5 from {summary[side].count}
            </span>
          ))}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title="No ratings yet" body="Both sides rate us at each release." />
      ) : (
        <TableScroll label={`Ratings of us: ${rows.length}`}>
          <table>
            <caption className="sr-only">Ratings of us: {rows.length}</caption>
            <thead>
              <tr>
                <th scope="col">Rating</th>
                <th scope="col">Side</th>
                <th scope="col">Job</th>
                <th scope="col">Words</th>
                <th scope="col">Given</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Badge tone={ratingTone(r.rating, lowRating)}>{ratingText(r.rating)}</Badge>
                  </td>
                  <td>
                    {SIDE_LABEL[r.side]}
                    {r.orgName ? <p className={NOTE}>{r.orgName}</p> : null}
                  </td>
                  <td>
                    <Job kind={r.subjectKind} id={r.subjectId} />
                  </td>
                  <td>{r.comment ?? '—'}</td>
                  <td className="whitespace-nowrap">{moment(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </>
  );
}

export default async function FeedbackPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'feedback:read')) notFound();
  const view = feedbackView(one((await searchParams).view));
  const res = await coreApi(staff.token).GET('/admin/feedback', {
    params: { query: { view } },
  });
  if (!res.data) throw new Error(`feedback: HTTP ${res.response.status}`);
  return (
    <Page>
      <OpsHead
        title="Feedback"
        lede="Given once per side at each final release. What vendors say about a customer is for us only: it orders matching for that customer and informs support, and is never shown to the customer or published."
      />
      <TabLinks label="Feedback" tabs={TABS} current={view} />
      <ListCard>
        {view === 'customers' ? (
          <CustomerRatings rows={res.data.customers} lowRating={res.data.lowRating} />
        ) : (
          <PlatformRatings
            rows={res.data.platform}
            summary={res.data.summary}
            lowRating={res.data.lowRating}
          />
        )}
      </ListCard>
    </Page>
  );
}
