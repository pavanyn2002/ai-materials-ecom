import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '../../../../components/auto-refresh';
import { OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, buttonLink } from '../../../../components/kit';
import { isRef, payoutInFlight, PAYOUT_STATUS, retryFor, statusOf } from '../../../../lib/finance';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { partyNames } from '../../../../lib/party-names';
import { can, payments, requireStaff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import { PayoutsQueue, type PayoutRow } from './queue';

export const metadata: Metadata = { title: 'Payouts' };

export default async function PayoutsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'payments:hold:read')) notFound();
  const query = await searchParams;
  const payeeRef = one(query.payeeRef)?.trim() ?? '';
  const badFilter = payeeRef !== '' && !isRef(payeeRef);
  const filter = payeeRef && !badFilter ? { payeeRef } : {};
  const api = payments(staff.token);
  const mayRetry = can(staff, 'finance:payout:retry');
  // Each read is the newest 200; failed payouts are read on their own so none drop off the list.
  const [all, failed] = await Promise.all([
    api.GET('/v1/payouts', { params: { query: filter } }),
    api.GET('/v1/payouts', { params: { query: { ...filter, status: 'failed' } } }),
  ]);
  if (!all.data) throw new Error(`payouts: HTTP ${all.response.status}`);
  if (!failed.data) throw new Error(`failed payouts: HTTP ${failed.response.status}`);
  const byId = new Map([...failed.data.payouts, ...all.data.payouts].map((p) => [p.id, p]));
  // Payees and those who asked for a retry, by name where the viewer may read names (FI-07).
  // Neither read rejects; an id shows without a name.
  const [parties, people] = await Promise.all([
    partyNames(staff),
    peopleNames(
      staff,
      [...byId.values()].map((p) => p.retryRequestedBy),
    ),
  ]);
  // Money sent to the aggregator settles by itself: read the page again until it does.
  const moneyMoving = [...byId.values()].some(payoutInFlight);
  const rows: PayoutRow[] = [...byId.values()]
    // Failed first, then newest.
    .sort(
      (a, b) =>
        Number(b.status === 'failed') - Number(a.status === 'failed') ||
        b.createdAt.localeCompare(a.createdAt),
    )
    .map((payout) => {
      const status = statusOf(PAYOUT_STATUS, payout.status);
      return {
        id: payout.id,
        status: payout.status,
        statusLabel: status.label,
        tone: status.tone,
        holdId: payout.holdId,
        payeeRef: payout.payeeRef,
        payeeName: parties.get(payout.payeeRef) ?? null,
        payeeKind: payout.payeeKind,
        amount: rupees(payout.amount.amountPaise),
        attempts: payout.attempts,
        failureCode: payout.failureCode,
        lastError: payout.lastError,
        retry: retryFor(payout, staff.userId, mayRetry),
        retryRequestedBy: payout.retryRequestedBy,
        retryRequestedByName: payout.retryRequestedBy
          ? (people.get(payout.retryRequestedBy) ?? null)
          : null,
        retryRequested: payout.retryRequestedAt ? moment(payout.retryRequestedAt) : null,
        transferRef: payout.providerTransferRef,
        utr: payout.utr,
        created: moment(payout.createdAt),
        settled: payout.settledAt ? moment(payout.settledAt) : null,
      };
    });
  return (
    <Page>
      <OpsHead
        title="Payouts"
        lede="Released money on its way to vendors and sellers. Failed first: once the reason is fixed (for example the payee’s bank details), ask for a retry; a second Finance person approves it before the money is sent again."
        counts={[
          { key: 'failed', value: failed.data.payouts.length, label: 'failed' },
          {
            key: 'retries',
            value: rows.filter((row) => row.retry === 'decide').length,
            label: 'retries for you to approve',
          },
        ]}
      />
      <Flash notice={one(query.notice)} error={badFilter ? 'form' : one(query.error)} />
      {moneyMoving && <AutoRefresh />}
      <form
        data-ds
        method="get"
        aria-label="Filter payouts"
        className="flex flex-wrap items-end gap-3 rounded-container border border-border bg-surface px-5 py-3 shadow-xs"
      >
        <Input
          label="Payee"
          name="payeeRef"
          defaultValue={payeeRef}
          placeholder="org_…"
          fieldClassName="w-full sm:w-56"
        />
        <Button type="submit">Filter</Button>
        {payeeRef && (
          <Link href="/finance/payouts" className={buttonLink('ghost')}>
            Clear
          </Link>
        )}
      </form>
      <PayoutsQueue rows={rows} />
    </Page>
  );
}
