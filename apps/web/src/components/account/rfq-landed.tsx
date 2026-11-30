// TD-03 on an RFQ's page (docs/design/rfqs.md §10.2, §10.3), in the site's look: the BOQ rows the
// request does not ask for, with why; and the chosen bids' landed cost (goods with GST, each
// seller's freight shared among its items, each BOQ row's part), with the order form that sends
// back the bids and the amount shown. Server-rendered forms: nothing here needs scripts.
import { cn } from '@brand/site-ui';
import { orderRfq } from '../../app/account/(signed-in)/rfqs/actions';
import { calendarDay, rupees } from '../../lib/account/format';
import { problemText, quotedOrder, rowReasonText, rowsOf } from '../../lib/account/rfq-compare';
import type { RfqCompareView, RfqQuoteView, RfqView } from '../../lib/account/types';
import { tradeRfqs } from '../../i18n/messages/trade-rfqs';
import { requestLocale, serverT } from '../../i18n/server';
import { cta, HINT } from '../ds/styles';
import { Breakdown, Bullets, FORM, Muted, Notice, TABLE, TableBox } from './ds';
import { WhoTakes } from './rfq-view';

/** The BOQ's rows this request does not ask for, each with why (§10.2: none left out unseen). */
export function RfqBoqRows({ compared }: { compared: RfqCompareView | null }) {
  const t = serverT(tradeRfqs);
  const locale = requestLocale();
  const left = (compared?.rows ?? []).filter((r) => r.lineNo === null);
  if (!compared || compared.rows.length === 0) return null;
  if (left.length === 0) return <Muted>{t('everyRowAsked')}</Muted>;
  return (
    <Bullets
      items={left.map((r) =>
        t('rowNotAsked', {
          n: r.rowNo,
          item: r.item,
          why: rowReasonText(r, locale) ?? '',
        }),
      )}
    />
  );
}

function LandedTable({ rfq, quote }: { rfq: RfqView; quote: RfqQuoteView }) {
  const t = serverT(tradeRfqs);
  const describe = (lineNo: number) => rfq.lines.find((l) => l.lineNo === lineNo)?.description;
  return (
    <TableBox label={t('landedTitle')}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{t('landedTitle')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('itemColumn')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('seller')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('withGst')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('freightShare')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('landed')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('landedEach')}
            </th>
          </tr>
        </thead>
        <tbody>
          {quote.lines.map((l) => (
            <tr key={l.lineNo}>
              <td className={TABLE.td}>
                {t('itemHeading', { n: l.lineNo, line: describe(l.lineNo) ?? '' })}
              </td>
              <td className={TABLE.td}>{l.sellerName}</td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.goodsPaise)}</td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {rupees(BigInt(l.freightPaise) + BigInt(l.freightGstPaise))}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.landedPaise)}</td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.unitLandedPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** Each line's landed cost by its BOQ rows (the row's item and room as the BOQ has them). */
function RowShares({ quote, compared }: { quote: RfqQuoteView; compared: RfqCompareView | null }) {
  const t = serverT(tradeRfqs);
  const items = quote.lines.flatMap((l) =>
    rowsOf(l, compared).map((r) =>
      r.room
        ? t('rowLandedRoom', {
            n: r.rowNo,
            item: r.item ?? '',
            room: r.room,
            amount: rupees(r.landedPaise),
          })
        : t('rowLanded', { n: r.rowNo, item: r.item ?? '', amount: rupees(r.landedPaise) }),
    ),
  );
  return items.length > 0 ? <Bullets items={items} /> : null;
}

/**
 * The chosen bids' landed cost, or why they cannot be priced now; and the order form carrying the
 * bids as priced and the amount shown, so a change since is refused and shown again.
 */
export function RfqLanded({
  rfq,
  quote,
  compared,
  attempt,
}: {
  rfq: RfqView;
  quote: RfqQuoteView;
  compared: RfqCompareView | null;
  attempt: string;
}) {
  const t = serverT(tradeRfqs);
  const locale = requestLocale();
  if (!quote.ready || !quote.totals) {
    return (
      <Notice tone="warning">
        {t('notPriced')}
        <Bullets
          items={quote.problems.map((p) =>
            t('lineProblem', { n: p.lineNo, why: problemText(p.problems, locale) ?? '' }),
          )}
        />
      </Notice>
    );
  }
  const totals = quote.totals;
  const order = quotedOrder(quote);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <LandedTable rfq={rfq} quote={quote} />
      <RowShares quote={quote} compared={compared} />
      <Bullets
        items={quote.consignments.map((c) =>
          c.promisedDate
            ? t('consignmentBy', {
                seller: c.sellerName,
                freight: rupees(BigInt(c.freightPaise) + BigInt(c.freightGstPaise)),
                date: calendarDay(c.promisedDate),
              })
            : t('consignment', {
                seller: c.sellerName,
                freight: rupees(BigInt(c.freightPaise) + BigInt(c.freightGstPaise)),
              }),
        )}
      />
      <Breakdown
        framed
        label={t('landedTotals')}
        rows={[
          { key: 'goods', label: t('goodsWithGst'), value: rupees(totals.goodsPaise) },
          { key: 'freight', label: t('freight'), value: rupees(totals.freightPaise) },
          { key: 'freight-gst', label: t('freightGst'), value: rupees(totals.freightGstPaise) },
        ]}
        total={{ label: t('landedTotal'), value: rupees(totals.totalPaise) }}
      />
      <p className={HINT}>{t('landedBasis')}</p>
      {rfq.status === 'open' ? (
        <form action={orderRfq} className={FORM}>
          <input type="hidden" name="rfqId" value={rfq.id} />
          <input type="hidden" name="attempt" value={attempt} />
          {order.expectedPayPaise ? (
            <input type="hidden" name="expectedPayPaise" value={order.expectedPayPaise} />
          ) : null}
          {order.choices.map((c) => (
            <span key={c.lineNo} hidden>
              <input type="hidden" name="lineNo" value={c.lineNo} />
              <input type="hidden" name={`line-${c.lineNo}`} value={c.bidId} />
              <input type="hidden" name={`version-${c.lineNo}`} value={c.bidVersion} />
            </span>
          ))}
          <WhoTakes />
          <p className={HINT}>{t('payHint')}</p>
          <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
            {t('orderAtLanded', { amount: rupees(totals.totalPaise) })}
          </button>
        </form>
      ) : null}
    </div>
  );
}
