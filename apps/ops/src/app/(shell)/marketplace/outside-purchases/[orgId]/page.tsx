// A business's purchases from suppliers outside the platform, as Ops read them (docs/design/
// off-platform-purchases.md O-V2; FG-23): each order with its number, supplier, site, state and
// total. Read only: everything here is the business's own record; nothing moves money.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EmptyState, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../../components/ds';
import { ErrorState } from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import { rupees } from '../../../../../lib/money';
import { OUTSIDE_STATUS, ORG_ID } from '../../../../../lib/outside-purchases';
import { partyNames } from '../../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

export const metadata: Metadata = { title: 'Outside purchases' };

export default async function OutsidePurchasesPage({
  params,
}: {
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;
  if (!ORG_ID.test(orgId)) notFound();
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [res, parties] = await Promise.all([
    coreApi(staff.token)
      .GET('/admin/orgs/{orgId}/outside-purchase-orders', {
        params: { path: { orgId }, query: {} },
      })
      .catch(() => null),
    partyNames(staff),
  ]);
  const orders = res?.data?.orders;
  return (
    <Page>
      <OpsHead
        title="Outside purchases"
        lede="What this business recorded of its purchases from suppliers outside the platform: orders, receipts, invoices and payments. Read only."
      />
      <p className={HINT}>
        <NameOrId id={orgId} name={parties.get(orgId)} /> ·{' '}
        <Link href={`/queues/network/${orgId}`} className={ROW_LINK}>
          Its network record
        </Link>
      </p>
      <ListCard id="orders" title="Orders">
        {!orders ? (
          <div className="p-5">
            <ErrorState title="The orders did not load" body="Refresh the page in a moment." />
          </div>
        ) : orders.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No outside order recorded" />
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {orders.map((o) => (
              <li
                key={o.id}
                className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <Link
                    href={`/marketplace/outside-purchases/${orgId}/${o.id}`}
                    className={ROW_LINK}
                  >
                    {o.number ?? 'Draft'}
                  </Link>
                  <span className="text-ink-muted">
                    {o.supplierName} · {o.siteName} · {rupees(o.totalPaise)}
                  </span>
                </span>
                <span>{OUTSIDE_STATUS[o.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </ListCard>
    </Page>
  );
}
