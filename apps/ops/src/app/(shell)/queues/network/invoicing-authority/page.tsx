// Registered vendors' and sellers' written authority for the platform to issue their tax invoices on
// their behalf (TC-08, invoices-and-tax.md §1a; FG-06, seller-invoicing.md §5): which have accepted
// the version in force, which only an earlier one, which withdrew it and which none, those whose
// invoices wait first, with each one's declared turnover band and whether its B2B documents get an
// IRN. Vendors accept it in Pro, sellers in Seller Hub; Ops follow up with the rest. In the admin
// look (TF-UI-30): the businesses in a list card, its filters in the toolbar.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, ROW_LINK } from '../../../../../components/ds';
import { one, type SearchParams } from '../../../../../components/flash';
import { Button, EmptyState, Select, TableScroll } from '../../../../../components/kit';
import {
  AUTHORITY_FILTERS,
  authorityLabel,
  einvoicingLabel,
  KIND_FILTERS,
  waitingCount,
  type AuthorityKind,
  type AuthorityStatus,
} from '../../../../../lib/invoicing-authority';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

export const metadata: Metadata = { title: 'Invoicing authority' };

const STATUSES: readonly string[] = AUTHORITY_FILTERS.map((f) => f.value);
const STATUS_OPTIONS = AUTHORITY_FILTERS.map((f) => ({ value: f.value, label: f.label }));
const KINDS: readonly string[] = KIND_FILTERS.map((f) => f.value);
const KIND_OPTIONS = KIND_FILTERS.map((f) => ({ value: f.value, label: f.label }));

export default async function InvoicingAuthorityPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'network:read')) notFound();
  const query = await searchParams;
  const wanted = one(query.status);
  const status = wanted && STATUSES.includes(wanted) ? (wanted as AuthorityStatus) : undefined;
  const wantedKind = one(query.kind);
  const kind = wantedKind && KINDS.includes(wantedKind) ? (wantedKind as AuthorityKind) : undefined;
  const res = await coreApi(staff.token).GET('/admin/network/invoicing-authorities', {
    params: { query: { ...(status ? { status } : {}), ...(kind ? { kind } : {}) } },
  });
  if (!res.data) throw new Error(`invoicing authorities: HTTP ${res.response.status}`);
  const { terms, parties } = res.data;
  const inForce = terms.required
    ? terms.honourEarlier
      ? 'An earlier version still counts.'
      : 'Completions, releases and sellers’ dispatches wait until the business accepts it.'
    : 'Not required now (network.invoicing_authority.required is off).';
  return (
    <Page>
      <OpsHead
        back={{ href: '/queues/network', label: 'Vendors & sellers' }}
        title="Invoicing authority"
        lede={
          <>
            A registered vendor&apos;s or seller&apos;s own tax invoice is issued by the platform in
            its name, so its owner accepts a written authority first (vendors in Pro, sellers in
            Seller Hub). Version in force: <strong className="text-ink">{terms.version}</strong>.{' '}
            {inForce}
            {terms.graceUntil ? ` Grace until ${terms.graceUntil}.` : ''} The text and these
            switches are settings under Network › Invoicing authority.
          </>
        }
        counts={[{ key: 'waiting', value: waitingCount(parties), label: 'waiting' }]}
      />
      <ListCard
        toolbar={
          <form
            method="get"
            aria-label="Filter by authority"
            className="flex w-full flex-wrap items-end gap-3"
          >
            <Select
              label="Authority"
              name="status"
              defaultValue={status ?? ''}
              placeholder="Any"
              options={STATUS_OPTIONS}
              fieldClassName="w-full sm:w-56"
            />
            <Select
              label="Kind"
              name="kind"
              defaultValue={kind ?? ''}
              placeholder="Vendors and sellers"
              options={KIND_OPTIONS}
              fieldClassName="w-full sm:w-56"
            />
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>
        }
      >
        {parties.length === 0 ? (
          <EmptyState title="No registered businesses here." />
        ) : (
          <TableScroll label="Registered vendors and sellers and their invoicing authority">
            <table>
              <caption>
                Registered vendors and sellers and their invoicing authority, those waiting first
              </caption>
              <thead>
                <tr>
                  <th scope="col">Business</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Network status</th>
                  <th scope="col">Authority</th>
                  <th scope="col">Accepted</th>
                  <th scope="col">E-invoicing</th>
                </tr>
              </thead>
              <tbody>
                {parties.map((p) => (
                  <tr key={p.orgId}>
                    <td>
                      <Link href={`/queues/network/${p.orgId}`} className={ROW_LINK}>
                        {p.legalName}
                      </Link>
                    </td>
                    <td>{p.partyKind === 'seller' ? 'Seller' : 'Vendor'}</td>
                    <td>{p.partyStatus}</td>
                    <td>{authorityLabel(p)}</td>
                    <td>
                      {p.latest ? `${p.latest.version}, ${p.latest.acceptedAt.slice(0, 10)}` : '—'}
                    </td>
                    <td>{einvoicingLabel(p.einvoicing)}</td>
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
