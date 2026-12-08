// A seller's payouts (seller-hub.md §9 Q9): what is coming (delivered orders and the day each is
// paid), the month's releases with every deduction, the payouts and where they are, and the CSV
// for its accountant. Owners only (org:money:read); a member is told who sees money. In the app's
// look (TF-UI-40): the month's totals as figures, its releases in a white list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { LINE, LINES } from '../../../components/desk';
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
  hubCta,
} from '../../../components/ds';
import { edition, hubSettings, projectOrders, sellerOrders } from '../../../lib/api';
import { monthOf, nextMonth, previousMonth, thisMonth } from '../../../lib/csv';
import { day, moment, rupees } from '../../../lib/format';
import { payoutText } from '../../../lib/money';
import { releaseHref } from '../../../lib/payout';
import { coreApi, requireSeller } from '../../../lib/session';
import type { StatementView } from '../../../lib/statement';

export const metadata: Metadata = { title: 'Payouts' };

type Search = Promise<{ month?: string }>;
type Order = Awaited<ReturnType<typeof sellerOrders>>[number];

const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

const AMOUNTS = ['Goods', 'Commission with GST', 'TCS', 'TDS', 'Net'] as const;

function Coming({ orders }: { orders: readonly Order[] }) {
  return (
    <Panel id="coming" title="Coming to you">
      <ul className={LINES}>
        {orders.map((o) => (
          <li key={o.id} className={LINE}>
            <Link href={`/seller-orders/${o.id}`} className={ROW_LINK}>
              {o.lines[0]?.description ?? o.id}
            </Link>
            {' · '}
            {rupees(o.money.goodsPaise)} of goods, paid on {day(o.releaseAt!)} unless the buyer
            returns something
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The month shown, and the way to the one before and the one after (none in the future). */
function MonthSwitch({ month }: { month: string }) {
  return (
    <nav aria-label="Month" className="flex flex-wrap items-center gap-3">
      <Link href={`/payouts?month=${previousMonth(month)}`} className={hubCta('outline', 'sm')}>
        ← {monthName(previousMonth(month))}
      </Link>
      <strong className="text-sm font-semibold text-ink">{monthName(month)}</strong>
      {month < thisMonth() ? (
        <Link href={`/payouts?month=${nextMonth(month)}`} className={hubCta('outline', 'sm')}>
          {monthName(nextMonth(month))} →
        </Link>
      ) : null}
    </nav>
  );
}

/** The month's totals: the goods, what was taken off, and what reached the bank. */
function Totals({ s, month }: { s: StatementView; month: string }) {
  const t = s.totals;
  return (
    <Figures
      label={`Totals for ${monthName(month)}`}
      items={[
        { key: 'gross', label: 'Goods paid for', value: rupees(t.gross.amountPaise) },
        {
          key: 'commission',
          label: 'Commission with GST',
          value: rupees(BigInt(t.commission.amountPaise) + BigInt(t.commissionGst.amountPaise)),
        },
        {
          key: 'taxes',
          label: 'TCS and TDS',
          value: rupees(BigInt(t.tcs.amountPaise) + BigInt(t.tds.amountPaise)),
        },
        { key: 'net', label: 'Net to you', value: rupees(t.net.amountPaise) },
      ]}
    />
  );
}

/** The month's releases, each with its deductions; a row opens its order. */
function Releases({
  s,
  month,
  shopIds,
  projectIds,
}: {
  s: StatementView;
  month: string;
  shopIds: ReadonlySet<string>;
  /** The project orders read; null where the install has none (editions.md §5 L11). */
  projectIds: ReadonlySet<string> | null;
}) {
  return (
    <ListCard id="releases" title={`Released in ${monthName(month)}`}>
      {s.releases.length === 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>Nothing was released to you this month.</p>
      ) : (
        <TableBox label="Releases" className="border-0">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Releases</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  Released
                </th>
                {AMOUNTS.map((a) => (
                  <th key={a} scope="col" className={cn(TABLE.th, 'text-right')}>
                    {a}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.releases.map((r) => {
                const href = releaseHref(r, shopIds, projectIds);
                return (
                  <tr key={r.holdId}>
                    <td className={TABLE.td}>
                      {href ? (
                        <Link href={href} className={ROW_LINK}>
                          {moment(r.releasedAt)}
                        </Link>
                      ) : (
                        moment(r.releasedAt)
                      )}
                    </td>
                    <td className={cn(TABLE.td, TABLE.num)}>{rupees(r.gross.amountPaise)}</td>
                    <td className={cn(TABLE.td, TABLE.num)}>
                      {rupees(
                        BigInt(r.commission.amountPaise) + BigInt(r.commissionGst.amountPaise),
                      )}
                    </td>
                    <td className={cn(TABLE.td, TABLE.num)}>{rupees(r.tcs.amountPaise)}</td>
                    <td className={cn(TABLE.td, TABLE.num)}>{rupees(r.tds.amountPaise)}</td>
                    <td className={cn(TABLE.td, TABLE.num, 'font-semibold')}>
                      {rupees(r.net.amountPaise)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

/** The payouts made in the month and where each is. */
function PayoutsMade({ s, month }: { s: StatementView; month: string }) {
  return (
    <Panel id="payouts" title={`Payouts made in ${monthName(month)}`}>
      {s.payouts.length === 0 ? (
        <Muted>No payouts this month.</Muted>
      ) : (
        <ul className={LINES}>
          {s.payouts.map((p) => (
            <li key={p.id} className={LINE}>
              {rupees(p.amount.amountPaise)}: {payoutText(p.status)}
              {p.settledAt ? ` on ${moment(p.settledAt)}` : ` (sent ${moment(p.createdAt)})`}
              {p.transferRef ? ` · bank reference ${p.transferRef}` : ''}
              {p.utr ? ` · UTR ${p.utr}` : ''}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * FG-12 (money-edges.md M2): a refund to a buyer after you were paid, taken from this month's
 * payouts: each line and the month's total.
 */
function SetOffs({ s }: { s: StatementView }) {
  if (s.setOffs.length === 0) return null;
  return (
    <Panel id="set-offs" title="Taken from your payouts for refunds after payment">
      <ul className={LINES} aria-label="Set off">
        {s.setOffs.map((o) => (
          <li key={`${o.setOffId}:${o.recoveredFromHoldId}`} className={LINE}>
            {rupees(o.amount.amountPaise)} on {moment(o.recoveredAt)}: {o.reason}
          </li>
        ))}
      </ul>
      <Muted>
        {rupees(s.totals.setOff.amountPaise)} in all this month. Each was a buyer’s refund we made
        after your order was paid out.
      </Muted>
    </Panel>
  );
}

export default async function PayoutsPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const month = monthOf(query.month) ?? thisMonth();
  const seller = await requireSeller(`/payouts?month=${month}`);
  if (!seller.isOwner) {
    return (
      <Page>
        <HubHead
          title="Payouts"
          lede="Only the business’s owners see its money. Ask an owner for the statement."
        />
      </Page>
    );
  }
  const [statement, orders, settings, { parts }] = await Promise.all([
    coreApi(seller.token).GET('/v1/orgs/{orgId}/network/statement', {
      params: { path: { orgId: seller.org.id }, query: { month } },
    }),
    sellerOrders(seller).catch(() => []),
    hubSettings(),
    edition(),
  ]);
  const shopIds = new Set(orders.map((o) => o.id));
  // Project orders come from a customer's project (editions.md §5 L11): Combined only.
  const projectIds = parts['link.projectMaterials']
    ? new Set((await projectOrders(seller).catch(() => [])).map((o) => o.id))
    : null;
  const coming = orders
    .filter((o) => o.status === 'delivered' && o.releaseAt)
    .sort((a, b) => Date.parse(a.releaseAt!) - Date.parse(b.releaseAt!));
  const s = statement.data;

  return (
    <Page>
      <HubHead
        title="Payouts"
        lede={`Each order is paid ${settings.releaseDays} days after delivery, less commission with its GST, TCS and TDS. The delivery charge the buyer paid is ours, never taken from your money.`}
      >
        {s ? (
          <a href={`/payouts/statement.csv?month=${month}`} className={hubCta('outline')} download>
            Download {monthName(month)} (CSV)
          </a>
        ) : null}
      </HubHead>
      {coming.length > 0 ? <Coming orders={coming} /> : null}
      <MonthSwitch month={month} />
      {!s ? (
        <NotDone text="Your statement is unavailable for a moment; refresh to try again." />
      ) : (
        <>
          <Totals s={s} month={month} />
          <Releases s={s} month={month} shopIds={shopIds} projectIds={projectIds} />
          <PayoutsMade s={s} month={month} />
          <SetOffs s={s} />
        </>
      )}
    </Page>
  );
}
