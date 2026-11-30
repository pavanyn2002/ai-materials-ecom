// The customer's steps on a service request (docs/design/warranties.md §3): book a claim's revisit
// from the contractor's free times, say whether the fix worked, withdraw before anyone starts, and
// book paid work as a quick job at the warranty's site (choose the job, hold its price, choose a
// time, then pay as any quick job). Plain forms on server actions, passed in so tests render them.
// In the site's look (TF-UI-40): each step is the next-step card (`data-slot="next-action"`).
import { cn } from '@brand/site-ui';
import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { careRequestForms } from '../../i18n/messages/care-request-forms';
import { requestLocale, serverT } from '../../i18n/server';
import { moment } from '../../lib/account/format';
import type { SlotDay } from '../../lib/account/jobs';
import { MAX_NOTE, requestSteps, type ServiceRequest } from '../../lib/account/service-requests';
import { duration, type Offer, priceLabel } from '../../lib/estimate';
import { unitLabel } from '../../lib/catalogue';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { Muted, NEXT_TEXT, NEXT_TITLE, NextStep } from './ds';
import { VisitTimes } from './service-request-form';

type Action = (form: FormData) => Promise<void>;

export interface RequestActionsProps {
  request: Pick<ServiceRequest, 'id' | 'route' | 'status' | 'respondBy'>;
  /** The contractor's free revisit times, by day; empty when none or no calendar. */
  revisitDays: SlotDay[];
  actions: { bookRevisit: Action; confirmFix: Action; reportNotFixed: Action; withdraw: Action };
  /** The paid repair's booking, shown while it waits to be booked. */
  repair?: ReactNode;
}

const Id = ({ id }: { id: string }) => <input type="hidden" name="requestId" value={id} />;

function Revisit({
  request,
  revisitDays,
  action,
}: {
  request: RequestActionsProps['request'];
  revisitDays: SlotDay[];
  action: Action;
}) {
  const t = serverT(careRequestForms);
  if (revisitDays.length === 0) {
    return (
      <NextStep tone="waiting" labelledBy="revisit-title">
        <h2 id="revisit-title" className={NEXT_TITLE}>
          {t('contractorBooksTitle')}
        </h2>
        <p className={NEXT_TEXT}>
          {request.respondBy
            ? t('contractorBooksTextBy', { when: moment(request.respondBy) })
            : t('contractorBooksText')}
        </p>
      </NextStep>
    );
  }
  return (
    <NextStep tone="waiting" labelledBy="revisit-title">
      <h2 id="revisit-title" className={NEXT_TITLE}>
        {t('revisitTitle')}
      </h2>
      <p className={NEXT_TEXT}>{t('revisitText')}</p>
      <form action={action} className="flex w-full flex-col items-start gap-4">
        <Id id={request.id} />
        <VisitTimes days={revisitDays} optional={false} />
        <button type="submit" className={cta('signal', 'md')}>
          {t('bookRevisit')}
        </button>
      </form>
    </NextStep>
  );
}

function Confirm({ id, confirm, notFixed }: { id: string; confirm: Action; notFixed: Action }) {
  const t = serverT(careRequestForms);
  return (
    <NextStep tone="waiting" labelledBy="confirm-title">
      <h2 id="confirm-title" className={NEXT_TITLE}>
        {t('confirmTitle')}
      </h2>
      <p className={NEXT_TEXT}>{t('confirmText')}</p>
      <form action={confirm}>
        <Id id={id} />
        <button type="submit" className={cta('signal', 'md')}>
          {t('itsFixed')}
        </button>
      </form>
      <form action={notFixed} className="flex w-full max-w-xl flex-col items-start gap-3">
        <Id id={id} />
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('notFixedLabel')}</span>
          <textarea
            className={CONTROL}
            name="note"
            rows={3}
            required
            minLength={3}
            maxLength={MAX_NOTE}
          />
        </label>
        <button type="submit" className={cta('outline', 'md')}>
          {t('notFixed')}
        </button>
      </form>
    </NextStep>
  );
}

/** What the customer may do on the request now, by its route and state (§3). */
export function RequestActions({ request, revisitDays, actions, repair }: RequestActionsProps) {
  const t = serverT(careRequestForms);
  const steps = requestSteps(request);
  return (
    <>
      {steps.bookVisit ? (
        <Revisit request={request} revisitDays={revisitDays} action={actions.bookRevisit} />
      ) : null}
      {steps.confirm ? (
        <Confirm id={request.id} confirm={actions.confirmFix} notFixed={actions.reportNotFixed} />
      ) : null}
      {steps.bookRepair ? repair : null}
      {steps.withdraw ? (
        <form action={actions.withdraw} data-ds className="flex">
          <Id id={request.id} />
          <button type="submit" className={cta('outline', 'md')}>
            {t('withdraw')}
          </button>
        </form>
      ) : null}
    </>
  );
}

/** Paid work, step 1: the jobs offered for this warranty in the site's city, each to price. */
export function RepairPackages({
  requestId,
  city,
  offers,
  action,
}: {
  requestId: string;
  city: string;
  offers: readonly Offer[];
  action: Action;
}) {
  const t = serverT(careRequestForms);
  const locale = requestLocale();
  if (offers.length === 0) {
    return (
      <NextStep tone="waiting" id="repair" labelledBy="repair-title">
        <h2 id="repair-title" className={NEXT_TITLE}>
          {t('noJobTitle')}
        </h2>
        <p className={NEXT_TEXT}>{t('noJobText', { city })}</p>
      </NextStep>
    );
  }
  return (
    <NextStep tone="waiting" id="repair" labelledBy="repair-title">
      <h2 id="repair-title" className={NEXT_TITLE}>
        {t('bookRepairTitle')}
      </h2>
      <p className={NEXT_TEXT}>{t('bookRepairText', { city })}</p>
      <ul aria-label={t('jobsLabel')} className="flex w-full flex-col gap-3">
        {offers.map((o) => (
          <li key={o.slug} className="min-w-0 rounded-xl border border-border p-4">
            <form action={action} className="flex flex-col items-start gap-3">
              <Id id={requestId} />
              <input type="hidden" name="slug" value={o.slug} />
              <input type="hidden" name="city" value={city} />
              <input type="hidden" name="attempt" value={randomUUID()} />
              <p className="text-sm leading-relaxed text-ink">
                {t.rich('offerLine', {
                  name: o.name,
                  price: priceLabel(o, locale),
                  duration: duration(o.jobMinutes ?? 60, locale),
                  b: (chunks) => <strong className="font-semibold">{chunks}</strong>,
                })}
              </p>
              {o.kind === 'measured' ? (
                <label className={cn(FIELD, 'w-full sm:max-w-xs')}>
                  <span>{t('howMuch', { unit: unitLabel(o.unit, locale) })}</span>
                  <input
                    className={CONTROL}
                    name="quantity"
                    inputMode="decimal"
                    defaultValue={o.minQuantity}
                    required
                    pattern="[0-9]{1,6}([.][0-9]{1,2})?"
                  />
                </label>
              ) : (
                <input type="hidden" name="quantity" value={o.minQuantity} />
              )}
              <button type="submit" className={cta('signal', 'md')}>
                {t('chooseJob')}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </NextStep>
  );
}

/** Paid work, step 2: a free time for the held price at the warranty's site, then pay. */
export function RepairTime({
  requestId,
  quoteId,
  summary,
  days,
  minutes,
  action,
}: {
  requestId: string;
  quoteId: string;
  summary: ReactNode;
  days: SlotDay[];
  minutes: number;
  action: Action;
}) {
  const t = serverT(careRequestForms);
  return (
    <NextStep tone="waiting" id="repair" labelledBy="repair-title">
      <h2 id="repair-title" className={NEXT_TITLE}>
        {days.length === 0 ? t('noTimesTitle') : t('chooseTime')}
      </h2>
      {summary}
      {days.length === 0 ? (
        <p className={NEXT_TEXT}>{t('noTimesText')}</p>
      ) : (
        <form action={action} className="flex w-full flex-col items-start gap-4">
          <Id id={requestId} />
          <input type="hidden" name="quote" value={quoteId} />
          <input type="hidden" name="attempt" value={randomUUID()} />
          <Muted>{t('takes', { duration: duration(minutes, requestLocale()) })}</Muted>
          <VisitTimes days={days} optional={false} />
          <label className={cn(FIELD, 'w-full')}>
            <span>{t('noteLabel')}</span>
            <textarea
              className={CONTROL}
              name="notes"
              rows={2}
              maxLength={1000}
              placeholder={t('notePlaceholder')}
            />
          </label>
          <Muted>{t('payNote')}</Muted>
          <button type="submit" className={cta('signal', 'md')}>
            {t('bookAndPay')}
          </button>
        </form>
      )}
    </NextStep>
  );
}
