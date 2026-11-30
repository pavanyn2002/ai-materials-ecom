// RFQs (rfqs.md R2, §4): buyers' requests for bulk quantities the seller may bid on, then those it
// bid on, each with the site's city and pincode only, when it is wanted and when bids close. A row
// opens the RFQ and its bid form. In the app's look (TF-UI-40): each list a white list card, its
// table flush with the card's edges.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  CELL_SUB,
  EmptyState,
  HubHead,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TableBox,
} from '../../../components/ds';
import { CoreApiUnavailable, rfqs } from '../../../lib/api';
import { day, moment } from '../../../lib/format';
import { bidStateText, linesSummary, rfqStateText } from '../../../lib/rfqs';
import { requireSeller } from '../../../lib/session';
import type { SellerRfqView } from '../../../lib/types';

export const metadata: Metadata = { title: 'RFQs' };

const COLUMNS = ['Site', 'Items', 'Wanted by', 'RFQ', 'Your bid'] as const;

function RfqTable({ label, list }: { label: string; list: readonly SellerRfqView[] }) {
  return (
    <TableBox label={label} className="border-0">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{label}</caption>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c} scope="col" className={TABLE.th}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((rfq) => {
            const state = rfqStateText(rfq);
            const bid = bidStateText(rfq);
            return (
              <tr key={rfq.id}>
                <td className={TABLE.td}>
                  <Link href={`/rfqs/${rfq.id}`} className={ROW_LINK}>
                    {rfq.city} {rfq.pincode}
                  </Link>
                  <span className={CELL_SUB}>Asked {day(rfq.createdAt)}</span>
                  {rfq.private ? (
                    <span className={CELL_SUB}>Private: asked of you alone by a business</span>
                  ) : null}
                </td>
                <td className={TABLE.td}>{linesSummary(rfq.lines)}</td>
                <td className={TABLE.td}>{day(rfq.wantedBy)}</td>
                <td className={TABLE.td}>
                  <StateBadge tone={state.tone}>{state.label}</StateBadge>
                  {rfq.open ? (
                    <span className={CELL_SUB}>Closes {moment(rfq.closesAt)}</span>
                  ) : null}
                </td>
                <td className={TABLE.td}>
                  <StateBadge tone={bid.tone}>{bid.label}</StateBadge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

/** A list card's title with its count beside it. */
const counted = (label: string, n: number): ReactNode => (
  <>
    {label} <span className="font-normal text-ink-muted">({n})</span>
  </>
);

export default async function RfqsPage() {
  const seller = await requireSeller('/rfqs');
  const list = await rfqs(seller).catch((error: unknown) => {
    if (error instanceof CoreApiUnavailable) return null;
    throw error;
  });
  const fresh = list?.filter((r) => !r.bid) ?? [];
  const bid = list?.filter((r) => r.bid) ?? [];
  return (
    <Page>
      <HubHead
        title="RFQs"
        lede="Buyers asking for bulk quantities in the categories you sell. Bid with your own offers, at a price per unit before GST and a day you will deliver by; the buyer chooses."
      />
      {list === null ? (
        <NotDone text="RFQs are unavailable for a moment; refresh to try again." />
      ) : null}
      {list && list.length === 0 ? (
        <EmptyState title="No RFQs for you yet">
          RFQs appear here when a buyer asks for goods in your{' '}
          <Link href="/categories" className={TEXT_LINK}>
            approved categories
          </Link>
          , near your{' '}
          <Link href="/locations" className={TEXT_LINK}>
            pickup addresses
          </Link>
          .
        </EmptyState>
      ) : null}
      {fresh.length > 0 ? (
        <ListCard id="fresh" title={counted('To bid on', fresh.length)}>
          <RfqTable label="RFQs you have not bid on" list={fresh} />
        </ListCard>
      ) : null}
      {bid.length > 0 ? (
        <ListCard id="bid" title={counted('Your bids', bid.length)}>
          <RfqTable label="RFQs you bid on" list={bid} />
        </ListCard>
      ) : null}
    </Page>
  );
}
