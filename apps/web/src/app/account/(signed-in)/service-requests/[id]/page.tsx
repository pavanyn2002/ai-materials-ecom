// One service request or warranty claim (docs/design/warranties.md §3, §4; the
// `/account/service-requests/:id` link in customer emails): its state in words, who answers it,
// what the customer told us with their photos, the revisit, the claim's deadlines, the
// contractor's proof photos, a seller claim's return, a decline or a resolution, and the
// customer's next step in its state, a paid repair's booking included. In the site's look
// (TF-UI-40), laid out as the project page: the steps and what was said beside the facts.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { QuoteSummary } from '../../../../../components/account/booking-steps';
import {
  AccountHead,
  AccountPage,
  Facts as FactList,
  Muted,
  NEXT_TEXT,
  NEXT_TITLE,
  NextStep,
  Notice,
  Panel,
  PhotoGrid,
  QUOTE,
  StatusBadge,
} from '../../../../../components/account/ds';
import { TEXT_LINK } from '../../../../../components/ds/styles';
import {
  RepairPackages,
  RepairTime,
  RequestActions,
} from '../../../../../components/account/service-request-steps';
import { findCity } from '@platform/contracts/cities';
import { careServiceRequests } from '../../../../../i18n/messages/care-service-requests';
import { getLocale, getT, requestLocale, serverT } from '../../../../../i18n/server';
import { day, moment } from '../../../../../lib/account/format';
import {
  JOB_TONE,
  jobStatus,
  quoteSnapshot,
  slotDays,
  type JobStatus,
} from '../../../../../lib/account/jobs';
import { errorCode, errorText, noticeText } from '../../../../../lib/account/messages';
import {
  isLive,
  repairStep,
  REQUEST_ID,
  requestStatus,
  requestSteps,
  routeLine,
  warrantyReturnStatus,
  type ServiceRequest,
} from '../../../../../lib/account/service-requests';
import { coreApi, identity, requireCustomer } from '../../../../../lib/account/session';
import type { Warranty } from '../../../../../lib/account/warranties';
import { env } from '../../../../../lib/config';
import { offeredPackages } from '../../../../../lib/estimate';
import { servedCities } from '../../../../../lib/estimator-data';
import {
  bookRepair,
  bookRevisit,
  confirmFix,
  holdRepairPrice,
  reportNotFixed,
  withdrawRequest,
} from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careServiceRequests);
  return { title: t('yourRequest') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string; quote?: string }>;
type Api = ReturnType<typeof coreApi>;

function Photos({
  title,
  photos,
  alt,
}: {
  title: string;
  photos: ServiceRequest['photos'];
  alt: string;
}) {
  if (photos.length === 0) return null;
  const t = serverT(careServiceRequests);
  return (
    <>
      <h3 className="font-heading text-base font-semibold text-ink">{title}</h3>
      <PhotoGrid
        photos={photos.map((p, index) => ({
          key: p.id,
          src: p.url,
          alt: t('photoAlt', { alt, n: index + 1 }),
          caption: p.url ? undefined : t('photoProcessing', { n: index + 1 }),
        }))}
      />
    </>
  );
}

/** A repair that cannot go on: why, and the way back to it. */
function RepairProblem({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <NextStep tone="problem" id="repair" labelledBy="repair-title">
      <h2 id="repair-title" className={NEXT_TITLE}>
        {title}
      </h2>
      <p className={NEXT_TEXT}>{children}</p>
    </NextStep>
  );
}

/** A paid request's repair: choose the job in the site's city, then a time for its held price. */
async function Repair({
  api,
  token,
  request,
  warranty,
  quoteId,
}: {
  api: Api;
  token: string;
  request: ServiceRequest;
  warranty: Warranty;
  quoteId: string | undefined;
}) {
  const [locale, t] = await Promise.all([getLocale(), getT(careServiceRequests)]);
  if (quoteId) {
    const [quote, slots] = await Promise.all([
      api.GET('/v1/package-quotes/{id}', { params: { path: { id: quoteId } } }),
      api.GET('/v1/quick-jobs/slots', {
        params: { query: { packageQuoteId: quoteId, addressId: warranty.addressId, days: 14 } },
      }),
    ]);
    const snapshot = quote.data ? quoteSnapshot(quote.data.snapshot) : null;
    if (quote.data && snapshot && slots.data) {
      return (
        <RepairTime
          requestId={request.id}
          quoteId={quoteId}
          summary={<QuoteSummary quote={snapshot} validUntil={quote.data.validUntil} />}
          days={slotDays(slots.data.starts)}
          minutes={slots.data.minutes}
          action={bookRepair}
        />
      );
    }
    const code = quote.data
      ? snapshot
        ? errorCode(slots.error)
        : 'PACKAGE_QUOTE_NOT_FOUND'
      : errorCode(quote.error);
    return (
      <RepairProblem title={errorText(code, locale)}>
        <Link href={`/account/service-requests/${request.id}#repair`} className={TEXT_LINK}>
          {t('chooseJobAgain')}
        </Link>
      </RepairProblem>
    );
  }
  const [addresses, cities] = await Promise.all([
    identity(token).GET('/v1/me/addresses'),
    servedCities(),
  ]);
  const site = addresses.data?.addresses.find((a) => a.id === warranty.addressId);
  if (!site) {
    return (
      <RepairProblem title={t('noSiteTitle')}>
        {t.rich('noSiteText', {
          link: (chunks) => (
            <Link href="/account/support/new" className={TEXT_LINK}>
              {chunks}
            </Link>
          ),
        })}
      </RepairProblem>
    );
  }
  const city = findCity(cities, site.city);
  const offers = city
    ? ((await offeredPackages(env().CORE_API_URL, city, {
        quickJobs: true,
        ...(warranty.kind === 'service' && warranty.serviceCode
          ? { service: warranty.serviceCode }
          : {}),
      })) ?? [])
    : [];
  return (
    <RepairPackages
      requestId={request.id}
      city={city ?? site.city}
      offers={offers}
      action={holdRepairPrice}
    />
  );
}

function Facts({ request, warranty }: { request: ServiceRequest; warranty: Warranty }) {
  const t = serverT(careServiceRequests);
  const locale = requestLocale();
  const live = isLive(request.status);
  const job =
    request.jobStatus && Object.hasOwn(JOB_TONE, request.jobStatus)
      ? jobStatus(request.jobStatus as JobStatus, locale)
      : undefined;
  const fact = (key: string, label: string, value: ReactNode) => ({ key, label, value });
  const items = [
    fact(
      'warranty',
      t('warranty'),
      <Link href={`/account/warranties/${warranty.id}`} className={TEXT_LINK}>
        {warranty.title}
      </Link>,
    ),
    fact(
      'answeredBy',
      t('answeredBy'),
      request.route === 'paid' ? t('paidAnswer') : (request.partyName ?? t('partyFallback')),
    ),
    request.visitStartsAt
      ? fact(
          'revisit',
          request.visitedAt ? t('visited') : t('revisit'),
          moment(request.visitedAt ?? request.visitStartsAt),
        )
      : null,
    live && request.respondBy ? fact('answerBy', t('answerBy'), moment(request.respondBy)) : null,
    live && request.resolveBy ? fact('putRightBy', t('putRightBy'), day(request.resolveBy)) : null,
    request.returnStatus
      ? fact(
          'replacement',
          t('replacement'),
          warrantyReturnStatus(request.returnStatus, locale) ?? request.returnStatus,
        )
      : null,
    request.quickJobId
      ? fact(
          'repairJob',
          t('repairJob'),
          <Link href={`/account/jobs/${request.quickJobId}`} className={TEXT_LINK}>
            {job?.label ?? t('seeJob')}
          </Link>,
        )
      : null,
    request.resolvedAt ? fact('resolved', t('resolved'), day(request.resolvedAt)) : null,
  ];
  return (
    <Panel id="facts" title={t('factsTitle')}>
      <FactList className="lg:grid-cols-1" items={items.filter((i) => i !== null)} />
    </Panel>
  );
}

export default async function ServiceRequestPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(careServiceRequests),
  ]);
  if (!REQUEST_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/service-requests/${id}`);
  const api = coreApi(customer.token);
  const { data: request, response } = await api.GET('/v1/service-requests/{id}', {
    params: { path: { id } },
  });
  if (response.status === 404) notFound();
  if (!request) throw new Error(`service request failed with HTTP ${response.status}`);
  const found = await api.GET('/v1/warranties/{id}', {
    params: { path: { id: request.warrantyId } },
  });
  if (!found.data) throw new Error(`warranty failed with HTTP ${found.response.status}`);
  const warranty = found.data.warranty;
  const steps = requestSteps(request);
  const slots =
    // The claim's own times: a claim filed keeps its revisits after the cover ends (W3).
    steps.bookVisit && request.route === 'vendor'
      ? (
          await api.GET('/v1/service-requests/{id}/visit-slots', {
            params: { path: { id: request.id }, query: { days: 14 } },
          })
        ).data
      : undefined;
  const state = requestStatus(request, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/service-requests', label: t('serviceRequests') }}
        title={request.title}
        meta={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 break-words">
              {routeLine(request.route, request.partyName, locale)} ·{' '}
              {t('asked', { date: day(request.createdAt) })}
            </span>
            <StatusBadge label={state.label} tone={state.tone} />
          </span>
        }
      />
      {noticeText(search.notice, locale) ? (
        <Notice tone="success">{noticeText(search.notice, locale)}</Notice>
      ) : null}
      {search.error ? <Notice tone="danger">{errorText(search.error, locale)}</Notice> : null}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
          <RequestActions
            request={request}
            revisitDays={slots?.calendar ? slotDays(slots.starts) : []}
            actions={{ bookRevisit, confirmFix, reportNotFixed, withdraw: withdrawRequest }}
            repair={
              <Repair
                api={api}
                token={customer.token}
                request={request}
                warranty={warranty}
                quoteId={repairStep(search).quoteId}
              />
            }
          />
          {request.status === 'declined' && request.declineReason ? (
            <Panel id="declined" title={t('declinedTitle')}>
              <blockquote className={QUOTE}>{request.declineReason}</blockquote>
              <Muted>{t('declinedText')}</Muted>
            </Panel>
          ) : null}
          {request.resolution ? (
            <Panel id="resolution" title={t('resolutionTitle')}>
              <blockquote className={QUOTE}>{request.resolution}</blockquote>
            </Panel>
          ) : null}
          {request.proofPhotos.length > 0 ? (
            <Panel id="proof" title={t('proofTitle')}>
              <Photos title={t('afterRevisit')} photos={request.proofPhotos} alt={t('workDone')} />
            </Panel>
          ) : null}
          <Panel id="told" title={t('toldTitle')}>
            <blockquote className={QUOTE}>{request.description}</blockquote>
            <Photos title={t('yourPhotos')} photos={request.photos} alt={t('whatIsWrong')} />
          </Panel>
        </div>
        <aside
          className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6"
          aria-label={t('requestDetails')}
        >
          <Facts request={request} warranty={warranty} />
        </aside>
      </div>
    </AccountPage>
  );
}
