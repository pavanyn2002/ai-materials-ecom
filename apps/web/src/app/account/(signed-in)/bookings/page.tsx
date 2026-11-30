// The customer's bookings (scheduling.md §4, FS-06): every upcoming consultation, inspection,
// visit and job booked for them, soonest first, each opening its own page (join, move, cancel);
// and a free video consultation they book themselves at one of the pool's free times.
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  Notice,
  Panel,
  RecordList,
} from '../../../../components/account/ds';
import { CONTROL, cta, FIELD } from '../../../../components/ds/styles';
import { accountBookings } from '../../../../i18n/messages/account-bookings';
import { getLocale, getT } from '../../../../i18n/server';
import {
  BOOKINGS_PATH,
  bookingTone,
  CONSULT_DAYS,
  MOVES_SHOWN,
  soonestFirst,
} from '../../../../lib/account/bookings';
import { bookingLabel, istToday, moment, TONE_BADGE } from '../../../../lib/account/format';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { projectsBooking } from '../../../../i18n/messages/projects-booking';
import { hasKey } from '../../../../i18n/catalogue';
import { bookConsultation } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountBookings);
  return { title: t('title') };
}

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const [locale, t, tb, { notice, error }] = await Promise.all([
    getLocale(),
    getT(accountBookings),
    getT(projectsBooking),
    searchParams,
  ]);
  const customer = await requireCustomer(BOOKINGS_PATH);
  const api = coreApi(customer.token);
  const now = new Date();
  const [listed, free] = await Promise.all([
    api.GET('/v1/scheduling/bookings').catch(() => null),
    // The pool's free times; an unreadable answer offers none rather than failing the page.
    api
      .GET('/v1/scheduling/slots', {
        params: { query: { type: 'consult', from: istToday(now), days: CONSULT_DAYS } },
      })
      .then((r) => r.data?.slots ?? [])
      .catch(() => []),
  ]);
  const bookings = listed?.data ? soonestFirst(listed.data.bookings) : null;
  const shownNotice = noticeText(notice, locale);
  return (
    <AccountPage>
      <AccountHead eyebrow={t('listLabel')} title={t('title')} lede={t('lede')} />
      {shownNotice ? <Notice tone="success">{shownNotice}</Notice> : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {bookings === null ? (
        <Notice tone="danger">{t('loadError')}</Notice>
      ) : bookings.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <RecordList
          label={t('listLabel')}
          rows={bookings.map((b) => {
            const status = `status.${b.status}`;
            return {
              key: b.id,
              href: `/account/bookings/${b.id}`,
              title: bookingLabel(b.type, locale) ?? t('aBooking'),
              meta: moment(b.startsAt),
              status: {
                label: hasKey(projectsBooking, status) ? tb(status) : b.status,
                tone: TONE_BADGE[bookingTone(b.status)],
              },
            };
          })}
        />
      )}
      <Panel id="consult" title={t('consultTitle')} lede={t('consultLede')}>
        {free.length > 0 ? (
          <form action={bookConsultation} className="flex flex-col items-start gap-3">
            <input type="hidden" name="submitKey" value={randomUUID()} />
            <label className={cn(FIELD, 'w-full')}>
              <span>{t('consultTime')}</span>
              <select className={CONTROL} name="startsAt" required>
                {free.slice(0, MOVES_SHOWN).map((s) => (
                  <option key={s.startsAt} value={s.startsAt}>
                    {moment(s.startsAt)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={cta('signal', 'md')}>
              {t('consultButton')}
            </button>
            <Muted>{t('limitNote')}</Muted>
          </form>
        ) : (
          <Muted>{t('noTimes')}</Muted>
        )}
      </Panel>
    </AccountPage>
  );
}
