// A buyer's RFQs as they render (docs/design/rfqs.md §4), in the site's look (TF-UI-40): the list,
// the request form (a SKU, or words and a category, per row), and one RFQ with its bids compared
// line by line, a choice per line and the order form. Server-rendered forms: nothing here needs
// scripts. TD-03 (§10.2): with the comparison, each bid also shows its goods with GST, its stock as
// counted and where it ships from, and the choice can be priced with its freight first.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import {
  askRfqApproval,
  cancelRfq,
  orderRfq,
  postRfq,
  quoteRfq,
} from '../../app/account/(signed-in)/rfqs/actions';
import { calendarDay, day, moment, rupees, TONE_BADGE } from '../../lib/account/format';
import {
  canOrder,
  comparison,
  earliestWantedBy,
  lineText,
  MAX_RFQ_QUANTITY,
  MAX_RFQ_ROWS,
  rfqCounts,
  rfqStatus,
  type BidOption,
} from '../../lib/account/rfqs';
import { MAX_APPROVAL_NOTE } from '../../lib/account/purchase-approvals';
import type { BidPick } from '../../lib/account/rfq-compare';
import type { RfqCompareView, RfqView } from '../../lib/account/types';
import { tradeRfqs } from '../../i18n/messages/trade-rfqs';
import { requestLocale, serverT } from '../../i18n/server';
import { CHECK_BOX, CONTROL, cta, FIELD, HINT } from '../ds/styles';
import {
  CHOICE,
  EmptyState,
  FIELD_ROW,
  FIELD_ROW_3,
  FORM,
  Facts,
  GROUP,
  GROUP_LEGEND,
  INLINE_LINK,
  Muted,
  RecordList,
  SUBHEAD,
  StatusBadge,
  Surface,
  TABLE,
  TableBox,
} from './ds';

export function RfqStatus({ status }: { status: RfqView['status'] }) {
  return <StatusBadge {...rfqStatus(status, requestLocale())} />;
}

export function RfqList({ rfqs }: { rfqs: readonly RfqView[] }) {
  const t = serverT(tradeRfqs);
  const locale = requestLocale();
  if (rfqs.length === 0) {
    return <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>;
  }
  return (
    <RecordList
      label={t('listLabel')}
      rows={rfqs.map((rfq) => {
        const status = rfqStatus(rfq.status, locale);
        return {
          key: rfq.id,
          href: `/account/rfqs/${rfq.id}`,
          title: t('wantedBy', { city: rfq.city, date: calendarDay(rfq.wantedBy) }),
          meta: t('asked', { counts: rfqCounts(rfq, locale), date: day(rfq.createdAt) }),
          status: { label: status.label, tone: TONE_BADGE[status.tone] },
        };
      })}
    />
  );
}

export interface RfqAddress {
  id: string;
  label: string;
  line1: string;
  city: string;
  pincode: string;
  isDefault: boolean;
}

export interface RfqCategory {
  id: string;
  name: string;
}

function RequestRow({ i, categories }: { i: number; categories: readonly RfqCategory[] }) {
  const t = serverT(tradeRfqs);
  return (
    <fieldset className={GROUP}>
      <legend className={GROUP_LEGEND}>{t('item', { n: i + 1 })}</legend>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
        <label className={FIELD}>
          <span>{t('sku')}</span>
          <input className={CONTROL} name={`sku-${i}`} maxLength={64} autoComplete="off" />
        </label>
        <label className={FIELD}>
          <span>{t('describe')}</span>
          <input
            className={CONTROL}
            name={`description-${i}`}
            maxLength={300}
            placeholder={t('describePlaceholder')}
          />
        </label>
        <label className={FIELD}>
          <span>{t('category')}</span>
          <select className={CONTROL} name={`category-${i}`} defaultValue="">
            <option value="">{t('chooseOne')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('quantity')}</span>
          <input
            className={CONTROL}
            name={`quantity-${i}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_RFQ_QUANTITY}
            step={1}
          />
        </label>
        <label className={FIELD}>
          <span>{t('unit')}</span>
          <input
            className={CONTROL}
            name={`unit-${i}`}
            maxLength={30}
            placeholder={t('unitPlaceholder')}
          />
        </label>
      </div>
    </fieldset>
  );
}

export function DeliverTo({ addresses }: { addresses: readonly RfqAddress[] }) {
  const t = serverT(tradeRfqs);
  const preferred = (addresses.find((a) => a.isDefault) ?? addresses[0])!.id;
  return (
    <fieldset className={GROUP}>
      <legend className={GROUP_LEGEND}>{t('deliverTo')}</legend>
      <div className="flex min-w-0 flex-col">
        {addresses.map((a) => (
          <label key={a.id} className={CHOICE}>
            <input
              className={CHECK_BOX}
              type="radio"
              name="addressId"
              value={a.id}
              defaultChecked={a.id === preferred}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {a.label}: {a.line1}, {a.city} {a.pincode}
            </span>
          </label>
        ))}
      </div>
      <Muted>
        <Link href="/account/addresses" className={INLINE_LINK}>
          {t('changeAddress')}
        </Link>
      </Muted>
    </fieldset>
  );
}

export function RfqRequestForm({
  addresses,
  categories,
  rows,
  attempt,
  now = new Date(),
}: {
  addresses: readonly RfqAddress[];
  categories: readonly RfqCategory[];
  rows: number;
  attempt: string;
  now?: Date;
}) {
  const t = serverT(tradeRfqs);
  if (addresses.length === 0) {
    return (
      <EmptyState
        title={t('addressFirstTitle')}
        action={
          <Link href="/account/addresses" className={cta('outline', 'sm')}>
            {t('addAddress')}
          </Link>
        }
      >
        {t('addressFirstText')}
      </EmptyState>
    );
  }
  return (
    <Surface>
      <form action={postRfq} className={FORM}>
        <input type="hidden" name="attempt" value={attempt} />
        <DeliverTo addresses={addresses} />
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>{t('wantedByLabel')}</span>
            <input
              className={CONTROL}
              name="wantedBy"
              type="date"
              min={earliestWantedBy(now)}
              required
            />
          </label>
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <RequestRow key={i} i={i} categories={categories} />
        ))}
        {rows < MAX_RFQ_ROWS ? (
          <Muted>
            {t.rich('moreRows', {
              n: MAX_RFQ_ROWS,
              link: (chunks) => (
                <Link href={`/account/rfqs/new?rows=${MAX_RFQ_ROWS}`} className={INLINE_LINK}>
                  {chunks}
                </Link>
              ),
            })}
          </Muted>
        ) : null}
        <label className={FIELD}>
          <span>{t('sellerNote')}</span>
          <textarea
            className={CONTROL}
            name="note"
            rows={3}
            maxLength={1000}
            placeholder={t('sellerNotePlaceholder')}
          />
        </label>
        <p className={HINT}>{t('privacyHint')}</p>
        <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
          {t('askForBids')}
        </button>
      </form>
    </Surface>
  );
}

export function RfqFacts({ rfq }: { rfq: RfqView }) {
  const t = serverT(tradeRfqs);
  return (
    <Facts
      items={[
        { key: 'wanted', label: t('wantedByLabel'), value: calendarDay(rfq.wantedBy) },
        { key: 'closes', label: t('bidsUntil'), value: moment(rfq.closesAt) },
        { key: 'where', label: t('deliverTo'), value: `${rfq.city} ${rfq.pincode}` },
        ...(rfq.note ? [{ key: 'note', label: t('yourNote'), value: rfq.note }] : []),
      ]}
    />
  );
}

function BidRow({
  option,
  lineNo,
  choosing,
  picked,
}: {
  option: BidOption;
  lineNo: number;
  choosing: boolean;
  picked: boolean;
}) {
  const t = serverT(tradeRfqs);
  return (
    <tr>
      {choosing ? (
        <td className={TABLE.td}>
          {option.acceptable ? (
            <input
              className={cn(CHECK_BOX, 'mt-0 size-5')}
              type="radio"
              name={`line-${lineNo}`}
              value={option.bidId}
              defaultChecked={picked}
              aria-label={t('chooseBid', { seller: option.sellerName, n: lineNo })}
            />
          ) : null}
        </td>
      ) : null}
      <td className={TABLE.td}>
        {option.sellerName}
        {option.tag ? <em> · {option.tag}</em> : null}
        {option.problem && !option.tag ? <em> · {option.problem}</em> : null}
      </td>
      <td className={cn(TABLE.td, TABLE.num)}>{rupees(option.unitPricePaise)}</td>
      <td className={cn(TABLE.td, TABLE.num)}>{rupees(option.linePaise)}</td>
      <td className={cn(TABLE.td, TABLE.num)}>
        {option.goodsPaise ? rupees(option.goodsPaise) : null}
      </td>
      <td className={TABLE.td}>
        {option.stock}
        {option.originCity ? <Muted>{t('shipsFrom', { city: option.originCity })}</Muted> : null}
      </td>
      <td className={cn(TABLE.td, 'whitespace-nowrap')}>{calendarDay(option.deliveryBy)}</td>
      <td className={cn(TABLE.td, 'whitespace-nowrap')}>{moment(option.validUntil)}</td>
    </tr>
  );
}

/**
 * A price column's head wraps between its words: kept on one line, "Unit price, before GST" made
 * its column so wide that a phone's first screen of the (sideways-scrolling) table showed no price.
 */
// i18n-ignore: class names
const PRICE_HEAD = cn(TABLE.th, TABLE.num, 'whitespace-normal');

function BidsTable({
  heading,
  line,
  options,
  choosing,
  pickedBid,
}: ReturnType<typeof comparison>[number] & {
  heading: string;
  choosing: boolean;
  pickedBid: string | null;
}) {
  const t = serverT(tradeRfqs);
  if (options.length === 0) return <Muted>{t('noBids')}</Muted>;
  return (
    <TableBox label={heading}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{heading}</caption>
        <thead>
          <tr>
            {choosing ? (
              <th scope="col" className={TABLE.th}>
                {t('choose')}
              </th>
            ) : null}
            <th scope="col" className={TABLE.th}>
              {t('seller')}
            </th>
            <th scope="col" className={PRICE_HEAD}>
              {t('unitPrice')}
            </th>
            <th scope="col" className={PRICE_HEAD}>
              {t('forQuantity', { quantity: line.quantity.toLocaleString('en-IN') })}
            </th>
            <th scope="col" className={PRICE_HEAD}>
              {t('withGst')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('stock')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('deliversBy')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('bidStands')}
            </th>
          </tr>
        </thead>
        <tbody>
          {options.map((o) => (
            <BidRow
              key={o.bidId}
              option={o}
              lineNo={line.lineNo}
              choosing={choosing}
              picked={o.bidId === pickedBid}
            />
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function LineBids({
  line,
  options,
  choosing,
  pickedBid,
}: ReturnType<typeof comparison>[number] & { choosing: boolean; pickedBid: string | null }) {
  const t = serverT(tradeRfqs);
  const heading = t('itemHeading', { n: line.lineNo, line: lineText(line, requestLocale()) });
  const table = (
    <BidsTable
      heading={heading}
      line={line}
      options={options}
      choosing={choosing}
      pickedBid={pickedBid}
    />
  );
  const rows = line.sources.map((s) => s.rowNo);
  if (!choosing) {
    return (
      <section aria-label={heading} className="flex min-w-0 flex-col gap-3">
        <h3 className={SUBHEAD}>{heading}</h3>
        {rows.length > 0 ? <Muted>{t('boqRows', { rows: rows.join(', ') })}</Muted> : null}
        {table}
      </section>
    );
  }
  return (
    <fieldset className={GROUP}>
      <legend className={GROUP_LEGEND}>{heading}</legend>
      <input type="hidden" name="lineNo" value={line.lineNo} />
      {rows.length > 0 ? <Muted>{t('boqRows', { rows: rows.join(', ') })}</Muted> : null}
      {table}
      <label className={CHOICE}>
        <input
          className={CHECK_BOX}
          type="radio"
          name={`line-${line.lineNo}`}
          value="none"
          defaultChecked={!options.some((o) => o.acceptable && o.bidId === pickedBid)}
        />
        <span>{t('leaveItemOut')}</span>
      </label>
    </fieldset>
  );
}

export function WhoTakes() {
  const t = serverT(tradeRfqs);
  return (
    <fieldset className={GROUP}>
      <legend className={GROUP_LEGEND}>{t('whoTakes')}</legend>
      <div className={FIELD_ROW_3}>
        <label className={FIELD}>
          <span>{t('theirName')}</span>
          <input
            className={CONTROL}
            name="contactName"
            autoComplete="name"
            maxLength={100}
            required
          />
        </label>
        <label className={FIELD}>
          <span>{t('theirMobile')}</span>
          <input
            className={CONTROL}
            name="contactPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            maxLength={14}
            required
          />
        </label>
        <label className={FIELD}>
          <span>{t('floor')}</span>
          <input className={CONTROL} name="floor" maxLength={100} />
        </label>
      </div>
      <label className={FIELD}>
        <span>{t('carrierNote')}</span>
        <textarea
          className={CONTROL}
          name="note"
          rows={2}
          maxLength={500}
          placeholder={t('carrierNotePlaceholder')}
        />
      </label>
    </fieldset>
  );
}

/**
 * The bids line by line; while the RFQ is open with a bid standing, a choice per line, its landed
 * cost (TD-03) and the order. `picked` is the choice priced last, chosen again here.
 */
export function RfqComparison({
  rfq,
  attempt,
  compared = null,
  picked = [],
}: {
  rfq: RfqView;
  attempt: string;
  compared?: RfqCompareView | null;
  picked?: readonly BidPick[];
}) {
  const t = serverT(tradeRfqs);
  const lines = comparison(rfq, requestLocale(), compared);
  const choosing = canOrder(rfq);
  const pickedOf = (lineNo: number) => picked.find((p) => p.lineNo === lineNo)?.bidId ?? null;
  const shown = lines.map((l) => (
    <LineBids key={l.line.lineNo} {...l} choosing={choosing} pickedBid={pickedOf(l.line.lineNo)} />
  ));
  if (!choosing) return <div className="flex min-w-0 flex-col gap-6">{shown}</div>;
  return (
    <form action={orderRfq} className={FORM}>
      <input type="hidden" name="rfqId" value={rfq.id} />
      <input type="hidden" name="attempt" value={attempt} />
      {shown}
      <p className={HINT}>{t('landedHint')}</p>
      <button
        type="submit"
        formAction={quoteRfq}
        formNoValidate
        className={cn(cta('outline', 'md'), 'self-start')}
      >
        {t('seeLanded')}
      </button>
      {rfq.buyerOrgId ? (
        <fieldset className={GROUP}>
          <legend className={GROUP_LEGEND}>{t('askApproval')}</legend>
          <input type="hidden" name="orgId" value={rfq.buyerOrgId} />
          <p className={HINT}>{t('approvalHint')}</p>
          <label className={FIELD}>
            <span>{t('approvalNote')}</span>
            <textarea
              className={CONTROL}
              name="approvalNote"
              rows={2}
              maxLength={MAX_APPROVAL_NOTE}
            />
          </label>
          <button
            type="submit"
            formAction={askRfqApproval}
            formNoValidate
            className={cn(cta('outline', 'md'), 'self-start')}
          >
            {t('askApproval')}
          </button>
        </fieldset>
      ) : null}
      <WhoTakes />
      <p className={HINT}>{t('payHint')}</p>
      <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
        {t('order')}
      </button>
    </form>
  );
}

/** Where the RFQ's order is, or cancelling it while it takes bids. */
export function RfqNext({ rfq }: { rfq: RfqView }) {
  const t = serverT(tradeRfqs);
  if (rfq.checkoutId && (rfq.status === 'ordering' || rfq.status === 'ordered')) {
    return (
      <p>
        <Link href={`/account/orders/${rfq.checkoutId}`} className={cta('signal', 'md')}>
          {rfq.status === 'ordering' ? t('payForOrder') : t('seeOrder')}
        </Link>
      </p>
    );
  }
  if (rfq.status !== 'open') return null;
  return (
    <form action={cancelRfq}>
      <input type="hidden" name="rfqId" value={rfq.id} />
      <button type="submit" className={cta('outline', 'sm')}>
        {t('cancel')}
      </button>
    </form>
  );
}
