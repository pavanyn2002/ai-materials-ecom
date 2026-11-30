// Help and complaints (support.md §1; Consumer Protection (E-Commerce) Rules 2020 r.4(4)–(5)): how
// to reach us, the Grievance Officer and the published timelines, and the way to raise a request
// from the account. No sign-in needed to read it. TC-01 (consumer-protection-2026.md CP8, CP11): the
// officer's designation and phone, and the National Consumer Helpline. The site's "Contact us" look
// (TF-UI-10): contact cards with the legal identity, and its contact form
// becomes the lead form (new work) beside the support desk (everything else).
import { Building2, Mail, MessageSquareText, Phone, ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ConsumerHelplineBlock } from '../../components/consumer-helpline';
import { LeadForm } from '../../components/lead-form';
import { PageFrame } from '../../components/page-frame';
import { InfoCard, cta } from '../../components/public/sections';
import { publicSupport } from '../../i18n/messages/public-support';
import { getT, pageAlternates } from '../../i18n/server';
import { siteUrl } from '../../lib/content';
import { runtimeBrand } from '../../lib/brand';
import { services } from '../../lib/places';
import { param, serviceOptions, type Search } from '../../lib/site';
import { consumerHelpline, storefrontSettings } from '../../lib/site-data';

const PATH = '/support';
const LINK = 'text-brand-ink font-semibold underline-offset-4 hover:underline';

export async function generateMetadata(): Promise<Metadata> {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(publicSupport)]);
  return {
    title: t('title'),
    description: t('metaDescription', { brand: brand.names.product }),
    alternates: await pageAlternates(PATH),
  };
}

export default async function SupportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [brand, t, search] = await Promise.all([runtimeBrand(), getT(publicSupport), searchParams]);
  // The grievance timelines in force (configuration.md C7).
  const [settings, helpline, offered] = await Promise.all([
    storefrontSettings(),
    consumerHelpline(),
    services(),
  ]);
  const officer = brand.support.grievanceOfficer;
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: t('title'), path: PATH }]}
      eyebrow={t('eyebrow')}
      title={t('title')}
      lede={t('lede')}
      after={
        <LeadForm
          brand={brand}
          returnTo={PATH}
          status={param(search, 'lead')}
          services={serviceOptions(offered)}
          title={t('leadTitle')}
          lede={t('leadLede')}
        />
      }
    >
      <div
        data-ds
        className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]"
      >
        <section
          aria-labelledby="raise"
          className="flex flex-col items-start gap-4 rounded-3xl bg-brand p-6 text-on-brand shadow-xl sm:p-8"
        >
          <span
            className="flex size-11 items-center justify-center rounded-xl bg-on-brand/15 [&_svg]:size-5"
            aria-hidden="true"
          >
            <MessageSquareText />
          </span>
          <h2 id="raise" className="font-heading text-2xl font-bold tracking-tight">
            {t('raiseTitle')}
          </h2>
          <p className="text-base leading-relaxed opacity-90">{t('raiseText')}</p>
          <Link href="/account/support/new" className={cta('signal')}>
            {t('signIn')}
          </Link>
        </section>
        <section aria-labelledby="reach" className="flex flex-col gap-4">
          <h2 id="reach" className="font-heading text-xl font-bold tracking-tight text-ink">
            {t('reachTitle')}
          </h2>
          <InfoCard title={t('phone')} icon={<Phone />}>
            <a className={LINK} href={`tel:${brand.support.phone}`}>
              {brand.support.phone}
            </a>
          </InfoCard>
          <InfoCard title={t('email')} icon={<Mail />}>
            <a className={LINK} href={`mailto:${brand.email.supportAddress}`}>
              {brand.email.supportAddress}
            </a>
          </InfoCard>
          <InfoCard title={t('officeTitle')} icon={<Building2 />}>
            <p className="font-medium text-ink">{brand.legal.entityName}</p>
            <p>{brand.legal.address}</p>
            <p className="mt-1 text-xs">
              {t('cin', { cin: brand.legal.cin })} · {t('gstin', { gstin: brand.legal.gstin })}
            </p>
          </InfoCard>
        </section>
      </div>
      <section
        data-ds
        id="grievance"
        aria-labelledby="grievance-title"
        className="mt-10 flex scroll-mt-24 flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-signal-soft text-signal-ink [&_svg]:size-5"
            aria-hidden="true"
          >
            <ShieldCheck />
          </span>
          <div className="flex flex-col gap-1">
            <h2
              id="grievance-title"
              className="font-heading text-xl font-bold tracking-tight text-ink"
            >
              {t('grievanceTitle')}
            </h2>
            <p className="text-sm text-ink-muted">{t('grievanceCard')}</p>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-ink">
          {t('officer', {
            name: officer.name,
            designation: officer.designation,
            entity: brand.legal.entityName,
          })}{' '}
          ·{' '}
          <a className={LINK} href={`mailto:${officer.email}`}>
            {officer.email}
          </a>{' '}
          ·{' '}
          <a className={LINK} href={`tel:${officer.phone}`}>
            {officer.phone}
          </a>
        </p>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-muted">
          <li>{t('ack', { hours: settings.grievanceAckHours })}</li>
          <li>{t('resolve', { days: settings.grievanceResolveDays })}</li>
          <li>{t('otherRequests')}</li>
        </ul>
        <h3 id="takedowns" className="font-heading text-base font-bold text-ink">
          {t('takedownTitle')}
        </h3>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-muted">
          <li>{t('takedownOrders')}</li>
          <li>{t('takedownUrgent')}</li>
          <li>{t('takedownInclude')}</li>
        </ul>
      </section>
      <ConsumerHelplineBlock helpline={helpline} />
    </PageFrame>
  );
}
