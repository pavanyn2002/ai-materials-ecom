// A booking as its notifications link to it (@platform/contracts links: `/account/bookings/:id`):
// its state, the video call and the way back to the project; and until shortly before it starts,
// moving it to another free time or cancelling it (scheduling.md S4, S5; G1, TP-12). In the site's
// look (TF-UI-12).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Disclosure,
  Muted,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD } from '../../../../../components/ds/styles';
import { hasKey } from '../../../../../i18n/catalogue';
import { projectsBooking } from '../../../../../i18n/messages/projects-booking';
import { getLocale, getT } from '../../../../../i18n/server';
import {
  CANCEL_REASON,
  changeable,
  isCall,
  MOVE_DAYS,
  MOVES_SHOWN,
} from '../../../../../lib/account/bookings';
import { bookingLabel, istToday, moment } from '../../../../../lib/account/format';
import { errorText, noticeText } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { cancelMyBooking, moveMyBooking } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(projectsBooking);
  return { title: t('metaTitle') };
}

export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const [locale, t] = await Promise.all([getLocale(), getT(projectsBooking)]);
  const { id } = await params;
  if (!/^bkg_[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) notFound();
  const customer = await requireCustomer(`/account/bookings/${id}`);
  const api = coreApi(customer.token);
  const [{ notice, error }, read] = await Promise.all([
    searchParams,
    api.GET('/v1/scheduling/bookings/{id}', { params: { path: { id } } }),
  ]);
  if (read.response.status === 404) notFound();
  if (!read.data) throw new Error(`booking failed with HTTP ${read.response.status}`);
  const booking = read.data;
  const now = new Date();
  const open = changeable(booking, now);
  // Where it may move to; an unreadable answer leaves only the cancel.
  const moves = open
    ? await api
        .GET('/v1/scheduling/bookings/{id}/slots', {
          params: { path: { id }, query: { from: istToday(now), days: MOVE_DAYS } },
        })
        .then((r) => r.data?.slots ?? [])
        .catch(() => [])
    : [];
  const project = booking.contextRef?.startsWith('prj_') ? booking.contextRef : null;
  const status = `status.${booking.status}`;
  return (
    <AccountPage narrow>
      <AccountHead
        eyebrow={hasKey(projectsBooking, status) ? t(status) : booking.status}
        title={bookingLabel(booking.type, locale) ?? t('booking')}
        meta={moment(booking.startsAt)}
      >
        {isCall(booking.type) && booking.joinUrl && booking.status === 'confirmed' ? (
          <a href={booking.joinUrl} className={cta('signal', 'md')}>
            {t('join')}
          </a>
        ) : booking.type === 'consult' && booking.status === 'confirmed' ? (
          <Muted>{t('linkComing')}</Muted>
        ) : null}
      </AccountHead>
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {open ? (
        <Panel id="change" title={t('changeTitle')} lede={t('changeNote')}>
          {moves.length > 0 ? (
            <form action={moveMyBooking} className="flex flex-col items-start gap-3">
              <input type="hidden" name="bookingId" value={booking.id} />
              <label className={cn(FIELD, 'w-full')}>
                <span>{t('moveLabel')}</span>
                <select className={CONTROL} name="startsAt" required>
                  {moves.slice(0, MOVES_SHOWN).map((s) => (
                    <option key={s.startsAt} value={s.startsAt}>
                      {moment(s.startsAt)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className={cta('brand', 'md')}>
                {t('moveButton')}
              </button>
            </form>
          ) : (
            <Muted>{t('noTimes')}</Muted>
          )}
          <Disclosure summary={t('cancelSummary')}>
            <form action={cancelMyBooking} className="flex flex-col items-start gap-3">
              <input type="hidden" name="bookingId" value={booking.id} />
              <label className={cn(FIELD, 'w-full')}>
                <span>{t('cancelWhy')}</span>
                <textarea
                  className={CONTROL}
                  name="reason"
                  rows={2}
                  minLength={CANCEL_REASON.min}
                  maxLength={CANCEL_REASON.max}
                  required
                />
              </label>
              <button type="submit" className={cta('danger', 'md')}>
                {t('cancelButton')}
              </button>
            </form>
          </Disclosure>
        </Panel>
      ) : null}
      {project ? (
        <p>
          <Link href={`/account/projects/${project}`} className={cta('outline', 'sm')}>
            {t('toProject')}
          </Link>
        </p>
      ) : null}
    </AccountPage>
  );
}
