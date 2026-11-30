// The complainant's copy (docs/design/consumer-protection-2026.md CP9): one request exactly as it
// was recorded, whoever recorded it (the customer on the site, Support from a call, or a complaint
// the National Consumer Helpline forwarded), with its reference, its deadlines, the Grievance
// Officer and the helpline, to keep or print. core-api never changes the recorded words but by
// erasure (migration 0167), so this page and a printout of it always agree. In the site's look
// (TF-UI-12).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Facts, Panel } from '../../../../../../components/account/ds';
import { ConsumerHelplineBlock } from '../../../../../../components/consumer-helpline';
import { cta, TEXT_LINK } from '../../../../../../components/ds/styles';
import { PrintButton } from '../../../../../../components/print-button';
import { careSupport } from '../../../../../../i18n/messages/care-support';
import { publicSupport } from '../../../../../../i18n/messages/public-support';
import { getLocale, getT } from '../../../../../../i18n/server';
import { day, moment } from '../../../../../../lib/account/format';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { kinds, recordedComplaint, TICKET_ID } from '../../../../../../lib/account/support';
import { runtimeBrand } from '../../../../../../lib/brand';
import { consumerHelpline } from '../../../../../../lib/site-data';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careSupport);
  return { title: t('copyTitle'), robots: { index: false } };
}

type Params = Promise<{ id: string }>;

// i18n-ignore: class names
const QUOTE =
  'border-border text-ink border-l-4 pl-4 text-sm leading-relaxed break-words whitespace-pre-line';

export default async function ComplaintCopyPage({ params }: { params: Params }) {
  const [{ id }, locale, t, tPublic] = await Promise.all([
    params,
    getLocale(),
    getT(careSupport),
    getT(publicSupport),
  ]);
  if (!TICKET_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/support/${id}/copy`);
  const [{ data, response }, brand, helpline] = await Promise.all([
    coreApi(customer.token).GET('/v1/support/tickets/{id}', { params: { path: { id } } }),
    runtimeBrand(),
    consumerHelpline(),
  ]);
  if (response.status === 404) notFound();
  if (!data) throw new Error(`support ticket failed with HTTP ${response.status}`);
  const { ticket } = data;
  const recorded = recordedComplaint(ticket, data.entries, locale);
  const officer = brand.support.grievanceOfficer;
  return (
    <AccountPage narrow>
      <AccountHead
        back={{ href: `/account/support/${id}`, label: t('copyBack') }}
        title={t('copyTitle')}
        lede={t('copyLede')}
      />
      <section
        data-ds
        aria-labelledby="copy-facts"
        className="rounded-container border border-border bg-surface p-5 sm:p-6"
      >
        <h2 id="copy-facts" className="sr-only">
          {t('requestDetails')}
        </h2>
        <Facts
          items={[
            {
              key: 'reference',
              label: t('copyReference'),
              value: <code className="font-mono text-xs break-all">{ticket.id}</code>,
            },
            { key: 'kind', label: t('copyKind'), value: kinds(locale)[ticket.kind].label },
            {
              key: 'recorded',
              label: t('copyRecorded'),
              value: <time dateTime={recorded.recordedAt}>{moment(recorded.recordedAt)}</time>,
            },
            { key: 'how', label: t('copyHow'), value: recorded.how },
            ...(recorded.about.length > 0
              ? [
                  {
                    key: 'about',
                    label: t('copyAbout'),
                    value: recorded.about.map((ref) => (
                      <code key={ref} className="font-mono text-xs break-all">
                        {ref}{' '}
                      </code>
                    )),
                  },
                ]
              : []),
            {
              key: 'respond',
              label: ticket.kind === 'grievance' ? t('copyAcknowledged') : t('copyRespond'),
              value: moment(ticket.firstResponseAt ?? ticket.respondBy),
            },
            { key: 'resolve', label: t('copyResolve'), value: day(ticket.resolveBy) },
          ]}
        />
      </section>
      <Panel id="copy-words" title={t('copySubject')}>
        <p className={QUOTE}>{ticket.subject}</p>
        {recorded.text ? (
          <>
            <h2 className="font-heading text-lg leading-snug font-semibold text-ink sm:text-xl">
              {t('copyText')}
            </h2>
            <p className={QUOTE}>{recorded.text}</p>
          </>
        ) : null}
      </Panel>
      <Panel id="copy-officer" title={t('copyOfficer')}>
        <p className="text-sm leading-relaxed break-words text-ink">
          {tPublic('officer', {
            name: officer.name,
            designation: officer.designation,
            entity: brand.legal.entityName,
          })}{' '}
          ·{' '}
          <a href={`mailto:${officer.email}`} className={TEXT_LINK}>
            {officer.email}
          </a>{' '}
          ·{' '}
          <a href={`tel:${officer.phone}`} className={TEXT_LINK}>
            {officer.phone}
          </a>
        </p>
      </Panel>
      <ConsumerHelplineBlock helpline={helpline} id="copy-helpline" />
      <div>
        <PrintButton className={cta('brand', 'md')} />
      </div>
    </AccountPage>
  );
}
