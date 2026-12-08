// FG-11 (lender-financing.md §6, §8): every business's requests for an advance in one list, newest
// first, by state and by what is offered (an invoice or a milestone), fifty a page; each opens on
// its own page. Read-only with `finance:reconciliation:read`, as the per-business read below it.
import Link from 'next/link';
import { CODE, HINT, ListCard, Pager, ROW_LINK, cn } from '../../../../components/ds';
import { Badge, EmptyState, ErrorState, TableScroll } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import { TabLinks } from '../../../../components/tab-links';
import {
  KIND_LABEL,
  listHref,
  pageFor,
  REQUEST_STATE,
  requestPage,
  stateTabs,
  subjectOf,
  type AcrossFilter,
  type AcrossList,
} from '../../../../lib/invoice-discounting';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';

const KINDS = [
  { key: 'any', label: 'Invoices and milestones' },
  { key: 'order', label: `${KIND_LABEL.order}s` },
  { key: 'milestone', label: `${KIND_LABEL.milestone}s` },
] as const;

function Rows({ list, parties }: { list: AcrossList; parties: ReadonlyMap<string, string> }) {
  const label = `Requests: ${list.requests.length}${list.next ? ' (more on the next page)' : ''}`;
  return (
    <TableScroll label={label}>
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">Request</th>
            <th scope="col">Business</th>
            <th scope="col">State</th>
            <th scope="col">Asked (IST)</th>
            <th scope="col" data-align="end">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {list.requests.map((r) => {
            const state = REQUEST_STATE[r.status];
            const subject = subjectOf(r);
            return (
              <tr key={r.id} data-slot="across-request">
                <td>
                  <Link href={requestPage(r.id)} className={ROW_LINK}>
                    {r.label}
                  </Link>
                  <p className={cn(HINT, 'mt-1')}>
                    {subject.label} <code className={CODE}>{subject.id}</code>
                  </p>
                </td>
                <td>
                  <Link href={pageFor(r.orgId)} className={ROW_LINK}>
                    <NameOrId id={r.orgId} name={parties.get(r.orgId)} />
                  </Link>
                </td>
                <td>
                  <Badge tone={state.tone}>{state.text}</Badge>
                  {r.consentState !== 'standing' ? (
                    <p className={cn(HINT, 'mt-1')}>Consent {r.consentState}</p>
                  ) : null}
                </td>
                <td>{moment(r.createdAt)}</td>
                <td data-align="end">{rupees(r.amountPaise)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

export function AcrossBusinesses({
  list,
  parties,
  filter,
  paged,
}: {
  list: AcrossList | null;
  /** Businesses' legal names by org id, where the viewer may read them; else the ids show. */
  parties: ReadonlyMap<string, string>;
  filter: AcrossFilter;
  /** This is a page after the first. */
  paged: boolean;
}) {
  const kindLinks = KINDS.map((k) => ({
    key: k.key,
    label: k.label,
    href: listHref({ status: filter.status, ...(k.key === 'any' ? {} : { kind: k.key }) }),
  }));
  return (
    <ListCard id="across" title="Every business’s requests">
      <TabLinks
        label="Requests by state"
        tabs={stateTabs(filter)}
        current={filter.status ?? 'all'}
      />
      <TabLinks
        label="Requests by what is offered"
        tabs={kindLinks}
        current={filter.kind ?? 'any'}
      />
      {list === null ? (
        <ErrorState title="It did not load" body="Refresh the page in a moment." />
      ) : list.requests.length === 0 ? (
        <EmptyState title="None" body="No request is in this view." />
      ) : (
        <Rows list={list} parties={parties} />
      )}
      <Pager
        label="Request pages"
        links={[
          ...(paged ? [{ key: 'first', href: listHref(filter), label: 'Newest' }] : []),
          ...(list?.next
            ? [{ key: 'older', href: listHref(filter, list.next), label: 'Older' }]
            : []),
        ]}
      />
    </ListCard>
  );
}
