import { isId } from '@platform/kernel';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AutoRefresh } from '../../../../../components/auto-refresh';
import {
  CODE,
  Facts,
  Muted,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
  TEXT_LINK,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card, EmptyState, TableScroll } from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import {
  holdSplit,
  HOLD_STATUS,
  payoutInFlight,
  PAYOUT_STATUS,
  refundInFlight,
  REFUND_STATUS,
  statusOf,
} from '../../../../../lib/finance';
import { rupees } from '../../../../../lib/money';
import { moment } from '../../../../../lib/orders';
import { partyNames } from '../../../../../lib/party-names';
import { can, payments, requireStaff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { DisputeForm, RefundForm } from './forms';

export const metadata: Metadata = { title: 'Hold' };

const when = (at: string | null) => (at ? moment(at) : '—');

const Id = ({ children }: { children: ReactNode }) => <code className={CODE}>{children}</code>;

/** A table card's line when it has no rows. */
const NoRows = ({ children }: { children: string }) => (
  <Muted className="px-5 py-4">{children}</Muted>
);

const INVOICE_KIND: Record<string, string> = {
  commission: 'Commission',
  platform_fee: 'Platform fee',
  service_9_5: 'Service (s.9(5))',
  supply: 'Supply',
  credit_note: 'Credit note',
  subscription: 'Pro subscription',
  platform_service: 'Our own service (site inspection)',
  // FG-05: a supplier's debit note for a price increase (gst-documents.md §3).
  debit_note: 'Debit note',
};

export default async function HoldPage({
  params,
  searchParams,
}: {
  params: Promise<{ holdId: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'payments:hold:read')) notFound();
  const { holdId } = await params;
  if (!isId('hold', holdId)) notFound();
  const query = await searchParams;
  const api = payments(staff.token);
  const canInvoices = can(staff, 'payments:invoice:read');
  const [res, payoutsRes, invoicesRes] = await Promise.all([
    api.GET('/v1/holds/{holdId}', { params: { path: { holdId } } }),
    api.GET('/v1/holds/{holdId}/payouts', { params: { path: { holdId } } }),
    canInvoices ? api.GET('/v1/invoices', { params: { query: { holdId } } }) : null,
  ]);
  if (res.response.status === 404) {
    return (
      <Page>
        <p className="text-sm">
          <Link href="/finance/holds" className={ROW_LINK}>
            ← Holds
          </Link>
        </p>
        <Card>
          <EmptyState title="No such hold" body={`Payments has no hold ${holdId}.`} />
        </Card>
      </Page>
    );
  }
  if (!res.data) throw new Error(`hold: HTTP ${res.response.status}`);
  if (!payoutsRes.data) throw new Error(`payouts: HTTP ${payoutsRes.response.status}`);
  if (invoicesRes && !invoicesRes.data) {
    throw new Error(`invoices: HTTP ${invoicesRes.response.status}`);
  }
  const hold = res.data;
  const status = statusOf(HOLD_STATUS, hold.status);
  const remaining = (
    BigInt(hold.amount.amountPaise) - BigInt(hold.refunded.amountPaise)
  ).toString();
  // A promoted order's hold (promotions.md §5, P5): part of it is the platform's contribution,
  // which a refund returns to the platform, never to the customer.
  const split = holdSplit(hold);
  const refundPermission = hold.disputed ? 'finance:hold:refund_disputed' : 'payments:hold:refund';
  const canRefund = hold.status === 'held' && remaining !== '0' && can(staff, refundPermission);
  // A dispute is raised on a held hold (payments-ledger.md §4.1); Finance clears each one, in any
  // state, and only Finance (R1-52).
  const canRaise = can(staff, 'payments:hold:dispute') && hold.status === 'held';
  const canClear = can(staff, 'finance:hold:clear_dispute');
  const canDispute = canRaise || (canClear && hold.disputes.length > 0);
  const invoices = invoicesRes?.data?.invoices ?? [];
  const payouts = payoutsRes.data.payouts;
  // The customer, who asked for and approved each refund, and the businesses paid or invoiced, by
  // name where the viewer may read names (FI-07). Neither read rejects; an id shows without one.
  const [people, parties] = await Promise.all([
    peopleNames(staff, [
      hold.customerRef,
      ...hold.refunds.flatMap((r) => [r.requestedBy, r.approvedBy]),
      ...invoices.map((i) => i.recipientRef),
    ]),
    payouts.length > 0 || invoices.length > 0 ? partyNames(staff) : new Map<string, string>(),
  ]);
  const nameOf = (id: string) => people.get(id) ?? parties.get(id);
  // A payout or a refund at the aggregator finishes by itself: read the page again until it does.
  const moneyMoving = payouts.some(payoutInFlight) || hold.refunds.some(refundInFlight);
  const promotedFacts = split.promoted
    ? [
        {
          key: 'contribution',
          label: 'Platform’s contribution',
          value: (
            <>
              {rupees(hold.contribution.amountPaise)}{' '}
              <span className="font-normal text-ink-muted">
                paid by the platform for a promotion; the customer paid{' '}
                {rupees(split.customerPaidPaise)}
              </span>
            </>
          ),
        },
        {
          key: 'returned',
          label: 'Contribution returned',
          value: (
            <>
              {rupees(hold.contributionReturned.amountPaise)}{' '}
              <span className="font-normal text-ink-muted">back to the platform with refunds</span>
            </>
          ),
        },
      ]
    : [];
  const facts = [
    {
      key: 'customer',
      label: 'Customer',
      value: <NameOrId id={hold.customerRef} name={nameOf(hold.customerRef)} />,
    },
    { key: 'amount', label: 'Amount', value: rupees(hold.amount.amountPaise) },
    {
      key: 'refunded',
      label: 'Refunded',
      value: (
        <>
          {rupees(hold.refunded.amountPaise)}
          {split.promoted && (
            <span className="font-normal text-ink-muted">
              {' '}
              in all, with the contribution returned
            </span>
          )}
        </>
      ),
    },
    ...promotedFacts,
    {
      key: 'dispute',
      label: 'Dispute',
      value: hold.disputes.length > 0 ? hold.disputes.map((d) => d.disputeRef).join(', ') : 'None',
    },
    { key: 'held', label: 'Held', value: when(hold.heldAt) },
    { key: 'release', label: 'Releases itself', value: when(hold.autoReleaseAt) },
    ...(hold.autoReleaseError
      ? [{ key: 'stopped', label: 'Auto-release stopped', value: hold.autoReleaseError }]
      : []),
    { key: 'released', label: 'Released', value: when(hold.releasedAt) },
    { key: 'payment', label: 'Payment', value: <Id>{hold.paymentIntentId}</Id> },
  ];
  return (
    <Page>
      <OpsHead
        // OpsHead puts the arrow in the link's name, as the crumb had it ("← …").
        back={{
          href: '/finance/holds',
          label: 'Holds',
        }}
        title={`Hold ${rupees(hold.amount.amountPaise)}`}
        eyebrow={
          <span className="inline-flex flex-wrap gap-1.5">
            <Badge tone={status.tone}>{status.label}</Badge>
            {hold.disputed && (
              <>
                {' '}
                <Badge tone="danger">Disputed</Badge>
              </>
            )}
          </span>
        }
        meta={
          <>
            <Id>{hold.id}</Id> · {hold.purpose.replace('_', ' ')} <Id>{hold.purposeRef}</Id>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {moneyMoving && <AutoRefresh />}
      {/* The hold and its money, and what can be done to it beside them. */}
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="Hold">
            <Facts items={facts} />
          </Card>
          <Card title="Refunds" flush>
            {hold.refunds.length === 0 ? (
              <NoRows>No refunds.</NoRows>
            ) : (
              <TableScroll label={`Refunds of ${hold.id}`}>
                <table>
                  <caption className="sr-only">Refunds of {hold.id}</caption>
                  <thead>
                    <tr>
                      <th scope="col">State</th>
                      <th scope="col">Reason</th>
                      <th scope="col">Asked by</th>
                      <th scope="col">Approved by</th>
                      <th scope="col">Asked</th>
                      <th scope="col" data-align="end">
                        {split.promoted ? 'To the customer' : 'Amount'}
                      </th>
                      {split.promoted && (
                        <th scope="col" data-align="end">
                          Back to the platform
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {hold.refunds.map((refund) => {
                      const s = statusOf(REFUND_STATUS, refund.status);
                      return (
                        <tr key={refund.id}>
                          <td>
                            <Badge tone={s.tone}>{s.label}</Badge>
                            {refund.failureCode && <> {refund.failureCode}</>}
                          </td>
                          <td>{refund.reason}</td>
                          <td>
                            <NameOrId id={refund.requestedBy} name={nameOf(refund.requestedBy)} />
                          </td>
                          <td>
                            {refund.approvedBy ? (
                              <NameOrId id={refund.approvedBy} name={nameOf(refund.approvedBy)} />
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>{moment(refund.createdAt)}</td>
                          <td data-align="end">{rupees(refund.amount.amountPaise)}</td>
                          {split.promoted && (
                            <td data-align="end">{rupees(refund.contribution.amountPaise)}</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Card>
          <Card title="Payouts" flush>
            {payouts.length === 0 ? (
              <NoRows>No payouts: the hold has not been released.</NoRows>
            ) : (
              <TableScroll label={`Payouts of ${hold.id}`}>
                <table>
                  <caption className="sr-only">Payouts of {hold.id}</caption>
                  <thead>
                    <tr>
                      <th scope="col">State</th>
                      <th scope="col">Payee</th>
                      <th scope="col">Attempts</th>
                      <th scope="col">Settled</th>
                      <th scope="col" data-align="end">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {payouts.map((payout) => {
                      const s = statusOf(PAYOUT_STATUS, payout.status);
                      return (
                        <tr key={payout.id}>
                          <td>
                            <Badge tone={s.tone}>{s.label}</Badge>
                            {payout.failureCode && <> {payout.failureCode}</>}
                          </td>
                          <td>
                            <NameOrId id={payout.payeeRef} name={nameOf(payout.payeeRef)} />
                          </td>
                          <td>{payout.attempts}</td>
                          <td>{when(payout.settledAt)}</td>
                          <td data-align="end">{rupees(payout.amount.amountPaise)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Card>
          {canInvoices && (
            <Card title="Invoices" flush>
              {invoices.length === 0 ? (
                <NoRows>No invoices: they are issued when the hold is released.</NoRows>
              ) : (
                <TableScroll label={`Invoices of ${hold.id}`}>
                  <table>
                    <caption className="sr-only">Invoices of {hold.id}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Number</th>
                        <th scope="col">Kind</th>
                        <th scope="col">To</th>
                        <th scope="col">Issued</th>
                        <th scope="col" data-align="end">
                          Total
                        </th>
                        <th scope="col">PDF</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((invoice) => (
                        <tr key={invoice.id}>
                          <td>{invoice.number}</td>
                          <td>{INVOICE_KIND[invoice.kind] ?? invoice.kind}</td>
                          <td>
                            <NameOrId
                              id={invoice.recipientRef}
                              name={nameOf(invoice.recipientRef)}
                            />
                          </td>
                          <td>{moment(invoice.issuedAt)}</td>
                          <td data-align="end">{rupees(invoice.total.amountPaise)}</td>
                          <td>
                            {invoice.documentMediaId ? (
                              <a href={`/files/${invoice.documentMediaId}`} className={TEXT_LINK}>
                                PDF<span className="sr-only"> of {invoice.number}</span>
                              </a>
                            ) : (
                              'Being made'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableScroll>
              )}
            </Card>
          )}
        </div>
        <aside aria-label="Actions on this hold" className={RECORD_COLUMN}>
          {canRefund && (
            <RefundForm
              holdId={hold.id}
              disputed={hold.disputed}
              remainingPaise={remaining}
              paidLeftPaise={split.paidLeftPaise}
              contributionLeftPaise={split.contributionLeftPaise}
            />
          )}
          {canDispute && (
            <DisputeForm
              holdId={hold.id}
              disputes={hold.disputes}
              canRaise={canRaise}
              canClear={canClear}
            />
          )}
          {!canRefund && !canDispute && (
            <Card title="Actions">
              <Muted>
                Nothing to do here: a hold is refunded while held, and only with the access for it.
              </Muted>
            </Card>
          )}
        </aside>
      </div>
    </Page>
  );
}
