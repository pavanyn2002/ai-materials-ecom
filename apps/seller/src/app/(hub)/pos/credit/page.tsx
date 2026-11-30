// The counter's credit book (seller-pos.md §4, D26): what customers owe you for counter bills on
// credit, oldest first. Your own receivable: {Brand} neither lends nor collects it. In the app's
// look (TF-UI-40): what is owed as the page's figure, the open bills in a white card.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Figures,
  HINT,
  HubHead,
  Muted,
  NotDone,
  Page,
  ROW_LINK,
  Surface,
  TABLE,
  TableBox,
  cn,
} from '../../../../components/ds';
import { day, rupees } from '../../../../lib/format';
import { coreApi, requireSeller } from '../../../../lib/session';
import { PosNav } from '../pos-nav';

export const metadata: Metadata = { title: 'Credit book' };

type Bill = NonNullable<Awaited<ReturnType<typeof read>>>['bills'][number];

async function read(token: string, orgId: string) {
  const { data } = await coreApi(token).GET('/v1/orgs/{orgId}/pos/credit', {
    params: { path: { orgId } },
  });
  return data;
}

function Owed({ bills }: { bills: readonly Bill[] }) {
  return (
    <TableBox label="Open credit">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Open credit</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Customer
            </th>
            <th scope="col" className={TABLE.th}>
              Bill
            </th>
            <th scope="col" className={TABLE.th}>
              Date
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Owed
            </th>
          </tr>
        </thead>
        <tbody>
          {bills.map((b) => (
            <tr key={b.id}>
              <td className={TABLE.td}>
                <span className="block font-medium">{b.customer.name}</span>
                <span className={cn(HINT, 'block')}>{b.customer.phone}</span>
              </td>
              <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                <Link href={`/pos/bills/${b.id}`} className={ROW_LINK}>
                  {b.number}
                </Link>
              </td>
              <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(b.billedAt)}</td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(b.credit.outstandingPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function CreditPage() {
  const seller = await requireSeller('/pos/credit');
  const data = await read(seller.token, seller.org.id);
  const owed = data?.bills.reduce((acc, b) => acc + BigInt(b.credit.outstandingPaise), 0n) ?? 0n;

  return (
    <Page>
      <HubHead
        title="Credit book"
        lede="Counter bills your customers still owe you for. Open one to settle it."
      >
        <PosNav current="/pos/credit" />
      </HubHead>
      <Figures
        label="Credit"
        items={[{ key: 'owed', label: 'Owed to you', value: rupees(owed) }]}
      />
      {!data ? (
        <NotDone text="The credit book is unavailable for a moment; refresh to try again." />
      ) : data.bills.length === 0 ? (
        <Surface>
          <Muted>Nobody owes you for a counter bill.</Muted>
        </Surface>
      ) : (
        <Owed bills={data.bills} />
      )}
    </Page>
  );
}
