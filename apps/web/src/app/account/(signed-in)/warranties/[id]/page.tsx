// One warranty in the wallet (docs/design/warranties.md §4): its terms, dates and who answers for
// it, the source's invoices, the customer's own documents (a warranty card, a bill), and asking for
// service from it with its requests so far (R2-41). In the site's look (TF-UI-40).
import { Badge } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Facts,
  Muted,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { TEXT_LINK } from '../../../../../components/ds/styles';
import { AskForService, RequestList } from '../../../../../components/account/service-request-form';
import { WarrantyDocuments } from '../../../../../components/account/warranty-documents';
import { hasKey } from '../../../../../i18n/catalogue';
import { careWarranties } from '../../../../../i18n/messages/care-warranties';
import { getLocale, getT } from '../../../../../i18n/server';
import { calendarDay, istToday, rupees, TONE_BADGE } from '../../../../../lib/account/format';
import { errorText, noticeText } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { hasRevisits, type VisitSlots } from '../../../../../lib/account/service-requests';
import { storefrontSettings } from '../../../../../lib/site-data';
import {
  coverLine,
  kindLine,
  monthsText,
  sourceLink,
  WARRANTY_ID,
  warrantyStatus,
} from '../../../../../lib/account/warranties';
import { askForService } from '../../service-requests/actions';
import { saveWarrantyDocuments } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careWarranties);
  return { title: t('yourWarranty') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

export default async function WarrantyPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, { notice, error }, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(careWarranties),
  ]);
  if (!WARRANTY_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/warranties/${id}`);
  const api = coreApi(customer.token);
  const [{ data, response }, settings, listed] = await Promise.all([
    api.GET('/v1/warranties/{id}', { params: { path: { id } } }),
    storefrontSettings(),
    api.GET('/v1/service-requests', { params: { query: { warrantyId: id } } }),
  ]);
  if (response.status === 404) notFound();
  if (!data) throw new Error(`warranty failed with HTTP ${response.status}`);
  const { warranty: w, party, invoices, documents, checkoutId } = data;
  const requests = listed.data?.requests ?? [];
  // A claim on work may name its revisit; no times (or none to be had) leaves it to the vendor.
  const slots: VisitSlots | null = hasRevisits(w)
    ? ((
        await api.GET('/v1/warranties/{id}/visit-slots', {
          params: { path: { id }, query: { days: 14 } },
        })
      ).data ?? null)
    : null;
  const source = sourceLink(w, checkoutId, locale);
  const status = warrantyStatus(w.status, locale);
  const answerer = party.name
    ? t(w.kind === 'product' ? 'soldBy' : 'workBy', { name: party.name })
    : null;
  const paper = (kind: string) => {
    const key = `paper.${kind}`;
    return hasKey(careWarranties, key) ? t(key) : t('invoice');
  };
  return (
    <AccountPage narrow>
      <AccountHead
        back={{ href: '/account/warranties', label: t('warranties') }}
        title={w.title}
        meta={[kindLine(w, locale), monthsText(w.months, locale), answerer]
          .filter(Boolean)
          .join(' · ')}
      />
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      <Panel
        id="warranty-cover"
        tone="raised"
        title={
          <Badge tone={TONE_BADGE[status.tone]} data-status={w.status} className="text-sm">
            {status.label}
          </Badge>
        }
      >
        <p className="text-sm leading-relaxed text-ink">
          {coverLine(w, istToday(), locale, settings.warrantyReminderDays)}
        </p>
        <Facts
          items={[
            { key: 'starts', label: t('starts'), value: calendarDay(w.startsOn) },
            { key: 'ends', label: t('ends'), value: calendarDay(w.endsOn) },
            {
              key: 'from',
              label: t('from'),
              value: (
                <Link href={source.href} className={TEXT_LINK}>
                  {source.label}
                </Link>
              ),
            },
          ]}
        />
      </Panel>
      <Panel id="warranty-terms" title={t('termsTitle')}>
        <blockquote className="border-l-2 border-border pl-3 text-sm leading-relaxed whitespace-pre-wrap text-ink">
          {w.terms}
        </blockquote>
        <Muted>{w.kind === 'product' ? t('sellerAnswers') : t('contractorAnswers')}</Muted>
      </Panel>
      {invoices.length > 0 ? (
        <Panel id="warranty-invoices" title={t('invoices')}>
          <ul aria-label={t('invoices')} className="flex flex-col gap-2 text-sm text-ink">
            {invoices.map((i) => (
              <li key={i.id} className="min-w-0 [overflow-wrap:anywhere]">
                {t('invoiceLine', {
                  paper: paper(i.kind),
                  number: i.number,
                  amount: rupees(i.totalPaise),
                })}
                {i.document?.url ? (
                  <>
                    {' · '}
                    <a
                      href={i.document.url}
                      rel="noopener noreferrer"
                      target="_blank"
                      className={TEXT_LINK}
                    >
                      {t('pdf')}
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {listed.data ? (
        <AskForService
          warranty={w}
          partyName={party.name}
          requests={requests}
          slots={slots}
          action={askForService}
        />
      ) : (
        <Notice tone="danger">{t('requestsError')}</Notice>
      )}
      {requests.length > 0 ? (
        <Panel id="warranty-requests" title={t('requestsTitle')} tone="plain">
          <RequestList requests={requests} label={t('requestsLabel')} />
        </Panel>
      ) : null}
      <WarrantyDocuments
        warrantyId={w.id}
        version={w.version}
        documents={documents}
        max={settings.warrantyMaxDocuments}
        editable={w.status !== 'void'}
        save={saveWarrantyDocuments}
      />
    </AccountPage>
  );
}
