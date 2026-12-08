// Buyers' RFQs (rfqs.md §3, §4), one state at a time, newest first; each opens on its own page.
// In the admin's look (TF-UI-40): the head with the state's count, the RFQs in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { NameOrId } from '../../../../components/person';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { TabLinks } from '../../../../components/tab-links';
import { isRfqStatus, RFQ_VIEWS, rfqRow, type RfqStatus } from '../../../../lib/rfqs';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';

export const metadata: Metadata = { title: 'RFQs' };

// core-api filters by state and caps the list, so each state is its own tab (and request).
const TABS = RFQ_VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  href: `/queues/rfqs?status=${view.key}`,
}));

const EMPTY: Record<RfqStatus, string> = {
  open: 'Buyers post RFQs for bulk quantities; sellers approved for a line’s category bid on them.',
  ordering: 'An RFQ is here while the buyer’s checkout at the accepted bids waits for payment.',
  ordered: 'Ordered RFQs became marketplace orders at the accepted bids’ prices.',
  cancelled: 'The buyer or Ops cancelled these while they were open.',
  expired: 'RFQs expire when bidding closes without an order.',
};

export default async function RfqsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isRfqStatus(raw) ? raw : 'open';
  const res = await coreApi(staff.token).GET('/admin/rfqs', { params: { query: { status } } });
  if (!res.data) throw new Error(`rfqs: HTTP ${res.response.status}`);
  // core-api sends them newest first.
  const rows = res.data.rfqs.map(rfqRow);
  // Customers by name where the viewer may read names (FI-15); it never rejects.
  const names = await peopleNames(
    staff,
    rows.map((r) => r.customerId),
  );
  const caption = `RFQs: ${rows.length}`;
  return (
    <Page>
      <OpsHead
        title="RFQs"
        lede="Buyers’ requests for bulk quantities and the sellers’ bids on them. The buyer accepts one bid per line and pays an ordinary checkout at those prices."
        counts={[
          {
            key: status,
            value: rows.length,
            label: RFQ_VIEWS.find((v) => v.key === status)?.label,
          },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard toolbar={<TabLinks label="RFQs by state" tabs={TABS} current={status} />}>
        {rows.length === 0 ? (
          <EmptyState title="Nothing here" body={EMPTY[status]} />
        ) : (
          <TableScroll label={caption}>
            <table>
              <caption>{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">RFQ</th>
                  <th scope="col">Site</th>
                  <th scope="col" data-align="end">
                    Lines
                  </th>
                  <th scope="col" data-align="end">
                    Bids
                  </th>
                  <th scope="col">Wanted by</th>
                  <th scope="col">Bids close</th>
                  <th scope="col">State</th>
                  <th scope="col">Customer</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/queues/rfqs/${r.id}`} className={ROW_LINK}>
                        <code className={CODE}>{r.id}</code>
                      </Link>
                    </td>
                    <td>{r.place}</td>
                    <td data-align="end">{r.lines}</td>
                    <td data-align="end">{r.bids}</td>
                    <td className="whitespace-nowrap">{r.wantedBy}</td>
                    <td className="whitespace-nowrap">{r.closesAt}</td>
                    <td>
                      <Badge tone={r.tone}>{r.statusLabel}</Badge>
                    </td>
                    <td>
                      <NameOrId id={r.customerId} name={names.get(r.customerId)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
