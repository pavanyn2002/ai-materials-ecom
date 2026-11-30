// `/about` (TF-UI-10: with real numbers or none). The About page in the site's look: the story
// in one line, what we hold to, how a project goes and the company's legal identity. No fixed
// stats: the only numbers here are the live cities (core-api's registry) and the services the
// site lists, counted when it renders.
import { BadgeCheck, Building2, ListChecks, LockKeyhole, ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageFrame } from '../../components/page-frame';
import {
  CtaBanner,
  FeatureCards,
  InfoCard,
  SectionHead,
  StepCards,
  cta,
} from '../../components/public/sections';
import { publicAbout } from '../../i18n/messages/public-about';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { runtimeBrand } from '../../lib/brand';
import { registryCities } from '../../lib/cities';
import { siteUrl } from '../../lib/content';
import { services } from '../../lib/places';

const PATH = '/about';

const VALUES = [
  { title: 'value1Title', text: 'value1Body', icon: <ListChecks /> },
  { title: 'value2Title', text: 'value2Body', icon: <LockKeyhole /> },
  { title: 'value3Title', text: 'value3Body', icon: <BadgeCheck /> },
  { title: 'value4Title', text: 'value4Body', icon: <ShieldCheck /> },
] as const;

const STEPS = [
  { title: 'step1Title', text: 'step1Body' },
  { title: 'step2Title', text: 'step2Body' },
  { title: 'step3Title', text: 'step3Body' },
  { title: 'step4Title', text: 'step4Body' },
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(publicAbout)]);
  return {
    title: t('title', { brand: brand.names.product }),
    description: t('metaDescription', { brand: brand.names.product }),
    alternates: await pageAlternates(PATH),
  };
}

export default async function AboutPage() {
  const [brand, locale, t, cities, offered] = await Promise.all([
    runtimeBrand(),
    getLocale(),
    getT(publicAbout),
    registryCities(),
    services(),
  ]);
  const product = brand.names.product;
  const liveCities = (cities ?? []).filter((city) => city.status === 'live').length;
  // A count core-api could not give is left out, never guessed.
  const facts = [
    liveCities > 0 ? t('factCities', { count: liveCities }) : null,
    offered.length > 0 ? t('factServices', { count: offered.length }) : null,
    t('factHeld'),
  ].filter((fact): fact is string => fact !== null);
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: t('eyebrow'), path: PATH }]}
      eyebrow={t('eyebrow')}
      title={t('heading')}
      lede={t('lede', { brand: product, entity: brand.legal.entityName })}
      after={
        <CtaBanner id="about-cta" title={t('ctaTitle')} text={t('ctaText')}>
          <Link className={cta('signal')} href={localeHref(locale, '/#lead')}>
            {t('startProject')}
          </Link>
          <Link className={cta('outline')} href={localeHref(locale, '/support')}>
            {t('contactUs')}
          </Link>
        </CtaBanner>
      }
    >
      <ul data-ds aria-label={t('factsLabel')} className="mb-12 grid gap-4 sm:grid-cols-3">
        {facts.map((fact) => (
          <li
            key={fact}
            className="rounded-2xl border border-border bg-surface p-5 font-heading text-lg font-semibold text-ink shadow-sm"
          >
            {fact}
          </li>
        ))}
      </ul>
      <section data-ds aria-labelledby="about-values" className="mb-12">
        <SectionHead id="about-values" eyebrow={t('valuesEyebrow')} title={t('valuesTitle')} />
        <FeatureCards
          columns={4}
          items={VALUES.map((value) => ({
            title: t(value.title),
            text: t(value.text),
            icon: value.icon,
          }))}
        />
      </section>
      <section data-ds aria-labelledby="about-how" className="mb-12">
        <SectionHead id="about-how" eyebrow={t('howEyebrow')} title={t('howTitle')} />
        <StepCards steps={STEPS.map((step) => ({ title: t(step.title), text: t(step.text) }))} />
      </section>
      <div data-ds className="max-w-2xl">
        <InfoCard title={t('companyTitle')} icon={<Building2 />}>
          <p>
            {t('companyText', {
              brand: product,
              entity: brand.legal.entityName,
              address: brand.legal.address,
            })}
          </p>
          <p className="mt-1 text-xs">
            {t('cin', { cin: brand.legal.cin })} · {t('gstin', { gstin: brand.legal.gstin })}
          </p>
        </InfoCard>
      </div>
    </PageFrame>
  );
}
