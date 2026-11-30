// A trade account's points (docs/design/growth.md G3, G4; R2-02): the balance and what it is
// worth, the next points to expire, the person's coupons still to use (a redemption's among
// them, one tap from the cart), the form to redeem, and the history in words. In the site's look
// (TF-UI-40). The section is no `data-ds` root, so the coupons it hosts may be legacy markup; each
// of its own parts is one.
import { cn } from '@brand/site-ui';
import { redeemTradePoints } from '../../app/account/(signed-in)/trade/actions';
import type { MyCoupon } from '../../lib/account/coupons';
import { day, rupees } from '../../lib/account/format';
import {
  canRedeem,
  pointReason,
  pointsMinGoods,
  pointsText,
  pointsWorth,
  recentMovements,
  signedPoints,
  MOVEMENTS_SHOWN,
  type PointsView,
} from '../../lib/account/points';
import { PUBLIC_SETTING_DEFAULTS } from '../../lib/public-settings';
import { tradePoints } from '../../i18n/messages/trade-points';
import { requestLocale, serverT } from '../../i18n/server';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { MyCoupons } from './my-coupons';
import { TABLE, TableBox } from './ds';

/** G4's settings in force: points pay at most 1/multiple of the goods; a coupon runs some days. */
interface PointsRules {
  multiple?: number;
  couponDays?: number;
}

function RedeemForm({
  points,
  multiple = PUBLIC_SETTING_DEFAULTS.pointsGoodsMultiple,
  couponDays = PUBLIC_SETTING_DEFAULTS.couponDays,
}: { points: PointsView } & PointsRules) {
  const t = serverT(tradePoints);
  const locale = requestLocale();
  const min = pointsText(points.minRedeemPoints, locale);
  if (!canRedeem(points)) {
    return (
      <p data-ds className={HINT}>
        {t('cannotRedeem', { min, balance: pointsText(points.balance, locale) })}
      </p>
    );
  }
  const example = pointsWorth(points.minRedeemPoints, points.pointValuePaise);
  return (
    <form data-ds action={redeemTradePoints} className="flex min-w-0 flex-col gap-3">
      <label className={cn(FIELD, 'sm:max-w-xs')}>
        <span>{t('pointsToUse')}</span>
        <input
          className={CONTROL}
          name="points"
          type="number"
          inputMode="numeric"
          min={points.minRedeemPoints}
          max={points.balance}
          step={1}
          defaultValue={points.balance}
          required
        />
      </label>
      <p className={HINT}>
        {t('redeemHint', {
          min,
          worth: rupees(example),
          multiple,
          goods: rupees(pointsMinGoods(points.minRedeemPoints, points.pointValuePaise, multiple)),
          days: couponDays,
        })}
      </p>
      <button type="submit" className={cn(cta('signal', 'md'), 'self-start')}>
        {t('makeCoupon')}
      </button>
    </form>
  );
}

function PointsHistory({ movements }: { movements: PointsView['movements'] }) {
  const t = serverT(tradePoints);
  const locale = requestLocale();
  if (movements.length === 0) {
    return (
      <p data-ds className={HINT}>
        {t('noPoints')}
      </p>
    );
  }
  const shown = recentMovements(movements);
  const caption =
    movements.length > shown.length ? t('historyLatest', { n: MOVEMENTS_SHOWN }) : t('history');
  return (
    <TableBox label={caption}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('when')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('what')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('points')}
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((m) => (
            <tr key={m.id}>
              <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(m.createdAt)}</td>
              <td className={TABLE.td}>{pointReason(m.reason, locale)}</td>
              <td
                className={cn(
                  TABLE.td,
                  TABLE.num,
                  'font-semibold',
                  m.delta < 0 ? 'text-danger-fg' : 'text-success-fg',
                )}
                data-sign={m.delta < 0 ? 'minus' : 'plus'}
              >
                {signedPoints(m.delta)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** The Trade page's points: balance, expiry, the coupons to use, redeeming and the history. */
export function TradePoints({
  points,
  coupons,
  multiple,
  couponDays,
}: {
  points: PointsView;
  coupons: readonly MyCoupon[];
} & PointsRules) {
  const t = serverT(tradePoints);
  const locale = requestLocale();
  return (
    <section
      id="points"
      aria-labelledby="points-title"
      className="m-0 flex min-w-0 flex-col gap-5 rounded-container border border-border bg-surface p-5 sm:p-6"
    >
      <h2
        id="points-title"
        className="m-0 font-heading text-lg leading-snug font-semibold text-ink sm:text-xl"
      >
        {t('title')}
      </h2>
      <div data-ds className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-ink-muted [&>span]:mr-2 [&>span]:font-heading [&>span]:text-3xl [&>span]:font-bold [&>span]:text-ink [&>span]:tabular-nums">
          {t.rich('balance', {
            points: pointsText(points.balance, locale),
            worth: rupees(pointsWorth(points.balance, points.pointValuePaise)),
            span: (chunks) => <span>{chunks}</span>,
          })}
        </p>
        {points.nextExpiry ? (
          <p className="text-sm text-warning-fg">
            {t('expiry', {
              points: pointsText(points.nextExpiry.points, locale),
              date: day(points.nextExpiry.at),
            })}
          </p>
        ) : null}
      </div>
      <MyCoupons coupons={coupons} level={3} />
      <RedeemForm points={points} multiple={multiple} couponDays={couponDays} />
      <PointsHistory movements={points.movements} />
      <p data-ds className={HINT}>
        {t('rules')}
      </p>
    </section>
  );
}
