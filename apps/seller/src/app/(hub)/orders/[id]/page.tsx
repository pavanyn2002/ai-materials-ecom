// One project materials order to this seller (materials-orders.md §3, §4; seller-hub.md §9 Q9):
// ordered from a customer's renovation project and delivered by the seller itself. Confirm with a
// date or decline, invoice, dispatch (with an e-way bill above ₹50,000) and deliver with photos;
// the site, the goods, a damage claim, and the money. Comms' `seller_order` link opens it. In
// the app's look (TF-UI-40): a record page, the step and the pick list in the main column, the
// site and the money beside them.
import type { Metadata } from 'next';
import { hubSettings, tdsSection } from '../../../../lib/api';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  Done,
  Facts,
  HubHead,
  NotDone,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  StateBadge,
  hubCta,
} from '../../../../components/ds';
import { OrderMoney, OrderSteps, PickList } from '../../../../components/order-panels';
import { CertificatesPanel } from '../../../../components/certificates-panel';
import { day, moment, rupees } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import {
  ewayBillText,
  projectSteps,
  SELLER_ORDER_ID,
  type ProjectOrder,
} from '../../../../lib/orders';
import { coreApi, requireSeller } from '../../../../lib/session';

export const metadata: Metadata = { title: 'Project order' };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | undefined>>;
type Fact = { key: string; label: string; value: string };

const STATUS: Record<string, string> = {
  pending_payment: 'Waiting for the buyer to pay',
  paid: 'New: confirm with a date',
  confirmed: 'Confirmed: to deliver',
  dispatched: 'On the way',
  delivered: 'Delivered',
  claimed: 'Damage claim under review',
  released: 'Paid to you',
  refunding: 'Being refunded to the buyer',
  refunded: 'Refunded to the buyer',
  cancelled: 'Cancelled',
};

/** The site and what happened there: where to deliver, who to ask for, the day, the papers. */
function siteFacts(order: ProjectOrder): Fact[] {
  const site = order.site;
  const eway = ewayBillText(order);
  const facts: (Fact | null)[] = [
    {
      key: 'to',
      label: 'Deliver to',
      value: [site.line1, site.line2, site.landmark, `${site.city} ${site.pincode}`]
        .filter(Boolean)
        .join(', '),
    },
    site.contactName ? { key: 'ask', label: 'Ask for', value: site.contactName } : null,
    order.siteNote ? { key: 'note', label: 'Note', value: `“${order.siteNote}”` } : null,
    order.promisedDate
      ? { key: 'promised', label: 'You promised', value: day(order.promisedDate) }
      : null,
    eway ? { key: 'eway', label: 'E-way bill', value: eway } : null,
    order.deliveredAt
      ? {
          key: 'delivered',
          label: 'Delivered',
          value: `${moment(order.deliveredAt)}${order.receivedBy ? ` to ${order.receivedBy}` : ''}`,
        }
      : null,
    order.claim
      ? {
          key: 'claim',
          label: 'Damage claim',
          value: `“${order.claim.description}” · ${
            order.claim.status === 'open' ? 'under review by our team' : order.claim.status
          }`,
        }
      : null,
    order.cancelReason ? { key: 'cancelled', label: 'Cancelled', value: order.cancelReason } : null,
  ];
  return facts.filter((f): f is Fact => f !== null);
}

export default async function ProjectOrderPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  if (!SELLER_ORDER_ID.test(id)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/orders/${id}`);
  const { data: order, response } = await coreApi(seller.token).GET(
    '/v1/orgs/{orgId}/materials-orders/{id}',
    { params: { path: { orgId: seller.org.id, id } } },
  );
  // Not a project order: a shop order shares the id space (a payout or an older link names it
  // here), and its own page answers 404 when it is not this seller's either.
  if (response.status === 404) redirect(`/seller-orders/${id}`);
  if (!order) throw new Error(`project order failed with HTTP ${response.status}`);
  const now = new Date();

  const [settings, section, certificates] = await Promise.all([
    hubSettings(),
    tdsSection(),
    // TP-06: the order's test certificates; the page stands without them.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/certificates', {
        params: { path: { orgId: seller.org.id, id } },
      })
      .then((r) => r.data ?? null)
      .catch(() => null),
  ]);
  return (
    <Page>
      <HubHead
        back={{ href: '/orders', label: 'Orders' }}
        title={`Project order of ${moment(order.createdAt)}`}
        meta={
          <>
            <StateBadge>{STATUS[order.status] ?? order.status}</StateBadge>{' '}
            {rupees(order.money.amountPaise)} with GST and delivery · you deliver to the site
          </>
        }
      >
        <Link href={`/orders/${order.id}/packing-slip`} className={hubCta('outline')}>
          Packing slip
        </Link>
      </HubHead>
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <OrderSteps
            kind="project"
            id={order.id}
            allowed={projectSteps(order, seller.isOwner)}
            ownDelivery
            acceptBy={null}
            ewayBillRequired={order.ewayBillRequired}
            now={now}
          />
          <Panel id="pick" title="What to pack">
            <PickList lines={order.lines} />
          </Panel>
          {certificates ? (
            <CertificatesPanel view={certificates} isOwner={seller.isOwner} project />
          ) : null}
        </div>
        <aside className={RECORD_COLUMN} aria-label="Site and payout">
          <Panel id="site" title="The site">
            <Facts items={siteFacts(order)} className="xl:grid-cols-1" />
          </Panel>
          <Panel id="money" title="Your payout">
            <OrderMoney
              releaseDays={settings.releaseDays}
              tdsSection={section}
              release={order.release}
              releaseState={order.releaseState}
              goodsPaise={order.money.amountPaise}
              releaseAt={order.releaseAt}
              payouts={order.payouts}
            />
          </Panel>
        </aside>
      </div>
    </Page>
  );
}
