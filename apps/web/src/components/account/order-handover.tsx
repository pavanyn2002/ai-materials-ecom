// One seller's part of a shop order: its store pickup booking and its handovers (docs/design/
// handover.md P1–P6, H5, H6; plan TD-19). The buyer books the slot and names who collects
// (their document's last four only), and reads each recorded handover: who took the goods, when
// and how it was proved, with a way to tell our team when something is wrong. Left out when there
// is nothing to show.
import {
  bookPickup,
  cancelPickup,
  disputeHandover,
} from '../../app/account/(signed-in)/orders/handover-actions';
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';
import { requestLocale, serverT } from '../../i18n/server';
import { calendarDay, istToday, moment } from '../../lib/account/format';
import {
  handoverText,
  ID_KINDS,
  isHandoverSuccess,
  VEHICLE_KINDS,
  type BookingView,
  type HandoverNotice,
  type HandoverView,
} from '../../lib/account/handover';
import { CONTROL, FIELD, cta } from '../ds/styles';
import { Actions, FIELD_ROW, FIELD_ROW_3, FORM, Notice, Panel, SUBHEAD } from './ds';

function Ids({ checkoutId, orderId }: { checkoutId: string; orderId: string }) {
  return (
    <>
      <input type="hidden" name="checkoutId" value={checkoutId} />
      <input type="hidden" name="orderId" value={orderId} />
    </>
  );
}

export function OrderHandover({
  checkoutId,
  orderId,
  pickup,
  booking,
  handovers,
  notice,
}: {
  checkoutId: string;
  orderId: string;
  /** A store pickup still to be collected: the booking form is offered. */
  pickup: boolean;
  booking: BookingView | null;
  handovers: readonly HandoverView[];
  notice: HandoverNotice | null;
}) {
  const t = serverT(accountFulfilment);
  const locale = requestLocale();
  if (!pickup && !booking && handovers.length === 0) return null;
  const told = {
    booked: t('bookedNotice'),
    unbooked: t('unbookedNotice'),
    disputed: t('disputedNotice'),
    changed: t('bookingChanged'),
    used: t('bookingUsed'),
    invalid: t('bookingInvalid'),
    closed: t('disputeClosed'),
    failed: t('handoverFailed'),
  };
  const live = booking && !booking.cancelledAt ? booking : null;
  const vehicleWords = {
    two_wheeler: t('vehicleTwo'),
    three_wheeler: t('vehicleThree'),
    mini_truck: t('vehicleMini'),
    pickup_truck: t('vehiclePickup'),
    truck: t('vehicleTruck'),
  };
  return (
    <Panel
      id={`handover-${orderId}`}
      title={pickup || booking ? t('bookingTitle') : t('handoverTitle')}
    >
      {notice ? (
        <Notice tone={isHandoverSuccess(notice) ? 'success' : 'danger'}>{told[notice]}</Notice>
      ) : null}
      {live ? (
        <p className="text-sm text-ink">
          {t('bookingNow', {
            date: calendarDay(live.slotDate),
            from: live.slotFrom,
            to: live.slotTo,
            who: live.collector === 'self' ? t('bookingYou') : (live.collectorName ?? ''),
          })}{' '}
          {t('changesLeft', { n: live.changesLeft })}
        </p>
      ) : booking?.cancelledAt ? (
        <p className="text-sm text-ink-muted">{t('bookingCancelledNow')}</p>
      ) : null}
      {pickup && (!live || live.changesLeft > 0) ? (
        <form action={bookPickup} className={FORM}>
          <Ids checkoutId={checkoutId} orderId={orderId} />
          {/* A change of a booking, a cancelled one too, names the version read (P1). */}
          {booking ? <input type="hidden" name="version" value={booking.version} /> : null}
          <p className="text-sm text-ink-muted">{t('bookingLede')}</p>
          <div className={FIELD_ROW_3}>
            <label className={FIELD}>
              <span>{t('bookingDate')}</span>
              <input
                type="date"
                name="slotDate"
                required
                min={istToday()}
                defaultValue={live?.slotDate}
                className={CONTROL}
              />
            </label>
            <label className={FIELD}>
              <span>{t('bookingFrom')}</span>
              <input
                type="time"
                name="slotFrom"
                required
                defaultValue={live?.slotFrom ?? '10:00'}
                className={CONTROL}
              />
            </label>
            <label className={FIELD}>
              <span>{t('bookingTo')}</span>
              <input
                type="time"
                name="slotTo"
                required
                defaultValue={live?.slotTo ?? '12:00'}
                className={CONTROL}
              />
            </label>
          </div>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="collector"
                value="self"
                defaultChecked={live?.collector !== 'other'}
              />
              {t('collectorSelf')}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="collector"
                value="other"
                defaultChecked={live?.collector === 'other'}
              />
              {t('collectorOther')}
            </label>
          </fieldset>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('collectorName')}</span>
              <input
                name="collectorName"
                maxLength={120}
                defaultValue={live?.collectorName ?? ''}
                className={CONTROL}
              />
            </label>
            <label className={FIELD}>
              <span>{t('collectorPhone')}</span>
              <input
                name="collectorPhone"
                inputMode="tel"
                maxLength={14}
                defaultValue={live?.collectorPhone ?? ''}
                className={CONTROL}
              />
            </label>
          </div>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('idKind')}</span>
              <select
                name="idKind"
                defaultValue={live?.collectorId?.kind ?? ''}
                className={CONTROL}
              >
                <option value="">{t('idNone')}</option>
                {ID_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t('idOption', { kind })}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>{t('idLast4')}</span>
              <input
                name="idLast4"
                maxLength={4}
                pattern="[A-Za-z0-9]{4}"
                autoComplete="off"
                aria-describedby={`id-hint-${orderId}`}
                defaultValue={live?.collectorId?.last4 ?? ''}
                className={CONTROL}
              />
              <span id={`id-hint-${orderId}`} className="text-xs text-ink-muted">
                {t('idLast4Hint')}
              </span>
            </label>
          </div>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('vehicleYours')}</span>
              <select
                name="vehicleClass"
                defaultValue={live?.vehicleClass ?? ''}
                className={CONTROL}
              >
                <option value="">{t('idNone')}</option>
                {VEHICLE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {vehicleWords[kind]}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>{t('vehicleNumber')}</span>
              <input
                name="vehicleNumber"
                maxLength={15}
                defaultValue={live?.vehicleNumber ?? ''}
                className={CONTROL}
              />
            </label>
          </div>
          <Actions>
            <button type="submit" className={cta('brand', 'md')}>
              {t('bookingSave')}
            </button>
          </Actions>
        </form>
      ) : null}
      {pickup && live ? (
        <form action={cancelPickup}>
          <Ids checkoutId={checkoutId} orderId={orderId} />
          <button type="submit" className={cta('outline', 'sm')}>
            {t('bookingCancel')}
          </button>
        </form>
      ) : null}
      {handovers.length > 0 ? (
        <>
          <h3 className={SUBHEAD}>{t('handoverTitle')}</h3>
          <ul className="flex flex-col gap-3">
            {handovers.map((h) => (
              <li
                key={h.id}
                className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3 text-sm text-ink"
              >
                <span className="break-words">{handoverText(h, moment(h.at), locale)}</span>
                {h.dispute ? (
                  <span className="font-medium">
                    {t('disputed', { date: moment(h.dispute.disputedAt) })}
                  </span>
                ) : (
                  <details>
                    <summary className="cursor-pointer">{t('disputeSummary')}</summary>
                    <form action={disputeHandover} className={FORM}>
                      <Ids checkoutId={checkoutId} orderId={orderId} />
                      <input type="hidden" name="handoverId" value={h.id} />
                      <label className={FIELD}>
                        <span>{t('disputeReason')}</span>
                        <textarea
                          name="reason"
                          minLength={10}
                          maxLength={1000}
                          required
                          className={CONTROL}
                        />
                      </label>
                      <Actions>
                        <button type="submit" className={cta('outline', 'sm')}>
                          {t('disputeSubmit')}
                        </button>
                      </Actions>
                    </form>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Panel>
  );
}
