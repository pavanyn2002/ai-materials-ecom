// The counter's bills (seller-pos.md §4): a day's, newest first, or one by its number; each opens
// for a return or to settle its credit. In the app's look (TF-UI-40): the bills in a white card,
// the day and the number to find in its toolbar.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  TABLE,
  TOOLBAR_FIELD,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { moment, rupees } from '../../../../lib/format';
import { dateOf, flagName, tenderName, today } from '../../../../lib/pos-report';
import { coreApi, requireSeller } from '../../../../lib/session';
import { PosNav } from '../pos-nav';

export const metadata: Metadata = { title: 'Counter bills' };

type Search = Promise<{ date?: string; number?: string }>;

const RETURNED: Record<string, string> = { none: '', part: 'Part returned', full: 'Returned' };

function Finder({ date, number }: { date: string | undefined; number: string | undefined }) {
  return (
    <form method="get" aria-label="Find bills" className="flex min-w-0 flex-wrap items-end gap-3">
      <label className={TOOLBAR_FIELD}>
        <span>Day</span>
        <input
          type="date"
          name="date"
          defaultValue={date ?? today()}
          max={today()}
          className={HUB_CONTROL}
        />
      </label>
      <label className={TOOLBAR_FIELD}>
        <span>Or a bill number</span>
        <input
          name="number"
          defaultValue={number ?? ''}
          placeholder="POS/2627/000001"
          maxLength={20}
          className={HUB_CONTROL}
        />
      </label>
      <button type="submit" className={hubCta('outline', 'md')}>
        Find
      </button>
    </form>
  );
}

export default async function BillsPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const number = query.number?.trim().toUpperCase().slice(0, 20) || undefined;
  const date = number ? undefined : (dateOf(query.date) ?? today());
  const seller = await requireSeller('/pos/bills');
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/pos/bills', {
    params: { path: { orgId: seller.org.id }, query: number ? { number } : { date } },
  });

  return (
    <Page>
      <HubHead
        title="Counter bills"
        lede="Bills synced from your tablets. Open one to take a return or settle its credit."
      >
        <PosNav current="/pos/bills" />
      </HubHead>
      <ListCard toolbar={<Finder date={date} number={number} />}>
        {!data ? (
          <div className="p-5">
            <NotDone text="Bills are unavailable for a moment; refresh to try again." />
          </div>
        ) : data.bills.length === 0 ? (
          <p className={cn(HINT, 'px-5 py-4')}>
            No bills {number ? `numbered ${number}` : `on ${date}`}.
          </p>
        ) : (
          <TableBox label="Bills">
            <table className={TABLE.table}>
              <caption className={TABLE.caption}>Bills</caption>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    Bill
                  </th>
                  <th scope="col" className={TABLE.th}>
                    Time
                  </th>
                  <th scope="col" className={TABLE.th}>
                    Paid by
                  </th>
                  <th scope="col" className={cn(TABLE.th, 'text-right')}>
                    Total
                  </th>
                  <th scope="col" className={TABLE.th}>
                    Notes
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.bills.map((b) => (
                  <tr key={b.id}>
                    <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                      <Link href={`/pos/bills/${b.id}`} className={ROW_LINK}>
                        {b.number}
                      </Link>
                    </td>
                    <td className={cn(TABLE.td, 'whitespace-nowrap')}>{moment(b.billedAt)}</td>
                    <td className={TABLE.td}>
                      {b.tenders.map((t) => tenderName(t.method)).join(' + ')}
                    </td>
                    <td className={cn(TABLE.td, TABLE.num)}>{rupees(b.totalPaise)}</td>
                    <td className={TABLE.td}>
                      {[
                        RETURNED[b.returnStatus],
                        b.credit.status === 'open' ? 'Credit open' : '',
                        ...b.flags.map(flagName),
                      ]
                        .filter(Boolean)
                        .join('; ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        )}
      </ListCard>
    </Page>
  );
}
