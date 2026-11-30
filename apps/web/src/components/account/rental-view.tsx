// A machine hire as the person sees it (docs/design/equipment-rental.md §3; TX-06 screens): the
// machine's rates and what is already taken, the ask form and its price, a hire's facts with its
// deposit, the handover and return as the owner recorded them, the owner's claim to accept or
// dispute, and cancelling. Server components; their words come from the accountRentals catalogue.
import { cn } from '@brand/site-ui';
import { randomUUID } from 'node:crypto';
import type { TranslatorOf } from '../../i18n/catalogue';
import { accountRentals } from '../../i18n/messages/account-rentals';
import { serverT } from '../../i18n/server';
import { moment, rupees } from '../../lib/account/format';
import {
  LIMITS,
  unitsOffered,
  type Booking,
  type Machine,
  type Quote,
  type QuoteBody,
  type RentalRecord,
  type Segment,
} from '../../lib/account/rentals';
import {
  acceptRentalClaim,
  askForRental,
  cancelRental,
  disputeRentalClaim,
} from '../../app/account/(signed-in)/rentals/actions';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD } from '../ds/styles';
import { Disclosure, FIELD_ROW, FORM, Facts, Muted } from './ds';

type T = TranslatorOf<typeof accountRentals>;

const KINDS = [
  'excavator',
  'mixer',
  'crane',
  'scaffolding',
  'shuttering',
  'compactor',
  'generator',
  'loader',
  'dumper',
  'pump',
  'breaker',
  'other',
] as const;

/** The kinds of machine shipped (design §9 Q10) for the filter. */
export const RENTAL_KINDS: readonly string[] = KINDS;

/** A kind's name in the language; a business's own kind as its code in words. */
export function kindName(t: T, code: string): string {
  return (KINDS as readonly string[]).includes(code)
    ? t(`kind_${code as (typeof KINDS)[number]}`)
    : code.replace(/_/g, ' ');
}

/** A machine's rates in one line. */
export function ratesLine(t: T, m: Machine): string {
  return [
    m.rateHourPaise ? t('rateHour', { amount: rupees(m.rateHourPaise) }) : null,
    m.rateDayPaise ? t('rateDay', { amount: rupees(m.rateDayPaise) }) : null,
    m.rateMonthPaise ? t('rateMonth', { amount: rupees(m.rateMonthPaise) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What the owner offers with it: an operator, collecting, delivery. */
export function MachineOffer({ machine }: { machine: Machine }) {
  const t = serverT(accountRentals);
  const lines = [
    ratesLine(t, machine),
    t('units', { n: machine.units }),
    machine.operatorAvailable && machine.operatorRateDayPaise
      ? t('operatorOffered', { amount: rupees(machine.operatorRateDayPaise) })
      : null,
    machine.selfPickup ? t('pickupOffered') : null,
    machine.delivers ? t('deliveryOffered') : null,
  ].filter((l): l is string => l !== null);
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink" data-slot="machine-offer">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** The periods already taken in the next weeks (numbers only, no names: I8). */
export function Taken({ busy, units }: { busy: readonly Segment[]; units: number }) {
  const t = serverT(accountRentals);
  if (busy.length === 0) return <Muted>{t('takenNone')}</Muted>;
  return (
    <ul className="flex flex-col gap-1 text-sm text-ink" data-slot="taken">
      {busy.map((s) => (
        <li key={s.from}>
          {t('takenRow', {
            period: t('period', { from: moment(s.from), to: moment(s.to) }),
            free: s.free,
            units,
          })}
        </li>
      ))}
    </ul>
  );
}

/**
 * The ask form: a GET to the machine's own page, which shows the price core-api works out for it;
 * the values typed stay in the fields.
 */
export function AskForm({ machine, asked }: { machine: Machine; asked: Record<string, string> }) {
  const t = serverT(accountRentals);
  const units = unitsOffered(machine);
  const handovers = [
    ...(machine.selfPickup ? (['pickup'] as const) : []),
    ...(machine.delivers ? (['delivery'] as const) : []),
  ];
  return (
    <form method="get" className={FORM} data-slot="ask-form">
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('unitLabel')}</span>
          <select name="unit" defaultValue={asked.unit ?? units[0]} className={CONTROL}>
            {units.map((u) => (
              <option key={u} value={u}>
                {t(`unit_${u}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>{t('quantityLabel')}</span>
          <input
            type="number"
            name="quantity"
            min={1}
            max={machine.units}
            required
            defaultValue={asked.quantity ?? '1'}
            className={CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>{t('fromLabel')}</span>
          <input
            type="datetime-local"
            name="startsAt"
            required
            defaultValue={asked.startsAt}
            className={CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>{t('untilLabel')}</span>
          <input
            type="datetime-local"
            name="endsAt"
            required
            defaultValue={asked.endsAt}
            className={CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>{t('handoverLabel')}</span>
          <select
            name="handoverMode"
            defaultValue={asked.handoverMode ?? handovers[0]}
            className={CONTROL}
          >
            {handovers.map((h) => (
              <option key={h} value={h}>
                {t(`handover_${h}`)}
              </option>
            ))}
          </select>
        </label>
        {machine.operatorAvailable ? (
          <label className={cn(CHECK, 'self-end')}>
            <input
              type="checkbox"
              name="withOperator"
              defaultChecked={asked.withOperator === 'on'}
              className={CHECK_BOX}
            />
            <span>{t('withOperatorLabel')}</span>
          </label>
        ) : null}
      </div>
      {machine.delivers ? (
        <label className={FIELD}>
          <span>{t('siteLabel')}</span>
          <textarea
            name="siteAddress"
            rows={2}
            maxLength={LIMITS.address}
            defaultValue={asked.siteAddress}
            className={CONTROL}
          />
        </label>
      ) : null}
      <label className={FIELD}>
        <span>{t('noteLabel')}</span>
        <textarea
          name="note"
          rows={2}
          maxLength={LIMITS.note}
          defaultValue={asked.note}
          className={CONTROL}
        />
      </label>
      <button type="submit" className={cta('outline', 'md')}>
        {t('priceButton')}
      </button>
    </form>
  );
}

/** The price core-api worked out, and the button that asks the owner with exactly those values. */
export function QuoteAndAsk({
  machineId,
  body,
  quote,
}: {
  machineId: string;
  body: QuoteBody;
  quote: Quote;
}) {
  const t = serverT(accountRentals);
  const unitWord = t(`unit_${quote.unit}`);
  return (
    <div className="flex flex-col gap-4" data-slot="quote">
      <Facts
        items={[
          {
            label: t('quoteRent'),
            value: t('quoteRentValue', {
              amount: rupees(quote.rentPaise),
              count: `${quote.unitCount} ${unitWord.toLowerCase()}`,
              price: rupees(quote.unitPricePaise),
            }),
          },
          ...(quote.operatorPaise !== '0'
            ? [{ label: t('quoteOperator'), value: rupees(quote.operatorPaise) }]
            : []),
          { label: t('quoteDeposit'), value: rupees(quote.depositPaise) },
          { label: t('quoteTotal'), value: rupees(quote.totalPaise) },
        ]}
      />
      <form action={askForRental}>
        <input type="hidden" name="machineId" value={machineId} />
        {/* One key a page view: pressing twice asks once (core-api's idempotency). */}
        <input type="hidden" name="idempotencyKey" value={randomUUID()} />
        <input type="hidden" name="unit" value={body.unit} />
        <input type="hidden" name="startsAt" value={istField(body.startsAt)} />
        <input type="hidden" name="endsAt" value={istField(body.endsAt)} />
        <input type="hidden" name="quantity" value={String(body.quantity)} />
        <input type="hidden" name="handoverMode" value={body.handoverMode} />
        {body.withOperator ? <input type="hidden" name="withOperator" value="on" /> : null}
        <input type="hidden" name="siteAddress" value={body.siteAddress ?? ''} />
        <input type="hidden" name="note" value={body.note ?? ''} />
        <button type="submit" className={cta('signal', 'md')}>
          {t('askButton')}
        </button>
      </form>
    </div>
  );
}

/** An instant as the India time a `datetime-local` field holds. */
const istField = (iso: string) =>
  new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);

/** A hire's facts: the machine, the period, units, the rent and the deposit as it stands. */
export function HireFacts({ booking, title }: { booking: Booking; title: string }) {
  const t = serverT(accountRentals);
  const d = booking.deposit;
  const deposit =
    d.amountPaise === '0'
      ? t('depositNone')
      : d.paidAt
        ? t('depositPaid', { amount: rupees(d.amountPaise), date: moment(d.paidAt) })
        : d.dueAt
          ? t('depositDue', { amount: rupees(d.amountPaise), date: moment(d.dueAt) })
          : t('depositToPay', { amount: rupees(d.amountPaise) });
  return (
    <Facts
      items={[
        { label: t('machine'), value: title },
        { label: t('from'), value: moment(booking.startsAt) },
        { label: t('until'), value: moment(booking.endsAt) },
        { label: t('quantity'), value: String(booking.quantity) },
        { label: t('rent'), value: rupees(booking.quote.rentPaise) },
        ...(booking.quote.operatorPaise !== '0'
          ? [{ label: t('quoteOperator'), value: rupees(booking.quote.operatorPaise) }]
          : []),
        { label: t('deposit'), value: deposit },
        ...(d.refundedPaise !== '0'
          ? [{ label: t('refunded'), value: rupees(d.refundedPaise) }]
          : []),
        ...(d.retainedPaise !== '0' ? [{ label: t('kept'), value: rupees(d.retainedPaise) }] : []),
        { label: t('handover'), value: t(`handover_${booking.handoverMode}`) },
        ...(booking.siteAddress ? [{ label: t('site'), value: booking.siteAddress }] : []),
        ...(booking.note ? [{ label: t('note'), value: booking.note }] : []),
      ]}
    />
  );
}

/** A handover or a return as the owner recorded it. */
export function RecordFacts({ record }: { record: RentalRecord }) {
  const t = serverT(accountRentals);
  return (
    <Facts
      items={[
        {
          label: t('recorded', { date: moment(record.recordedAt) }),
          value: t(`condition_${record.condition}`),
        },
        ...(record.hoursRun !== null
          ? [{ label: t('hoursRun'), value: String(record.hoursRun) }]
          : []),
        { label: t('photos'), value: String(record.photoMediaIds.length) },
        ...(record.claimPaise !== null
          ? [
              {
                label: t('claim'),
                value: t('claimValue', {
                  amount: rupees(record.claimPaise),
                  note: record.claimNote ?? '',
                }),
              },
            ]
          : []),
      ]}
    />
  );
}

/** The owner's claim: accept it, or dispute it with a reason. */
export function ClaimAnswer({ bookingId }: { bookingId: string }) {
  const t = serverT(accountRentals);
  return (
    <div className="flex flex-col gap-4" data-slot="claim-answer">
      <p className="text-sm text-ink">{t('claimLede')}</p>
      <form action={acceptRentalClaim}>
        <input type="hidden" name="bookingId" value={bookingId} />
        <button type="submit" className={cta('signal', 'md')}>
          {t('acceptButton')}
        </button>
      </form>
      <form action={disputeRentalClaim} className="flex flex-col items-start gap-3">
        <input type="hidden" name="bookingId" value={bookingId} />
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('disputeReason')}</span>
          <textarea
            name="reason"
            rows={2}
            minLength={LIMITS.reason[0]}
            maxLength={LIMITS.reason[1]}
            required
            className={CONTROL}
          />
        </label>
        <button type="submit" className={cta('outline', 'md')}>
          {t('disputeButton')}
        </button>
      </form>
    </div>
  );
}

/** Cancelling before the machine goes out, behind a disclosure. */
export function CancelHire({ bookingId }: { bookingId: string }) {
  const t = serverT(accountRentals);
  return (
    <Disclosure summary={t('cancelSummary')}>
      <form action={cancelRental} className="flex flex-col items-start gap-4">
        <input type="hidden" name="bookingId" value={bookingId} />
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('cancelReason')}</span>
          <textarea
            name="reason"
            rows={2}
            minLength={LIMITS.reason[0]}
            maxLength={LIMITS.reason[1]}
            required
            className={CONTROL}
          />
        </label>
        <button type="submit" className={cta('outline', 'md')}>
          {t('cancelButton')}
        </button>
      </form>
    </Disclosure>
  );
}
