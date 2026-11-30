// The supplier's account statement (docs/design/supplier-statements.md S3 to S7; plan TD-18):
// what is kept for its orders when the month began, what the month added and took away, and what
// is kept now, adding up; what the closing balance is made of; what is owed back, shown and never
// deducted; the breaks; each pickup address; every entry with the record it comes from; and the
// CSV. Owners only (org:money:read); a member is told who sees money. Payouts' own page stays the
// tax view (TDS, TCS and commission release by release). What buyers owe on the supplier's own
// credit is a book of its own beside it, by buyer (supplier-credit.md §12), never added to it.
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
import {
  breakLine,
  ENTRY_KINDS,
  freshnessText,
  KIND_TEXT,
  LINE_TEXT,
  type AccountStatement,
} from '../../../lib/account-statement';
import {
  balanceText,
  BOOK_KIND_TEXT,
  BOOK_KINDS,
  bookHasAnything,
  type SupplierCreditBook,
} from '../../../lib/credit-book';
import { monthOf, nextMonth, previousMonth, thisMonth } from '../../../lib/csv';
import { moment, rupees } from '../../../lib/format';
import { errorCode, errorText } from '../../../lib/messages';
import { coreApi, requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Statement' };

type Search = Promise<{ month?: string }>;

const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

function MonthSwitch({ month }: { month: string }) {
  return (
    <nav aria-label="Month" className="flex flex-wrap items-center gap-3">
      <Link href={`/statement?month=${previousMonth(month)}`} className={hubCta('outline', 'sm')}>
        ← {monthName(previousMonth(month))}
      </Link>
      <strong className="text-sm font-semibold text-ink">{monthName(month)}</strong>
      {month < thisMonth() ? (
        <Link href={`/statement?month=${nextMonth(month)}`} className={hubCta('outline', 'sm')}>
          {monthName(nextMonth(month))} →
        </Link>
      ) : null}
    </nav>
  );
}

/** Opening, each kind's total with its sign, and closing: the sum a reader can check. */
function Summary({ s }: { s: AccountStatement }) {
  return (
    <ListCard id="summary" title="What we keep for your orders">
      <TableBox label="Statement summary" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Statement summary</caption>
          <tbody>
            <tr>
              <th scope="row" className={TABLE.td}>
                Opening balance
              </th>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(s.openingPaise)}</td>
            </tr>
            {ENTRY_KINDS.map((k) => (
              <tr key={k}>
                <th scope="row" className={cn(TABLE.td, 'font-normal')}>
                  {KIND_TEXT[k]}
                </th>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(s.totals[k])}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className={TABLE.td}>
                Closing balance
              </th>
              <td className={cn(TABLE.td, TABLE.num, 'font-semibold')}>{rupees(s.closingPaise)}</td>
            </tr>
          </tbody>
        </table>
      </TableBox>
      <p className={cn(HINT, 'px-5 py-4')}>
        Orders paid add to the balance; refunds, our delivery charge, commission, taxes and payouts
        take from it. {freshnessText(s)}
      </p>
    </ListCard>
  );
}

function ByOrigin({ s }: { s: AccountStatement }) {
  if (s.byOrigin.length < 2) return null;
  return (
    <ListCard id="origins" title="By pickup address">
      <TableBox label="By pickup address" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>By pickup address</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Pickup address
              </th>
              {['Opening', 'Orders paid', 'Refunds', 'Paid to you', 'Closing'].map((h) => (
                <th key={h} scope="col" className={cn(TABLE.th, 'text-right')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.byOrigin.map((o) => (
              <tr key={o.locationId ?? 'none'}>
                <td className={TABLE.td}>{o.name ?? 'No pickup address'}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(o.openingPaise)}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(o.totals.sale)}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(o.totals.refund)}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(o.totals.payout)}</td>
                <td className={cn(TABLE.td, TABLE.num, 'font-semibold')}>
                  {rupees(o.closingPaise)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function Entries({ s }: { s: AccountStatement }) {
  return (
    <ListCard id="entries" title="Entries">
      {s.lines.length === 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>Nothing moved in this period.</p>
      ) : (
        <TableBox label="Entries" className="border-0">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Entries</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  When
                </th>
                <th scope="col" className={TABLE.th}>
                  Entry
                </th>
                <th scope="col" className={TABLE.th}>
                  Record
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.id}>
                  <td className={TABLE.td}>{moment(l.occurredAt)}</td>
                  <td className={TABLE.td}>
                    <Link href={`/seller-orders/${l.orderId}`} className={ROW_LINK}>
                      {LINE_TEXT[l.kind]}
                    </Link>
                  </td>
                  <td className={cn(TABLE.td, 'font-mono text-xs break-all')}>{l.ref}</td>
                  <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
      {s.linesOmitted > 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>
          {s.linesOmitted} more entries are in the totals above; the CSV of a shorter period lists
          them.
        </p>
      ) : null}
    </ListCard>
  );
}

/** §12: what buyers owe on your credit, its own opening and closing, a row per buyer. */
function OnCredit({ credit, month }: { credit: SupplierCreditBook; month: string }) {
  if (!bookHasAnything(credit)) return null;
  const num = cn(TABLE.td, TABLE.num);
  return (
    <ListCard id="credit" title="On your credit: owed to you by buyers">
      <TableBox label="Credit book summary" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Credit book summary</caption>
          <tbody>
            <tr>
              <th scope="row" className={TABLE.td}>
                Owed to you at the start
              </th>
              <td className={num}>{rupees(credit.openingPaise)}</td>
            </tr>
            {BOOK_KINDS.map((k) => (
              <tr key={k}>
                <th scope="row" className={cn(TABLE.td, 'font-normal')}>
                  {BOOK_KIND_TEXT[k]}
                </th>
                <td className={num}>{rupees(credit.totals[k])}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className={TABLE.td}>
                Owed to you at the end
              </th>
              <td className={cn(num, 'font-semibold')}>{rupees(credit.closingPaise)}</td>
            </tr>
          </tbody>
        </table>
      </TableBox>
      <TableBox label="Owed by buyer" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Owed by buyer</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Buyer
              </th>
              {['At the start', 'Ordered', 'Paid to you', 'At the end'].map((h) => (
                <th key={h} scope="col" className={cn(TABLE.th, 'text-right')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {credit.byBuyer.map((b) => (
              <tr key={b.accountId}>
                <td className={TABLE.td}>
                  <Link
                    href={`/credit-accounts/${b.accountId}?month=${month}#book`}
                    className={ROW_LINK}
                  >
                    {balanceText(b.closingPaise, b.buyerName ?? 'A business')}
                  </Link>
                </td>
                <td className={num}>{rupees(b.openingPaise)}</td>
                <td className={num}>{rupees(b.totals.drawn)}</td>
                <td className={num}>{rupees(b.totals.paid)}</td>
                <td className={cn(num, 'font-semibold')}>{rupees(b.closingPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
      <p className={cn(HINT, 'px-5 py-4')}>
        Buyers pay you directly for orders on your credit: we hold none of this money, so it is not
        in the balance above. Each buyer’s statement lists every order and payment.
      </p>
    </ListCard>
  );
}

export default async function StatementPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const month = monthOf(query.month) ?? thisMonth();
  const seller = await requireSeller(`/statement?month=${month}`);
  if (!seller.isOwner) {
    return (
      <Page>
        <HubHead
          title="Statement"
          lede="Only the business’s owners see its money. Ask an owner for the statement."
        />
      </Page>
    );
  }
  const res = await coreApi(seller.token).GET('/v1/orgs/{orgId}/supplier-account/statement', {
    params: { path: { orgId: seller.org.id }, query: { month } },
  });
  const s = res.data;
  const off = !s && errorCode(res.error) === 'STATEMENTS_OFF';

  return (
    <Page>
      <HubHead
        title="Statement"
        lede="What we keep for your orders: paid by buyers, not yet paid to your bank. Every entry names the payment, refund or payout it comes from."
      >
        {s ? (
          <a
            href={`/statement/statement.csv?month=${month}`}
            className={hubCta('outline')}
            download
          >
            Download {monthName(month)} (CSV)
          </a>
        ) : null}
      </HubHead>
      <MonthSwitch month={month} />
      {!s ? (
        <NotDone
          text={
            off
              ? errorText('STATEMENTS_OFF')
              : 'Your statement is unavailable for a moment; refresh to try again.'
          }
        />
      ) : (
        <>
          <Figures
            label={`Balance for ${monthName(month)}`}
            items={[
              { key: 'opening', label: 'Opening balance', value: rupees(s.openingPaise) },
              { key: 'closing', label: 'Closing balance', value: rupees(s.closingPaise) },
              {
                key: 'held',
                label: 'Held for orders',
                value: rupees(s.closing.heldPaise),
                note: 'Not yet released',
              },
              {
                key: 'awaiting',
                label: 'Waiting for a payout',
                value: rupees(s.closing.awaitingPayoutPaise),
                note: 'Released, on its way to your bank',
              },
            ]}
          />
          <Summary s={s} />
          {BigInt(s.owedBack.closingPaise) > 0n || BigInt(s.owedBack.raisedPaise) > 0n ? (
            <Panel id="owed-back" title="You owe back">
              <ul className={LINES}>
                <li className={LINE}>
                  {rupees(s.owedBack.closingPaise)} for returns refunded after you were paid (
                  {rupees(s.owedBack.openingPaise)} at the start, {rupees(s.owedBack.raisedPaise)}{' '}
                  raised, {rupees(s.owedBack.recoveredPaise)} paid back,{' '}
                  {rupees(s.owedBack.waivedPaise)} waived).
                </li>
                <li className={LINE}>
                  It is not taken from your payouts: our team settles it with you. With it, your net
                  position is {rupees(s.netPositionPaise)}.
                </li>
              </ul>
            </Panel>
          ) : null}
          <Panel id="breaks" title="To be settled">
            {s.breaks.length === 0 && BigInt(s.closing.unexplainedPaise) === 0n ? (
              <Muted>Nothing: every rupee of the balance is explained.</Muted>
            ) : (
              <ul className={LINES}>
                {s.breaks.map((b, i) => (
                  <li key={`${b.kind}-${b.orderId}-${i}`} className={LINE}>
                    <Link href={`/seller-orders/${b.orderId}`} className={ROW_LINK}>
                      {breakLine(b)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <ByOrigin s={s} />
          <Entries s={s} />
          {s.credit ? <OnCredit credit={s.credit} month={month} /> : null}
        </>
      )}
    </Page>
  );
}
