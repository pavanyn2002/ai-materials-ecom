// One marketplace order as Ops work it (marketplace-orders.md §4, marketplace-operations.md §2):
// its lines, claim, return, shipments, delivery, release, fields and documents, and beside them
// the seller's steps Ops take, Ops' notes and the timeline. Its exceptions link to the workspace,
// its handovers and its returns and credits (with Ops' decisions) are shown (FS-01).
// In the admin's look (TF-UI-40): a record page, the parts in the main column and the
// steps, notes and timeline in the side column.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, OpsHead, Page, RECORD_COLUMN, RECORD_LAYOUT } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { CertificatesCard } from '../../../../../components/certificates-card';
import { CustomFieldsSection } from '../../../../../components/custom-fields';
import { HandoversCard } from '../../../../../components/handovers-card';
import { Badge } from '../../../../../components/kit';
import { ReturnsCard } from '../../../../../components/order-returns';
import { TimelineCard } from '../../../../../components/order-parts';
import {
  MARKETPLACE_STATUS,
  orderSteps,
  sellerClaimReview,
  type Shipment,
} from '../../../../../lib/marketplace';
import { rupees } from '../../../../../lib/money';
import { can, coreApi, requireStaff, type Staff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { ClaimCard, ReturnCard } from './claim-return';
import { clearDebitNote } from './actions';
import { ActionsCard, NotesCard } from './forms';
import { ExceptionsCard } from './exceptions-card';
import { MatchingCard } from './matching-card';
import { PaymentsCard } from './payments-card';
import { SupplierCreditCard } from './credit-card';
import { DebitNotesCard } from '../../../../../components/debit-notes-card';
import { creditShortfall, decideReturn, retryReturnRefund } from './returns-actions';
import {
  DeliveryCard,
  DocumentsCard,
  LinesCard,
  ReleaseCard,
  SampleFeesCard,
  ShipmentCard,
} from './sections';

export const metadata: Metadata = { title: 'Marketplace order' };

const ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * A shipment's tracking from Logistics: undefined for staff who do not read logistics (or no
 * shipment), null when the read fails.
 */
async function tracking(
  staff: Staff,
  id: string | undefined,
): Promise<Shipment | null | undefined> {
  if (!id || !can(staff, 'logistics:read')) return undefined;
  const res = await coreApi(staff.token)
    .GET('/admin/logistics/shipments/{id}', { params: { path: { id } } })
    .catch(() => null);
  return res?.data ?? null;
}

/** payment-visibility.md (TD-12): the order's money and its check; null when unreadable. */
async function paymentsOf(staff: Staff, id: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/{id}/payments', { params: { path: { id } } })
    .catch(() => null);
  return res?.data ?? null;
}

/** invoice-matching.md (TD-15): the order's invoice match; null when unreadable. */
async function matchingOf(staff: Staff, id: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/{id}/matching', { params: { path: { id } } })
    .catch(() => null);
  return res?.data ?? null;
}

/**
 * supplier-fulfilment.md F7 (TD-09): the order's stored exceptions, open and resolved (the list
 * route gives open ones unless asked), newest first; null when unreadable.
 */
async function exceptionsOf(staff: Staff, id: string) {
  const api = coreApi(staff.token);
  const read = (status: 'open' | 'resolved') =>
    api
      .GET('/admin/order-exceptions', { params: { query: { orderId: id, status } } })
      .catch(() => null);
  const [open, resolved] = await Promise.all([read('open'), read('resolved')]);
  if (!open?.data || !resolved?.data) return null;
  return [...open.data.exceptions, ...resolved.data.exceptions].sort((a, b) =>
    b.since.localeCompare(a.since),
  );
}

/** supplier-credit.md D15 (TD-17): the credit account an order on credit is on; null when unreadable. */
async function creditOf(staff: Staff, accountId: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/supplier-credit/{accountId}', { params: { path: { accountId } } })
    .catch(() => null);
  return res?.data ?? null;
}

/** handover.md (TD-19): the order's handovers; null when unreadable. */
async function handoversOf(staff: Staff, id: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/{id}/handovers', { params: { path: { id } } })
    .catch(() => null);
  return res?.data?.handovers ?? null;
}

/** returns.md (TD-11): every return and credit of the order; null when unreadable. */
async function returnsOf(staff: Staff, id: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/{id}/returns', { params: { path: { id } } })
    .catch(() => null);
  return res?.data ?? null;
}

/** gst-documents.md §3 (FG-05): the order's price increases; null when unreadable. */
async function debitNotesOf(staff: Staff, id: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/{id}/debit-notes', { params: { path: { id } } })
    .catch(() => null);
  return res?.data?.debitNotes ?? null;
}

const RETURN_ACTIONS = {
  decide: decideReturn,
  retry: retryReturnRefund,
  shortfall: creditShortfall,
};

async function notesOf(staff: Staff, id: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/{id}/notes', { params: { path: { id } } })
    .catch(() => null);
  return res?.data?.notes ?? null;
}

export default async function MarketplaceOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const { id } = await params;
  if (!ORDER_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/seller-orders/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`marketplace order: HTTP ${res.response.status}`);
  const order = res.data;
  const [notes, forward, pickup, money, matching, exceptions, handovers, returns, raised] =
    await Promise.all([
      notesOf(staff, id),
      tracking(staff, order.shipment?.id),
      tracking(staff, order.return?.pickup?.id),
      paymentsOf(staff, id),
      matchingOf(staff, id),
      exceptionsOf(staff, id),
      handoversOf(staff, id),
      returnsOf(staff, id),
      debitNotesOf(staff, id),
    ]);
  // TD-17: an order on the supplier's own credit shows its account beside the money.
  const creditAccountId = money?.buyer.supplierCredit?.accountId ?? null;
  const [credit, names] = await Promise.all([
    creditAccountId ? creditOf(staff, creditAccountId) : null,
    // The customer, each note's author and whoever asked for and decided a claim's rejection, by
    // name rather than by id.
    peopleNames(staff, [
      order.customerId,
      ...(notes ?? []).map((n) => n.createdBy),
      order.claimRejectRequest?.requestedBy,
      order.claimDecidedBy,
    ]),
  ]);
  const status = MARKETPLACE_STATUS[order.status];
  const canManage = can(staff, 'commerce:manage');
  // SVC-8: claim decisions are their own permission, and the asker never approves a rejection.
  const review = sellerClaimReview(order, staff.userId, can(staff, 'commerce:claims:resolve'));
  return (
    <Page>
      <OpsHead
        back={{ href: '/marketplace', label: 'Marketplace orders' }}
        title={`Order from ${order.seller.name}`}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            {order.sample ? <Badge tone="info">Samples · not returnable</Badge> : null}
            <Badge tone={status.tone}>{status.label}</Badge>
          </span>
        }
        meta={
          <>
            To {order.city} {order.pincode} · {rupees(order.money.totalPaise)} ·{' '}
            <code className={CODE}>{order.id}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <ExceptionsCard exceptions={exceptions} />
          <LinesCard order={order} />
          <SampleFeesCard order={order} />
          <ClaimCard order={order} review={review} names={names} />
          <ReturnCard order={order} canManage={canManage} />
          <ReturnsCard
            order={order}
            view={returns}
            canDecide={can(staff, 'commerce:claims:resolve')}
            actions={RETURN_ACTIONS}
          />
          {order.shipment && (
            <ShipmentCard
              title="Shipment"
              summary={order.shipment}
              detail={forward}
              orderId={order.id}
              canPickup={can(staff, 'logistics:manage')}
            />
          )}
          {order.return?.pickup && (
            <ShipmentCard title="Return pickup" summary={order.return.pickup} detail={pickup} />
          )}
          <DeliveryCard order={order} />
          <HandoversCard handovers={handovers} />
          <DebitNotesCard
            notes={raised}
            clearing={
              can(staff, 'commerce:claims:resolve')
                ? { orderId: order.id, action: clearDebitNote }
                : null
            }
          />
          <ReleaseCard order={order} />
          <PaymentsCard
            orderId={order.id}
            view={money}
            canCheck={canManage}
            canDecide={can(staff, 'commerce:claims:resolve')}
          />
          {creditAccountId ? <SupplierCreditCard orderId={order.id} detail={credit} /> : null}
          <MatchingCard
            orderId={order.id}
            view={matching}
            canCheck={canManage}
            canOverride={can(staff, 'commerce:claims:resolve')}
          />
          <CertificatesCard staff={staff} orderId={order.id} />
          <CustomFieldsSection
            staff={staff}
            recordType="materials_orders"
            recordId={order.id}
            returnTo={`/marketplace/orders/${order.id}`}
          />
          <DocumentsCard order={order} canNetwork={can(staff, 'network:read')} names={names} />
        </div>
        <aside className={RECORD_COLUMN} aria-label="Status, steps and notes">
          <ActionsCard order={order} canManage={canManage} />
          <NotesCard orderId={order.id} notes={notes} canManage={canManage} names={names} />
          <TimelineCard steps={orderSteps(order)} />
        </aside>
      </div>
    </Page>
  );
}
