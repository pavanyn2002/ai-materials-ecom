// The vendors and sellers queue (R1-41) in the admin's look (TF-UI-30): its head with the
// ways to category requests, brand claims and invoicing authority, a filter bar, and the queue.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, Select, buttonLink } from '../../../../components/kit';
import { isPartyKind, KIND_LABEL, PARTY_VIEWS, partyRow } from '../../../../lib/network';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { NetworkQueue } from './queue';

export const metadata: Metadata = { title: 'Vendors & sellers' };

const KIND_OPTIONS = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }));

export default async function NetworkPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'network:read')) notFound();
  const query = await searchParams;
  const rawKind = one(query.kind) ?? '';
  const kind = isPartyKind(rawKind) ? rawKind : undefined;
  const typed = (one(query.q) ?? '').trim().slice(0, 100);
  // core-api takes a name part, GSTIN or PAN of 2 characters or more.
  const q = typed.length >= 2 ? typed : undefined;
  const api = coreApi(staff.token);
  // One read per view (each the oldest 200 first, parties a seller invited ahead: R2-53, kept as
  // core-api orders them); the views filter on status.
  const lists = await Promise.all(
    PARTY_VIEWS.map(async ({ key: status }) => {
      const res = await api.GET('/admin/network/parties', {
        params: { query: { status, ...(kind ? { kind } : {}), ...(q ? { q } : {}) } },
      });
      if (!res.data) throw new Error(`network parties (${status}): HTTP ${res.response.status}`);
      return res.data.parties;
    }),
  );
  const now = new Date();
  const rows = lists.flat().map((p) => partyRow(p, now));
  const inReview = rows.filter((r) => r.status === 'in_review').length;
  const filtered = Boolean(kind ?? q);
  return (
    <Page>
      <OpsHead
        title="Vendors & sellers"
        lede="Applications to the network, oldest first: vendors, sellers and trade buyers. Approve once references and checks are done; background-check findings show only to staff who may decide."
        counts={[{ key: 'in-review', value: inReview, label: 'in review' }]}
        actions={
          <>
            {/* Sellers' categories (docs/design/seller-hub.md §3). */}
            <Link href="/queues/network/categories" className={buttonLink('ghost')}>
              Category requests
            </Link>
            {/* Brand claims (docs/design/supply-chain.md §4). */}
            <Link href="/queues/network/brands" className={buttonLink('ghost')}>
              Brand claims
            </Link>
            {/* FG-13: sellers' letters for brands not on the platform (buyer-extras.md §6). */}
            <Link href="/queues/network/brand-letters" className={buttonLink('ghost')}>
              Brand letters
            </Link>
            {/* TC-08: registered vendors' authority to issue their tax invoices. */}
            <Link href="/queues/network/invoicing-authority" className={buttonLink('ghost')}>
              Invoicing authority
            </Link>
          </>
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (typed.length === 1 ? 'search_short' : undefined)}
      />
      <form
        method="get"
        aria-label="Filter vendors and sellers"
        className="flex flex-wrap items-end gap-3 rounded-container border border-border bg-surface px-5 py-3 shadow-xs"
      >
        <Select
          label="Kind"
          name="kind"
          options={KIND_OPTIONS}
          placeholder="Every kind"
          defaultValue={kind ?? ''}
          fieldClassName="w-full sm:w-56"
        />
        <Input
          label="Name, GSTIN or PAN"
          name="q"
          type="search"
          defaultValue={typed}
          maxLength={100}
          autoComplete="off"
          fieldClassName="w-full sm:w-72"
        />
        <Button type="submit">Filter</Button>
        {filtered && (
          <Link href="/queues/network" className={buttonLink('ghost')}>
            Clear
          </Link>
        )}
      </form>
      <NetworkQueue rows={rows} filtered={filtered} />
    </Page>
  );
}
