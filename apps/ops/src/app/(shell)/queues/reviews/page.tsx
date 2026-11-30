import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BulkFlash } from '../../../../components/bulk-flash';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { REVIEW_STATUSES, reviewRow } from '../../../../lib/reviews';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { ReviewQueue } from './queue';
import { ReplyQueue } from './replies';

export const metadata: Metadata = { title: 'Reviews' };

export default async function ReviewsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'reviews:read')) notFound();
  const query = await searchParams;
  const api = coreApi(staff.token);
  // One read per view (each at most 100, newest first); the views filter on status.
  const lists = await Promise.all(
    REVIEW_STATUSES.map(async (status) => {
      const res = await api.GET('/admin/reviews', { params: { query: { status } } });
      if (!res.data) throw new Error(`reviews (${status}): HTTP ${res.response.status}`);
      return res.data.reviews;
    }),
  );
  // Businesses' replies waiting for a decision (reviews.md §11): at most 100, newest first.
  const replies = await api.GET('/admin/reviews/replies', {
    params: { query: { status: 'pending' } },
  });
  if (!replies.data) throw new Error(`review replies: HTTP ${replies.response.status}`);
  const now = new Date();
  // The subjects' pages (a project's materials, a materials order) need commerce:read.
  const rows = lists.flat().map((r) => reviewRow(r, now, can(staff, 'commerce:read')));
  const pending = rows.filter((r) => r.status === 'pending').length;
  return (
    <Page>
      <OpsHead
        title="Reviews"
        lede="Customers’ reviews of finished work, shown only once published. Reject only for a published reason: personal data, abusive, not about the work, advertising or unlawful. A low or negative rating is never a reason."
        counts={[{ key: 'pending', value: pending, label: 'waiting for a decision' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <BulkFlash query={query} />
      <ReviewQueue rows={rows} canModerate={can(staff, 'reviews:moderate')} />
      <ReplyQueue replies={replies.data.replies} canModerate={can(staff, 'reviews:moderate')} />
    </Page>
  );
}
