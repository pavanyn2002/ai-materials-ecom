// Sellers' proposals (marketplace-operations.md §3, M4): products sellers asked for because the
// catalogue lacks them, by state, oldest first.
// In the admin's look (TF-UI-40): the admin's list page, the proposals in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { TabLinks } from '../../../../components/tab-links';
import {
  categoryPaths,
  isProposalStatus,
  PROPOSAL_VIEWS,
  proposalRow,
  type ProposalRow,
  type ProposalStatus,
} from '../../../../lib/catalogue';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { categoriesOf, sellerNames } from '../data';
import { CatalogueTabs } from '../tabs';

export const metadata: Metadata = { title: 'Sellers’ proposals' };

const TABS = PROPOSAL_VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  href: `/catalogue/proposals?status=${view.key}`,
}));

const EMPTY: Record<ProposalStatus, string> = {
  open: 'Sellers propose a product from their upload report when a row matches nothing in the catalogue.',
  accepted: 'Accepted proposals each made a draft product.',
  rejected: 'Rejected proposals keep Ops’ note for the seller.',
  withdrawn: 'Sellers may withdraw a proposal while it is open.',
};

function ProposalTable({ rows, status }: { rows: ProposalRow[]; status: ProposalStatus }) {
  if (rows.length === 0) return <EmptyState title="Nothing here" body={EMPTY[status]} />;
  return (
    <TableScroll label={`Proposals: ${rows.length}`}>
      <table>
        <caption>Proposals: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Proposed product</th>
            <th scope="col">Seller</th>
            <th scope="col">Seller’s category</th>
            <th scope="col">HSN</th>
            <th scope="col">State</th>
            <th scope="col" data-align="end">
              Age
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                <Link href={`/catalogue/proposals/${p.id}`} className={ROW_LINK}>
                  {p.title}
                </Link>
                <span className={`${HINT} block`}>{p.brandModel}</span>
              </td>
              <td>{p.seller}</td>
              <td>{p.category}</td>
              <td>{p.hsn}</td>
              <td>
                <Badge tone={p.tone}>{p.statusLabel}</Badge>
              </td>
              <td data-align="end">{p.waiting}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function ProposalsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isProposalStatus(raw) ? raw : 'open';
  const [res, categories, sellers] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/proposals', { params: { query: { status } } }),
    categoriesOf(staff),
    sellerNames(staff),
  ]);
  if (!res.data) throw new Error(`catalogue proposals: HTTP ${res.response.status}`);
  const now = new Date();
  const paths = categoryPaths(categories);
  // core-api sends each status oldest first.
  const rows = res.data.proposals.map((p) => proposalRow(p, { sellers, paths }, now));
  return (
    <Page>
      <CatalogueTabs current="proposals" />
      <OpsHead
        title="Sellers’ proposals"
        lede="Products sellers asked for because the catalogue lacks them, oldest first. Accepting makes a draft product to complete and publish; the seller then lists against it."
        counts={
          status === 'open' ? [{ key: 'open', value: rows.length, label: 'open' }] : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <TabLinks label="Proposals by state" tabs={TABS} current={status} />
      <ListCard>
        <ProposalTable rows={rows} status={status} />
      </ListCard>
    </Page>
  );
}
