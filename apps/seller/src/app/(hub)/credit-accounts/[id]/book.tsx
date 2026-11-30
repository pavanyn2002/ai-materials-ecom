// A business's credit book with you, month by month (docs/design/supplier-credit.md §12; TD-17):
// what it owed when the month began, what was ordered on your credit, given back, paid to you and
// reversed, what it owed at the end, and each movement with the balance after it. The money moved
// between you and the business directly; the platform holds none of it.
import Link from 'next/link';
import { CODE, HINT, ListCard, TABLE, TableBox, cn, hubCta } from '../../../../components/ds';
import {
  balanceText,
  BOOK_KIND_TEXT,
  BOOK_KINDS,
  BOOK_LINE_TEXT,
  type CreditBookStatement,
} from '../../../../lib/credit-book';
import { nextMonth, previousMonth, thisMonth } from '../../../../lib/csv';
import { day, rupees } from '../../../../lib/format';

const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

function MonthSwitch({ accountId, month }: { accountId: string; month: string }) {
  const href = (m: string) => `/credit-accounts/${accountId}?month=${m}#book`;
  return (
    <nav aria-label="Month" className="flex flex-wrap items-center gap-3 px-5 pt-4">
      <Link href={href(previousMonth(month))} className={hubCta('outline', 'sm')}>
        ← {monthName(previousMonth(month))}
      </Link>
      <strong className="text-sm font-semibold text-ink">{monthName(month)}</strong>
      {month < thisMonth() ? (
        <Link href={href(nextMonth(month))} className={hubCta('outline', 'sm')}>
          {monthName(nextMonth(month))} →
        </Link>
      ) : null}
    </nav>
  );
}

export function CreditBook({
  book,
  month,
  buyer,
}: {
  book: CreditBookStatement;
  month: string;
  buyer: string;
}) {
  const num = cn(TABLE.td, TABLE.num);
  return (
    <ListCard id="book" title={`Statement for ${monthName(month)}`}>
      <MonthSwitch accountId={book.account.id} month={month} />
      <TableBox label="Credit statement summary" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Credit statement summary</caption>
          <tbody>
            <tr>
              <th scope="row" className={TABLE.td}>
                Opening: {balanceText(book.openingPaise, buyer)}
              </th>
              <td className={num}>{rupees(book.openingPaise)}</td>
            </tr>
            {BOOK_KINDS.map((k) => (
              <tr key={k}>
                <th scope="row" className={cn(TABLE.td, 'font-normal')}>
                  {BOOK_KIND_TEXT[k]}
                </th>
                <td className={num}>{rupees(book.totals[k])}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className={TABLE.td}>
                Closing: {balanceText(book.closingPaise, buyer)}
              </th>
              <td className={cn(num, 'font-semibold')}>{rupees(book.closingPaise)}</td>
            </tr>
          </tbody>
        </table>
      </TableBox>
      {book.lines.length === 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>
          Nothing moved on this account in {monthName(month)}.
        </p>
      ) : (
        <TableBox label="Credit statement lines" className="border-0">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Credit statement lines</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  Day
                </th>
                <th scope="col" className={TABLE.th}>
                  Movement
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Amount
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Owed after
                </th>
              </tr>
            </thead>
            <tbody>
              {book.lines.map((l) => (
                <tr key={l.id} data-kind={l.kind}>
                  <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(l.occurredAt)}</td>
                  <td className={TABLE.td}>
                    {l.orderId ? (
                      <Link href={`/seller-orders/${l.orderId}`} className="underline">
                        {BOOK_LINE_TEXT[l.kind]}
                      </Link>
                    ) : (
                      BOOK_LINE_TEXT[l.kind]
                    )}
                    <br />
                    <span className={CODE}>{l.orderId ?? l.paymentId ?? l.ref}</span>
                  </td>
                  <td className={num}>{rupees(l.amountPaise)}</td>
                  <td className={num}>{rupees(l.balancePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
      <p className={cn(HINT, 'px-5 py-4')}>
        {book.linesOmitted > 0
          ? `${book.linesOmitted} more movements are in the totals above. `
          : ''}
        A payment is dated the day you received it. The business paid you directly; the platform
        holds none of this money.
      </p>
    </ListCard>
  );
}
