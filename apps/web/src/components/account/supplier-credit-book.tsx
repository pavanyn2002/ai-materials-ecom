// A supplier's credit account's statement as its buying business sees it (docs/design/
// supplier-credit.md §12; TD-17): the month to show, what the business owed at its start and end,
// what was ordered on credit, given back, paid and reversed, and each movement with what was owed
// after it. core-api works out every figure; this only says it.
import { cn } from '@brand/site-ui';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { tradeSupplierCredit } from '../../i18n/messages/trade-supplier-credit';
import { serverT } from '../../i18n/server';
import { day, rupees } from '../../lib/account/format';
import {
  BOOK_KIND_KEYS,
  BOOK_KINDS,
  BOOK_LINE_KEYS,
  bookBalance,
  type CreditBook,
} from '../../lib/account/supplier-credit';
import { monthText, statementMonths } from '../../lib/account/trade-extras';
import { FIELD_ROW, Muted, Panel, TABLE, TableBox } from './ds';

export function SupplierCreditBook({
  book,
  month,
  orgId,
  supplier,
  business,
  brand,
}: {
  book: CreditBook;
  month: string;
  orgId: string;
  supplier: string;
  business: string;
  brand: string;
}) {
  const t = serverT(tradeSupplierCredit);
  const balance = (paise: string) => {
    const b = bookBalance(paise);
    return t(b.key, { supplier, amount: rupees(b.amountPaise) });
  };
  const num = cn(TABLE.td, TABLE.num);
  const name = monthText(month);
  return (
    <Panel
      id="statement"
      title={t('book.title')}
      lede={t('book.lede', { business, supplier })}
      data-slot="supplier-credit-statement"
    >
      <form method="get" action="#statement" className={FIELD_ROW}>
        <input type="hidden" name="for" value={orgId} />
        <label className={FIELD}>
          <span>{t('book.month')}</span>
          <select className={CONTROL} name="month" defaultValue={month}>
            {statementMonths(month).map((m) => (
              <option key={m} value={m}>
                {monthText(m)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={`${cta('outline', 'sm')} self-end`}>
          {t('book.show')}
        </button>
      </form>
      <TableBox label={t('book.summary')}>
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{t('book.summary')}</caption>
          <tbody>
            <tr>
              <th scope="row" className={TABLE.td}>
                {t('book.opening', { month: name })}
                <br />
                <span className="text-xs font-normal text-ink-muted">
                  {balance(book.openingPaise)}
                </span>
              </th>
              <td className={num}>{rupees(book.openingPaise)}</td>
            </tr>
            {BOOK_KINDS.map((k) => (
              <tr key={k}>
                <th scope="row" className={cn(TABLE.td, 'font-normal')}>
                  {t(BOOK_KIND_KEYS[k])}
                </th>
                <td className={num}>{rupees(book.totals[k])}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className={TABLE.td}>
                {t('book.closing', { month: name })}
                <br />
                <span className="text-xs font-normal text-ink-muted">
                  {balance(book.closingPaise)}
                </span>
              </th>
              <td className={cn(num, 'font-semibold')}>{rupees(book.closingPaise)}</td>
            </tr>
          </tbody>
        </table>
      </TableBox>
      {book.lines.length === 0 ? (
        <Muted>{t('book.empty', { month: name })}</Muted>
      ) : (
        <TableBox label={t('book.linesLabel')}>
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>{t('book.linesLabel')}</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  {t('book.col.day')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('book.col.movement')}
                </th>
                <th scope="col" className={cn(TABLE.th, TABLE.num)}>
                  {t('book.col.amount')}
                </th>
                <th scope="col" className={cn(TABLE.th, TABLE.num)}>
                  {t('book.col.after')}
                </th>
              </tr>
            </thead>
            <tbody>
              {book.lines.map((l) => (
                <tr key={l.id} data-kind={l.kind}>
                  <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(l.occurredAt)}</td>
                  <td className={TABLE.td}>
                    {t(BOOK_LINE_KEYS[l.kind])}
                    <br />
                    <code className="font-mono text-xs break-all">
                      {l.orderId ?? l.paymentId ?? l.ref}
                    </code>
                  </td>
                  <td className={num}>{rupees(l.amountPaise)}</td>
                  <td className={num}>{rupees(l.balancePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
      {book.linesOmitted > 0 ? <Muted>{t('book.omitted', { n: book.linesOmitted })}</Muted> : null}
      <Muted>{t('book.hint', { supplier, brand })}</Muted>
    </Panel>
  );
}
