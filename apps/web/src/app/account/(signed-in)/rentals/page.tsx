// The person's machine hires (docs/design/equipment-rental.md §4; TX-06 screens), the ones that
// wait for them first (a deposit to pay, a claim to answer), each with its machine, period and
// state in words; and the way to find a machine.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Notice,
  RecordList,
} from '../../../../components/account/ds';
import { cta } from '../../../../components/ds/styles';
import { accountRentals } from '../../../../i18n/messages/account-rentals';
import { getLocale, getT } from '../../../../i18n/server';
import { moment } from '../../../../lib/account/format';
import { errorText } from '../../../../lib/account/messages';
import {
  bookingPath,
  bookingTone,
  MACHINES_PATH,
  RENTALS_PATH,
  type Booking,
} from '../../../../lib/account/rentals';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { TONE_BADGE } from '../../../../lib/account/format';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountRentals);
  return { title: t('title') };
}

/** The renter's turn first, then the latest start. */
const ordered = (bookings: readonly Booking[]) =>
  [...bookings].sort(
    (a, b) =>
      Number(bookingTone(b.status) === 'waiting') - Number(bookingTone(a.status) === 'waiting') ||
      b.startsAt.localeCompare(a.startsAt),
  );

export default async function RentalsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [locale, t, { error }] = await Promise.all([
    getLocale(),
    getT(accountRentals),
    searchParams,
  ]);
  const customer = await requireCustomer(RENTALS_PATH);
  const api = coreApi(customer.token);
  const listed = await api.GET('/v1/rentals/bookings', { params: { query: {} } });
  const bookings = ordered(listed.data?.bookings ?? []);
  // The machines' names, one read each (a person has few hires); a machine no longer listed
  // keeps a plain name.
  const titles = new Map(
    await Promise.all(
      [...new Set(bookings.map((b) => b.equipmentId))].map(async (id) => {
        const m = await api.GET('/v1/rentals/equipment/{id}', { params: { path: { id } } });
        return [id, m.data?.title ?? t('aMachine')] as const;
      }),
    ),
  );
  return (
    <AccountPage>
      <AccountHead eyebrow={t('listLabel')} title={t('title')} lede={t('lede')}>
        <Link href={MACHINES_PATH} className={cta('signal', 'md')}>
          {t('findMachines')}
        </Link>
      </AccountHead>
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {!listed.data ? (
        <Notice tone="danger">{t('loadError')}</Notice>
      ) : bookings.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <RecordList
          label={t('listLabel')}
          rows={bookings.map((b) => ({
            key: b.id,
            href: bookingPath(b.id),
            title: titles.get(b.equipmentId) ?? t('aMachine'),
            meta: t('period', { from: moment(b.startsAt), to: moment(b.endsAt) }),
            status: { label: t(`status_${b.status}`), tone: TONE_BADGE[bookingTone(b.status)] },
          }))}
        />
      )}
    </AccountPage>
  );
}
