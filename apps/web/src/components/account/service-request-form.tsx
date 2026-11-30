// Asking for service from a warranty (docs/design/warranties.md §1, §4): whether it will be a free
// claim (to the contractor for work, the seller for goods) or paid work; a description, up to 6 of
// the customer's own photos (uploaded as they are picked, so the form carries media ids only), and
// for a claim on work an optional revisit time from the contractor's calendar. Hidden while a
// request is under way (W5) or the warranty is void. Also the requests' list, here and on its own
// page. In the site's look (TF-UI-40): the free times are pills by day, the list is record rows.
import Link from 'next/link';
import { careRequestForms } from '../../i18n/messages/care-request-forms';
import { requestLocale, serverT } from '../../i18n/server';
import { day, moment, TONE_BADGE } from '../../lib/account/format';
import { slotDays, type SlotDay } from '../../lib/account/jobs';
import {
  canAsk,
  filingLine,
  filingRoute,
  liveRequest,
  MAX_DESCRIPTION,
  MAX_REQUEST_PHOTOS,
  MIN_DESCRIPTION,
  requestPath,
  requestStatus,
  routeLine,
  type RequestSummary,
  type VisitSlots,
} from '../../lib/account/service-requests';
import type { Warranty } from '../../lib/account/warranties';
import { CONTROL, cta, FIELD, FIELDSET, LEGEND, TEXT_LINK } from '../ds/styles';
import { Actions, Choice, DayTimes, Muted, Panel, RecordList } from './ds';
import { PhotoPicker } from './photo-picker';

/**
 * Free start times by day as radio buttons. Optional on a claim (the first choice leaves the time
 * to the contractor); required when booking a revisit on its own.
 */
export function VisitTimes({ days, optional }: { days: SlotDay[]; optional: boolean }) {
  const t = serverT(careRequestForms);
  return (
    <>
      {optional ? (
        <Choice name="startsAt" value="" defaultChecked>
          {t('letContractor')}
        </Choice>
      ) : null}
      <DayTimes days={days} required={!optional} firstChecked={!optional} />
    </>
  );
}

/** The revisit times a claim may pick, or why there are none to pick here. */
function RevisitChoice({ slots }: { slots: VisitSlots | null }) {
  const t = serverT(careRequestForms);
  const days = slots?.calendar ? slotDays(slots.starts) : [];
  if (days.length === 0) {
    return <Muted>{t('revisitByContractor')}</Muted>;
  }
  return (
    <fieldset className={FIELDSET}>
      <legend className={LEGEND}>{t('revisitLegend')}</legend>
      <VisitTimes days={days} optional />
    </fieldset>
  );
}

export interface AskProps {
  warranty: Pick<Warranty, 'id' | 'kind' | 'covered' | 'status'>;
  partyName: string | null;
  requests: readonly RequestSummary[];
  /** The contractor's free revisit times; null when not a claim on work, or unavailable. */
  slots: VisitSlots | null;
  action: (form: FormData) => Promise<void>;
}

export function AskForService({ warranty, partyName, requests, slots, action }: AskProps) {
  const t = serverT(careRequestForms);
  const live = liveRequest(requests);
  if (!canAsk(warranty, requests)) {
    return (
      <Panel id="ask" title={t('askTitle')}>
        {live ? (
          <p className="text-sm leading-relaxed text-ink">
            {t.rich('underWay', {
              link: (chunks) => (
                <Link href={requestPath(live.id)} className={TEXT_LINK}>
                  {chunks}
                </Link>
              ),
            })}
          </p>
        ) : (
          <Muted>{t('noLonger')}</Muted>
        )}
      </Panel>
    );
  }
  const route = filingRoute(warranty);
  const photoLabel =
    route === 'seller'
      ? t('photosRequired', { max: MAX_REQUEST_PHOTOS })
      : t('photosOptional', { max: MAX_REQUEST_PHOTOS });
  return (
    <Panel id="ask" title={t('askTitle')}>
      <p data-route={route} className="text-sm leading-relaxed text-ink">
        {filingLine(route, partyName, requestLocale())}
      </p>
      <form action={action} className="flex flex-col gap-5">
        <input type="hidden" name="warrantyId" value={warranty.id} />
        <input type="hidden" name="route" value={route} />
        <label className={FIELD}>
          <span>{t('whatIsWrong')}</span>
          <textarea
            className={CONTROL}
            name="description"
            rows={4}
            required
            minLength={MIN_DESCRIPTION}
            maxLength={MAX_DESCRIPTION}
            placeholder={t('whatPlaceholder')}
          />
        </label>
        <PhotoPicker label={photoLabel} max={MAX_REQUEST_PHOTOS} />
        {route === 'vendor' ? <RevisitChoice slots={slots} /> : null}
        <Actions>
          <button type="submit" className={cta('signal', 'md')}>
            {route === 'paid' ? t('sendThenBook') : t('sendClaim')}
          </button>
        </Actions>
      </form>
    </Panel>
  );
}

/** The requests as rows: what, who answers, when and its state in words (`data-tone`). */
export function RequestList({
  requests,
  label,
}: {
  requests: readonly RequestSummary[];
  label?: string;
}) {
  const t = serverT(careRequestForms);
  const locale = requestLocale();
  return (
    <RecordList
      label={label ?? t('listLabel')}
      rows={requests.map((r) => {
        const state = requestStatus(r, locale);
        return {
          key: r.id,
          href: requestPath(r.id),
          title: r.title,
          meta: [
            routeLine(r.route, null, locale),
            t('asked', { date: day(r.createdAt) }),
            r.visitStartsAt ? t('visitAt', { when: moment(r.visitStartsAt) }) : null,
          ]
            .filter(Boolean)
            .join(' · '),
          status: {
            label: <span data-tone={state.tone}>{state.label}</span>,
            tone: TONE_BADGE[state.tone],
          },
        };
      })}
    />
  );
}
