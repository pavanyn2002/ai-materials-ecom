// A supplier's account and performance as Ops read them (docs/design/supplier-statements.md S3
// to S10; plan TD-18): this month's opening and closing balance, what the closing is made of,
// what the supplier owes back (not deducted), the breaks; and its eight figures with their
// counts. Read-only: recoveries are decided on the order, corrections on their own page.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HINT, ListCard, OpsHead, Page, ROW_LINK, cn, opsCta } from '../../../../../components/ds';
import { ErrorState } from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import { pageFor } from '../../../../../lib/invoice-discounting';
import { rupees } from '../../../../../lib/money';
import { partyNames } from '../../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import {
  breakText,
  CORRECTION_STATUS,
  METRIC_TITLE,
  metricLine,
  ORG_ID,
} from '../../../../../lib/supplier-performance';

export const metadata: Metadata = { title: 'Supplier account and performance' };

export default async function SupplierPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!ORG_ID.test(orgId)) notFound();
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const api = coreApi(staff.token);
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [statement, performance, parties] = await Promise.all([
    api
      .GET('/admin/suppliers/{orgId}/account/statement', {
        params: { path: { orgId }, query: {} },
      })
      .catch(() => null),
    api
      .GET('/admin/suppliers/{orgId}/performance', { params: { path: { orgId }, query: {} } })
      .catch(() => null),
    partyNames(staff),
  ]);
  const s = statement?.data;
  const p = performance?.data;
  return (
    <Page>
      <OpsHead
        title="Supplier account and performance"
        lede="What is kept for this supplier’s marketplace orders this month, read from Payments’ own records, and its figures worked out from its orders’ records. Nothing here moves money."
      />
      <p className={HINT}>
        <NameOrId id={orgId} name={parties.get(orgId)} /> ·{' '}
        <Link href={`/queues/network/${orgId}`} className={ROW_LINK}>
          Its network record
        </Link>{' '}
        ·{' '}
        <Link href="/marketplace/corrections" className={opsCta('ghost')}>
          Performance corrections
        </Link>
        {/* TX-05 (lender-financing.md §6): Finance reads its requests to a partner lender. */}
        {can(staff, 'finance:reconciliation:read') ? (
          <Link href={pageFor(orgId)} className={opsCta('ghost')}>
            Invoice discounting
          </Link>
        ) : null}
      </p>
      <ListCard id="account" title={s ? `Account, ${s.from} to ${s.to}` : 'Account'}>
        {!s ? (
          <div className="p-5">
            <ErrorState title="The account did not load" body="Refresh the page in a moment." />
          </div>
        ) : (
          <ul className="flex flex-col gap-2 p-5 text-sm">
            <li>
              Opening {rupees(s.openingPaise)}; orders paid {rupees(s.totals.sale)}; refunds{' '}
              {rupees(s.totals.refund)}; freight, commission and taxes{' '}
              {rupees(
                BigInt(s.totals.freight) +
                  BigInt(s.totals.commission) +
                  BigInt(s.totals.tds) +
                  BigInt(s.totals.tcs) +
                  BigInt(s.totals.withholding),
              )}
              ; paid out {rupees(s.totals.payout)}; closing{' '}
              <strong>{rupees(s.closingPaise)}</strong>.
            </li>
            <li>
              Of the closing: held {rupees(s.closing.heldPaise)}, waiting for a payout{' '}
              {rupees(s.closing.awaitingPayoutPaise)}, unexplained{' '}
              {rupees(s.closing.unexplainedPaise)}.
            </li>
            <li>
              Owes back {rupees(s.owedBack.closingPaise)} (not deducted from payouts); net position{' '}
              {rupees(s.netPositionPaise)}.
            </li>
            <li className={HINT}>
              {s.asOf ? `Read from Payments up to ${s.asOf}.` : 'Every order on it is settled.'}{' '}
              {s.unposted > 0 ? `${s.unposted} paid orders are not posted yet.` : ''}
            </li>
            {s.breaks.length === 0 ? (
              <li>No breaks.</li>
            ) : (
              s.breaks.map((b, i) => (
                <li key={`${b.kind}-${b.orderId}-${i}`} data-slot="break">
                  <Link href={`/marketplace/orders/${b.orderId}`} className={ROW_LINK}>
                    {breakText(b)}
                  </Link>
                </li>
              ))
            )}
          </ul>
        )}
      </ListCard>
      <ListCard id="performance" title="Performance">
        {!p ? (
          <div className="p-5">
            <ErrorState title="The figures did not load" body="Refresh the page in a moment." />
          </div>
        ) : (
          <div className="flex flex-col gap-3 p-5 text-sm">
            <p className={HINT}>
              {p.orders} orders paid from {p.window.from} to {p.window.to}; a figure needs{' '}
              {p.minSample} orders for a rate. There is no overall score.
            </p>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              {p.metrics.map((m) => (
                <div key={m.key} className="contents" data-slot="metric">
                  <dt className="font-medium text-ink">{METRIC_TITLE[m.key]}</dt>
                  <dd>{metricLine(m)}</dd>
                </div>
              ))}
            </dl>
            {p.corrections.length > 0 ? (
              <ul className={cn(HINT, 'flex flex-col gap-1')}>
                {p.corrections.map((c) => (
                  <li key={c.id}>
                    Correction on {METRIC_TITLE[c.metric]}: {CORRECTION_STATUS[c.status]}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </ListCard>
    </Page>
  );
}
