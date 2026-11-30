// One machine hire (docs/design/equipment-rental.md §3; TX-06 screens): the machine, period and
// price frozen, the deposit (reading the hire checks it with Payments, and while it is due the
// page offers the checkout to pay it), the handover and return as the owner recorded them, the
// owner's claim to accept or dispute, what was decided, and cancelling before it goes out. Only
// the person's own hires are found.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Muted,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import {
  CancelHire,
  ClaimAnswer,
  HireFacts,
  RecordFacts,
} from '../../../../../components/account/rental-view';
import { cta } from '../../../../../components/ds/styles';
import { accountRentals } from '../../../../../i18n/messages/account-rentals';
import { getLocale, getT } from '../../../../../i18n/server';
import { checkoutPath } from '../../../../../lib/account/checkout';
import { rupees } from '../../../../../lib/account/format';
import { errorText, noticeText } from '../../../../../lib/account/messages';
import {
  BOOKING_ID,
  bookingPath,
  bookingTone,
  claimOf,
  RENTALS_PATH,
  renterMoves,
} from '../../../../../lib/account/rentals';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountRentals);
  return { title: t('title') };
}

export default async function HirePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(accountRentals),
  ]);
  if (!BOOKING_ID.test(id)) notFound();
  const path = bookingPath(id);
  const customer = await requireCustomer(path);
  const api = coreApi(customer.token);
  const read = await api.GET('/v1/rentals/bookings/{id}', { params: { path: { id } } });
  if (read.response.status === 404 || read.response.status === 403) notFound();
  if (!read.data) {
    return (
      <AccountPage>
        <AccountHead back={{ href: RENTALS_PATH, label: t('title') }} title={t('title')} />
        <Notice tone="danger">{t('loadError')}</Notice>
      </AccountPage>
    );
  }
  const { booking, records, dispute } = read.data;
  const machine = await api.GET('/v1/rentals/equipment/{id}', {
    params: { path: { id: booking.equipmentId } },
  });
  const title = machine.data?.title ?? t('aMachine');
  const claim = claimOf(records);
  const moves = renterMoves(booking, claim !== null);
  const payHref = moves.pay ? checkoutPath(booking.deposit.checkout, path) : null;
  const notice = noticeText(search.notice, locale);
  const error = errorText(search.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: RENTALS_PATH, label: t('title') }}
        eyebrow={
          <StatusBadge label={t(`status_${booking.status}`)} tone={bookingTone(booking.status)} />
        }
        title={title}
      />
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!booking.deposit.checked ? <Muted>{t('depositUnchecked')}</Muted> : null}
      {moves.pay ? (
        <Panel id="pay" title={t('payTitle')} tone="raised">
          <p className="text-sm text-ink">{t('payText')}</p>
          {payHref ? (
            <a href={payHref} className={cta('signal', 'md')} data-slot="pay-deposit">
              {t('payButton', { amount: rupees(booking.deposit.amountPaise) })}
            </a>
          ) : (
            <Muted>{t('payWaiting')}</Muted>
          )}
        </Panel>
      ) : null}
      {moves.answerClaim ? (
        <Panel id="claim" title={t('claimTitle')} tone="raised">
          <ClaimAnswer bookingId={booking.id} />
        </Panel>
      ) : null}
      <Panel id="hire" title={t('title')}>
        <HireFacts booking={booking} title={title} />
        {booking.declineReason ? (
          <p className="text-sm text-ink">{t('declined', { reason: booking.declineReason })}</p>
        ) : null}
        {booking.cancelReason ? (
          <p className="text-sm text-ink">
            {booking.cancelledBy === 'owner'
              ? t('cancelledByOwner', { reason: booking.cancelReason })
              : t('cancelledByYou', { reason: booking.cancelReason })}
          </p>
        ) : null}
      </Panel>
      {records.map((r) => (
        <Panel
          key={r.id}
          id={r.kind}
          title={r.kind === 'handover' ? t('handedOver') : t('returned')}
        >
          <RecordFacts record={r} />
        </Panel>
      ))}
      {dispute ? (
        <Panel id="dispute" title={t('disputeTitle')}>
          <p className="text-sm text-ink">{dispute.reason}</p>
          {dispute.outcome ? (
            <p className="text-sm text-ink" data-slot="dispute-decided">
              {t('disputeDecided', {
                outcome:
                  dispute.outcome === 'split'
                    ? t('outcome_split', { amount: rupees(dispute.retainedPaise ?? '0') })
                    : t(`outcome_${dispute.outcome}`),
              })}
            </p>
          ) : (
            <Muted>{t('disputeOpen')}</Muted>
          )}
        </Panel>
      ) : null}
      {moves.cancel ? <CancelHire bookingId={booking.id} /> : null}
    </AccountPage>
  );
}
