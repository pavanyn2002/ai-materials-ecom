// Sellers' category requests (seller-hub.md §3) in the admin's look (TF-UI-30): the head with
// the way back to the network, one seller's or every seller's requests, and the work queue.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpsHead, Page, TEXT_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { CATEGORY_VIEWS, categoryRow } from '../../../../../lib/seller-categories';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { CategoryQueue } from './queue';

export const metadata: Metadata = { title: 'Category requests' };

const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

export default async function CategoryRequestsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'network:read')) notFound();
  const query = await searchParams;
  const raw = one(query.orgId) ?? '';
  const orgId = ORG_ID.test(raw) ? raw : undefined;
  const api = coreApi(staff.token);
  // One read per view (each the oldest 200 first); the views filter on status.
  const lists = await Promise.all(
    CATEGORY_VIEWS.map(async ({ key: status }) => {
      const res = await api.GET('/admin/network/categories', {
        params: { query: { status, ...(orgId ? { orgId } : {}) } },
      });
      if (!res.data) throw new Error(`category requests (${status}): HTTP ${res.response.status}`);
      return res.data.requests;
    }),
  );
  const now = new Date();
  const rows = lists.flat().map((request) => categoryRow(request, now));
  const waiting = rows.filter((r) => r.status === 'requested').length;
  return (
    <Page>
      <OpsHead
        back={{ href: '/queues/network', label: 'Vendors & sellers' }}
        title="Category requests"
        lede="Sellers ask to sell in a category from Seller Hub, oldest first. An approval covers the category and every category below it; revoking one stops new listings there."
        counts={[{ key: 'waiting', value: waiting, label: 'waiting' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {orgId && (
        <p className="text-sm text-ink">
          One seller’s requests.{' '}
          <Link href="/queues/network/categories" className={TEXT_LINK}>
            Show every seller’s
          </Link>
        </p>
      )}
      <CategoryQueue
        rows={rows}
        canManage={can(staff, 'network:manage')}
        filtered={Boolean(orgId)}
      />
    </Page>
  );
}
