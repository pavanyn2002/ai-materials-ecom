// Scheduled reorders as the buyer sees them (docs/design/trade-extras.md E3, §3), in the site's
// look (TF-UI-40): the list with each one's schedule, next day and state in words; one priced now
// at its place, with what cannot be bought; the schedule's fields; and its actions: change, pause
// or resume, end, to the cart.
import { cn } from '@brand/site-ui';
import {
  cartReorder,
  changeReorder,
  endReorder,
  setReorderStatus,
} from '../../app/account/(signed-in)/reorders/actions';
import { ordersReorderView } from '../../i18n/messages/orders-reorder-view';
import { requestLocale, serverT } from '../../i18n/server';
import { calendarDay, rupees, TONE_BADGE } from '../../lib/account/format';
import {
  MAX_DAY_OF_MONTH,
  MAX_EVERY_WEEKS,
  MAX_REORDER_NAME,
  reorderStatus,
  scheduleText,
  type PricedReorder,
  type Reorder,
} from '../../lib/account/trade-extras';
import { CHECK_BOX, CONTROL, cta, FIELD, HINT } from '../ds/styles';
import {
  CHOICE,
  Disclosure,
  EmptyState,
  FORM,
  GROUP,
  GROUP_LEGEND,
  Muted,
  Panel,
  RecordList,
  TABLE,
  TableBox,
} from './ds';

/** A number field of the schedule: short, under its choice. */
// i18n-ignore: class names
const SHORT_FIELD = cn(FIELD, 'pl-7 sm:max-w-xs');

/** Its name, and every so many weeks or a day of the month (E3). */
export function ScheduleFields({ reorder }: { reorder?: Reorder }) {
  const t = serverT(ordersReorderView);
  const monthly = reorder?.schedule.cadence === 'monthly';
  return (
    <>
      <label className={FIELD}>
        <span>{t('nameIt')}</span>
        <input
          className={CONTROL}
          name="name"
          required
          maxLength={MAX_REORDER_NAME}
          defaultValue={reorder?.name ?? ''}
          placeholder={t('namePlaceholder')}
        />
      </label>
      <fieldset className={GROUP}>
        <legend className={GROUP_LEGEND}>{t('whenBack')}</legend>
        <label className={CHOICE}>
          <input
            className={CHECK_BOX}
            type="radio"
            name="cadence"
            value="weeks"
            defaultChecked={!monthly}
          />
          <span>{t('everyFewWeeks')}</span>
        </label>
        <label className={SHORT_FIELD}>
          <span>{t('everyHowMany', { max: MAX_EVERY_WEEKS })}</span>
          <input
            className={CONTROL}
            type="number"
            name="everyWeeks"
            min={1}
            max={MAX_EVERY_WEEKS}
            step={1}
            inputMode="numeric"
            defaultValue={reorder?.schedule.everyWeeks ?? 2}
          />
        </label>
        <label className={CHOICE}>
          <input
            className={CHECK_BOX}
            type="radio"
            name="cadence"
            value="monthly"
            defaultChecked={monthly}
          />
          <span>{t('onceMonth')}</span>
        </label>
        <label className={SHORT_FIELD}>
          <span>{t('whichDay', { max: MAX_DAY_OF_MONTH })}</span>
          <input
            className={CONTROL}
            type="number"
            name="dayOfMonth"
            min={1}
            max={MAX_DAY_OF_MONTH}
            step={1}
            inputMode="numeric"
            defaultValue={reorder?.schedule.dayOfMonth ?? 1}
          />
        </label>
      </fieldset>
    </>
  );
}

export function ReorderList({ reorders }: { reorders: readonly Reorder[] }) {
  const t = serverT(ordersReorderView);
  const locale = requestLocale();
  if (reorders.length === 0) {
    return <EmptyState title={t('noneTitle')}>{t('noneBody')}</EmptyState>;
  }
  return (
    <RecordList
      label={t('listLabel')}
      rows={reorders.map((r) => {
        const status = reorderStatus(r.status, locale);
        const next =
          r.status === 'active' ? ` · ${t('nextOn', { date: calendarDay(r.nextOn) })}` : '';
        const items = t('items', { n: r.lines.length });
        return {
          key: r.id,
          href: `/account/reorders/${r.id}`,
          title: r.name,
          meta: `${scheduleText(r.schedule, locale)} · ${items} · ${r.city}${next}`,
          status: { label: status.label, tone: TONE_BADGE[status.tone] },
        };
      })}
    />
  );
}

/** E3: each line priced now for its business at its place, and what cannot be bought. */
export function PricedLines({
  priced,
  skipped,
}: {
  priced: PricedReorder;
  /** The items the cart just refused. */
  skipped: readonly string[];
}) {
  const t = serverT(ordersReorderView);
  const caption =
    priced.unavailable > 0
      ? t('pricedCaptionSome', {
          city: priced.reorder.city,
          n: priced.available,
          unavailable: priced.unavailable,
        })
      : t('pricedCaption', { city: priced.reorder.city, n: priced.available });
  return (
    <TableBox label={caption}>
      <table className={TABLE.table}>
        <caption className="caption-top px-4 py-3 text-left text-sm text-ink-muted">
          {caption}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('item')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('quantity')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('beforeGst')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {priced.lines.map((l) => (
            <tr key={l.variantId} data-problem={l.problem ? '' : undefined}>
              <th scope="row" className={TABLE.rowHead}>
                {l.title ?? t('noLongerOnSale')}
                <span className="block text-xs font-normal [overflow-wrap:anywhere] text-ink-muted">
                  {[
                    l.sku ? t('sku', { sku: l.sku }) : null,
                    l.tierDiscountBps > 0
                      ? t('tradePrice', { percent: l.tierDiscountBps / 100 })
                      : null,
                    l.problem || skipped.includes(l.variantId) ? t('cannotBuy') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </th>
              <td className={cn(TABLE.td, TABLE.num)}>{l.quantity}</td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {l.taxablePaise === null ? '—' : rupees(l.taxablePaise)}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {l.totalPaise === null ? '—' : rupees(l.totalPaise)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={cn(TABLE.foot, 'text-left')}>
              {t('whatCanBeBought')}
            </th>
            <td className={TABLE.foot} />
            <td className={cn(TABLE.foot, TABLE.num)}>{rupees(priced.totals.taxablePaise)}</td>
            <td className={cn(TABLE.foot, TABLE.num)}>{rupees(priced.totals.goodsPaise)}</td>
          </tr>
        </tfoot>
      </table>
    </TableBox>
  );
}

const Id = ({ reorder }: { reorder: Reorder }) => (
  <input type="hidden" name="reorderId" value={reorder.id} />
);

export function ReorderActions({ reorder }: { reorder: Reorder }) {
  if (reorder.status === 'ended') return null;
  const t = serverT(ordersReorderView);
  return (
    <Panel id="reorder-actions" title={t('whatNext')}>
      <form action={cartReorder} className="flex flex-wrap items-center gap-3">
        <Id reorder={reorder} />
        <button type="submit" className={cta('signal', 'lg')}>
          {t('addToCart')}
        </button>
        <span className={HINT}>{t('addToCartHint')}</span>
      </form>
      <Disclosure summary={t('changeSummary')}>
        <form action={changeReorder} className={FORM}>
          <Id reorder={reorder} />
          <ScheduleFields reorder={reorder} />
          <button type="submit" className={cn(cta('outline', 'sm'), 'self-start')}>
            {t('saveChanges')}
          </button>
        </form>
      </Disclosure>
      <form action={setReorderStatus}>
        <Id reorder={reorder} />
        <input
          type="hidden"
          name="status"
          value={reorder.status === 'active' ? 'paused' : 'active'}
        />
        <button type="submit" className={cta('outline', 'sm')}>
          {reorder.status === 'active' ? t('pause') : t('resume')}
        </button>
      </form>
      <Disclosure summary={t('endSummary')}>
        <Muted>{t('endHint')}</Muted>
        <form action={endReorder}>
          <Id reorder={reorder} />
          <button type="submit" className={cta('danger', 'sm')}>
            {t('endForGood')}
          </button>
        </form>
      </Disclosure>
    </Panel>
  );
}
