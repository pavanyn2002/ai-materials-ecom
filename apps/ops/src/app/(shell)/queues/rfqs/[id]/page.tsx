// One RFQ for Ops (rfqs.md §3, §4): its lines, every seller's bid, its facts, and cancelling it
// while it is open. In the admin's look (TF-UI-40): a record page, the lines and bids in the
// main column, the facts and the cancel step beside them.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, OpsHead, Page, RECORD_COLUMN, RECORD_LAYOUT } from '../../../../../components/ds';
import { NameOrId } from '../../../../../components/person';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import { calendarDay, moment } from '../../../../../lib/orders';
import { canCancelRfq, RFQ_ID, RFQ_STATUS } from '../../../../../lib/rfqs';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { BidsCards, CancelCard, LinesCard } from './sections';

export const metadata: Metadata = { title: 'RFQ' };

export default async function RfqPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const { id } = await params;
  if (!RFQ_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/rfqs/{id}', { params: { path: { id } } });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`rfq: HTTP ${res.response.status}`);
  const rfq = res.data;
  // The customer by name where the viewer may read names (FI-15); it never rejects, and the id
  // shows instead.
  const names = await peopleNames(staff, [rfq.customerId]);
  const status = RFQ_STATUS[rfq.status];
  return (
    <Page>
      <OpsHead
        back={{ href: `/queues/rfqs?status=${rfq.status}`, label: 'RFQs' }}
        title={
          <>
            RFQ <code className="font-mono text-xl break-all">{rfq.id}</code>
          </>
        }
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            To {rfq.city} {rfq.pincode} · wanted by {calendarDay(rfq.wantedBy)} · {rfq.bids.length}{' '}
            {rfq.bids.length === 1 ? 'bid' : 'bids'}
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <LinesCard rfq={rfq} />
          <BidsCards rfq={rfq} />
        </div>
        <aside className={RECORD_COLUMN} aria-label="Facts and steps">
          <Card title="RFQ">
            <Facts
              className="sm:grid-cols-1"
              rows={[
                [
                  'Customer',
                  <NameOrId key="c" id={rfq.customerId} name={names.get(rfq.customerId)} />,
                ],
                ['Site', `${rfq.city} ${rfq.pincode}`],
                ['Posted', moment(rfq.createdAt)],
                ['Bids close', moment(rfq.closesAt)],
                ['Wanted by', calendarDay(rfq.wantedBy)],
                // No Ops list filters orders by checkout yet, so the id is shown as it is.
                [
                  'Checkout',
                  rfq.checkoutId ? (
                    <code key="k" className={CODE}>
                      {rfq.checkoutId}
                    </code>
                  ) : null,
                ],
                ['Buyer’s note', rfq.note],
              ]}
            />
          </Card>
          {canCancelRfq(rfq, can(staff, 'commerce:manage')) && <CancelCard rfq={rfq} />}
        </aside>
      </div>
    </Page>
  );
}
