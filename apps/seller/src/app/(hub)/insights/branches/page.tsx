// A supplier's distribution of the last weeks (docs/design/supplier-statements.md S11; plan
// TD-18): sales by pickup address (branch), buyers who came back, discounts given and stock that
// is not selling. The orders are seller analytics' own, so the branches add up to its totals.
// Owners only (org:money:read): it is money. Counts of buyers only, never who they are.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Figures,
  HINT,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  ROW_LINK,
  TABLE,
  TableBox,
  cn,
} from '../../../../components/ds';
import { count, day, rupees } from '../../../../lib/format';
import { errorCode, errorText } from '../../../../lib/messages';
import { coreApi, requireSeller } from '../../../../lib/session';

export const metadata: Metadata = { title: 'By branch' };

export default async function BranchesPage() {
  const seller = await requireSeller('/insights/branches');
  if (!seller.isOwner) {
    return (
      <Page>
        <HubHead
          title="By branch"
          lede="Only the business’s owners see its sales in rupees. Ask an owner."
        />
      </Page>
    );
  }
  const res = await coreApi(seller.token).GET('/v1/orgs/{orgId}/insights/distribution', {
    params: { path: { orgId: seller.org.id }, query: {} },
  });
  const d = res.data;
  return (
    <Page>
      <HubHead
        title="By branch"
        lede="The last seven days by pickup address, the buyers who came back, the discounts you gave and the stock that is not selling."
      />
      <p className={HINT}>
        <Link href="/insights" className={ROW_LINK}>
          Back to insights
        </Link>
      </p>
      {!d ? (
        <NotDone
          text={
            errorCode(res.error) === 'DISTRIBUTION_OFF'
              ? errorText('DISTRIBUTION_OFF')
              : 'These figures are unavailable for a moment; refresh to try again.'
          }
        />
      ) : (
        <>
          <Figures
            label={`${day(`${d.period.from}T00:00:00+05:30`)} to ${day(`${d.period.to}T00:00:00+05:30`)}`}
            items={[
              { key: 'orders', label: 'Orders', value: count(d.totals.orders) },
              { key: 'sales', label: 'Sales with GST', value: rupees(d.totals.grossPaise) },
              {
                key: 'buyers',
                label: 'Buyers',
                value: count(d.buyers.buyers),
                note: `${count(d.buyers.repeat)} had bought from you before`,
              },
              {
                key: 'discounts',
                label: 'Your discounts',
                value: rupees(d.discounts.sellerPaise),
                note: `On ${count(d.discounts.orders)} orders; ${rupees(d.discounts.platformPaise)} more was paid by us`,
              },
            ]}
          />
          <ListCard id="branches" title="By pickup address">
            {d.byOrigin.length === 0 ? (
              <p className={cn(HINT, 'px-5 py-4')}>No orders in these days.</p>
            ) : (
              <TableBox label="By pickup address" className="border-0">
                <table className={TABLE.table}>
                  <caption className={TABLE.caption}>By pickup address</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={TABLE.th}>
                        Pickup address
                      </th>
                      {['Orders', 'Units', 'Sales', 'Cancelled', 'Refunded', 'Returns'].map((h) => (
                        <th key={h} scope="col" className={cn(TABLE.th, 'text-right')}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.byOrigin.map((o) => (
                      <tr key={o.locationId ?? 'none'}>
                        <td className={TABLE.td}>{o.name ?? 'No pickup address'}</td>
                        <td className={cn(TABLE.td, TABLE.num)}>{count(o.totals.orders)}</td>
                        <td className={cn(TABLE.td, TABLE.num)}>{count(o.totals.units)}</td>
                        <td className={cn(TABLE.td, TABLE.num)}>{rupees(o.totals.grossPaise)}</td>
                        <td className={cn(TABLE.td, TABLE.num)}>
                          {rupees(o.totals.cancelledPaise)}
                        </td>
                        <td className={cn(TABLE.td, TABLE.num)}>
                          {rupees(o.totals.refundedPaise)}
                        </td>
                        <td className={cn(TABLE.td, TABLE.num)}>{count(o.totals.returns)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            )}
          </ListCard>
          <Panel id="slow" title="Stock that is not selling">
            {d.slowStock.offers === 0 ? (
              <Muted>
                Nothing: every offer with stock sold in the last {d.slowStock.days} days, or was
                listed within them.
              </Muted>
            ) : (
              <>
                <p>
                  {count(d.slowStock.offers)} offers hold {count(d.slowStock.units)} units worth{' '}
                  {rupees(d.slowStock.valuePaise)} at your prices, with no sale in{' '}
                  {d.slowStock.days} days.
                </p>
                <ul className="mt-3 flex flex-col gap-1 text-sm">
                  {d.slowStock.listed.map((o) => (
                    <li key={o.offerId}>
                      <Link href={`/offers/${o.offerId}`} className={ROW_LINK}>
                        {count(o.units)} units, {rupees(o.valuePaise)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>
        </>
      )}
    </Page>
  );
}
