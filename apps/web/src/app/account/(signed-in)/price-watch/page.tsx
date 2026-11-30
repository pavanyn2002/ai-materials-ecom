// The account's price watch (docs/design/price-watch.md §7; TP-07): with `?variant=` from a
// product page, that product's weekly price from orders on the platform and a form to watch it;
// then the prices the person watches with their latest week, and the alerts the weekly check wrote.
import type { Metadata } from 'next';
import { AccountHead, AccountPage, Notice, Panel } from '../../../../components/account/ds';
import { CONTROL, FIELD, cta } from '../../../../components/ds/styles';
import { libAccountPriceWatch } from '../../../../i18n/messages/lib-account-price-watch';
import { getLocale, getT } from '../../../../i18n/server';
import { alertText, pointText, VARIANT_ID, watchNotice } from '../../../../lib/account/price-watch';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { readAlert, startWatch, stopWatch } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(libAccountPriceWatch);
  return { title: t('metaTitle') };
}

/** The launch city, when the link names none. */
// i18n-ignore: a city name, the API's query value (the form shows it as entered)
const DEFAULT_CITY = 'Bengaluru';
const OK = new Set(['started', 'stopped', 'read']);

export default async function PriceWatchPage({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string; city?: string; notice?: string }>;
}) {
  const [query, t, locale] = await Promise.all([
    searchParams,
    getT(libAccountPriceWatch),
    getLocale(),
  ]);
  const customer = await requireCustomer('/account/price-watch');
  const api = coreApi(customer.token);
  const variant = query.variant && VARIANT_ID.test(query.variant) ? query.variant : null;
  const city = (query.city ?? DEFAULT_CITY).trim().slice(0, 100) || DEFAULT_CITY;
  const [mine, history] = await Promise.all([
    api.GET('/v1/price-watches').then((r) => r.data ?? { watches: [], alerts: [] }),
    variant
      ? api
          .GET('/v1/commerce/price-history', {
            params: { query: { variantId: variant, city, weeks: 26 } },
          })
          .then((r) => r.data?.points ?? [])
          .catch(() => [])
      : Promise.resolve(null),
  ]);
  const notice = watchNotice(query.notice);
  return (
    <AccountPage>
      <AccountHead title={t('metaTitle')} lede={t('lede')} />
      {notice ? (
        <Notice tone={OK.has(notice) ? 'success' : 'danger'}>{t('notice', { notice })}</Notice>
      ) : null}
      {variant && history ? (
        <Panel id="history" title={t('historyTitle')}>
          {history.length === 0 ? <p className="text-sm">{t('noHistory')}</p> : null}
          <ul className="flex flex-col gap-1 text-sm">
            {history
              .slice(-8)
              .reverse()
              .map((p) => (
                <li key={p.week} data-shown={p.shown}>
                  {pointText(p, locale)}
                </li>
              ))}
          </ul>
          <form action={startWatch} className="flex flex-col gap-3">
            <h3 className="text-base font-semibold text-ink">{t('watchTitle')}</h3>
            <input type="hidden" name="variantId" value={variant} />
            <label className={FIELD}>
              <span>{t('city')}</span>
              <input className={CONTROL} name="city" defaultValue={city} required maxLength={100} />
            </label>
            <label className={FIELD}>
              <span>{t('threshold')}</span>
              <input
                className={CONTROL}
                name="threshold"
                type="number"
                min={1}
                max={50}
                step="0.5"
                defaultValue={5}
                required
              />
            </label>
            <label className={FIELD}>
              <span>{t('label')}</span>
              <input className={CONTROL} name="label" maxLength={120} />
            </label>
            <button type="submit" className={`${cta('brand', 'md')} self-start`}>
              {t('start')}
            </button>
          </form>
        </Panel>
      ) : null}
      <Panel id="watches" title={t('watchesTitle')}>
        {mine.watches.length === 0 ? <p className="text-sm">{t('noWatches')}</p> : null}
        <ul className="flex flex-col gap-3 text-sm">
          {mine.watches.map((w) => (
            <li key={w.id} className="flex flex-col gap-1" data-slot="price-watch">
              <span className="font-semibold text-ink">
                {t('watchLine', {
                  title: w.label ?? w.title ?? w.variantId,
                  city: w.city,
                  percent: (w.thresholdBps / 100).toLocaleString('en-IN'),
                })}
              </span>
              <span className="text-ink-muted">
                {w.latest?.shown ? pointText(w.latest, locale) : t('noLatest')}
              </span>
              <form action={stopWatch}>
                <input type="hidden" name="watchId" value={w.id} />
                <button type="submit" className={cta('outline', 'sm')}>
                  {t('stop')}
                </button>
              </form>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel id="alerts" title={t('alertsTitle')}>
        {mine.alerts.length === 0 ? <p className="text-sm">{t('noAlerts')}</p> : null}
        <ul className="flex flex-col gap-2 text-sm">
          {mine.alerts.map((a) => (
            <li key={a.id} data-read={a.readAt ? 'true' : 'false'} className="flex flex-col gap-1">
              <span>{alertText(a, locale)}</span>
              {a.readAt ? null : (
                <form action={readAlert}>
                  <input type="hidden" name="alertId" value={a.id} />
                  <button type="submit" className={cta('outline', 'sm')}>
                    {t('markRead')}
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </AccountPage>
  );
}
