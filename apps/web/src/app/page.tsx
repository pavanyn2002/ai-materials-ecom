// The homepage (docs/design/content.md §2), merchandised in the CMS, laid out as TB-02's neutral
// construction marketplace (docs/design/re-skin.md, "Landing pages"): the hero (the city, the
// title, the service search, the two calls to action, the facts the page read and an example
// project's money line), the escrow policy's promises, what the platform does (projects,
// materials, checked professionals, held milestones, each into its flow), the services Ops publish
// (services-and-pages.md), the materials shop, the featured collections, the quick jobs as a rate
// card, how payment works, the questions, the cities we serve, the "ready when you are" band and
// the lead form (public-site.md §3). No fixed stats, review counts or case studies:
// every fact is the escrow policy's (R1 plan §5.3, D18) or a count of what the CMS, Catalogue
// or core-api returned. The CMS names the featured collections by slug (marketplace-operations.md
// §9 Q1); those published show after the materials, in the CMS's order, or by the visitor's style
// when they took the quiz (style-quiz.md ST5: only reordered). The page's own words are in its
// language; the CMS's stay as written (U12). In one product (editions.md §4.4) the page keeps only
// that product's sections and the shared ones, and reads nothing for the other.
import type { Metadata } from 'next';
import Link from 'next/link';
import { CityLinks, OfferPillars, QuickJobRates } from '../components/home/bands';
import { HomeHero } from '../components/home/hero';
import { LeadForm } from '../components/lead-form';
import { JsonLd } from '../components/page-frame';
import {
  CtaBanner,
  FaqList,
  MoreLink,
  Section,
  SectionHead,
  StepCards,
  TrustStrip,
  cta,
} from '../components/public/sections';
import { ServiceGrid } from '../components/service-parts';
import { SiteShell } from '../components/site-chrome';
import { publicHome } from '../i18n/messages/public-home';
import { localeHref } from '../i18n/routing';
import { getLocale, getT, pageAlternates } from '../i18n/server';
import { env } from '../lib/config';
import { absolute, cms } from '../lib/content';
import { offeredPackages } from '../lib/estimate';
import { homeFacts } from '../lib/home';
import { services } from '../lib/places';
import { homeServices } from '../lib/service-pages';
import { registryCities, siteCities } from '../lib/cities';
import { param, serviceOptions, type Search } from '../lib/site';
import { visitorStyle } from '../lib/site-data';
import { homeShop } from '../editions';
import type { Homepage } from '../lib/types';
import { runtimeBrand } from '../lib/brand';
import { edition } from '../lib/edition';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await runtimeBrand();
  return {
    title: { absolute: brand.names.product },
    alternates: await pageAlternates('/'),
  };
}

/** Facts of the escrow policy (R1 plan §5.3, D18), said once as the trust strip. */
const PROMISES = ['promise1', 'promise2', 'promise3', 'promise4', 'promise5'] as const;

/** How a project's money moves, step by step (milestones.md §3). */
const HOW = [
  { title: 'how1Title', text: 'how1Body' },
  { title: 'how2Title', text: 'how2Body' },
  { title: 'how3Title', text: 'how3Body' },
  { title: 'how4Title', text: 'how4Body' },
  { title: 'how5Title', text: 'how5Body' },
] as const;

const FAQS = [
  { question: 'faq1Q', answer: 'faq1A' },
  { question: 'faq2Q', answer: 'faq2A' },
  { question: 'faq3Q', answer: 'faq3A' },
  { question: 'faq4Q', answer: 'faq4A' },
] as const;

export default async function HomepageView({ searchParams }: { searchParams: Promise<Search> }) {
  const homepage = cms().global<Homepage>('homepage');
  const [brand, { home: homeCity }, locale, t, { parts }] = await Promise.all([
    runtimeBrand(),
    siteCities(),
    getLocale(),
    getT(publicHome),
    edition(),
  ]);
  // Each product's sections only where it is part of the edition (Combined: all of them).
  const hasServices = parts['catalogue.services'];
  const hasProjects = parts.projects;
  const hasShop = parts['catalogue.products'];
  const [home, offered, search, quick, shop, cities] = await Promise.all([
    homepage,
    hasServices ? services() : [],
    searchParams,
    hasProjects ? offeredPackages(env().CORE_API_URL, homeCity, { quickJobs: true }) : null,
    // The materials shop's top categories and featured collections (docs/design/storefront.md §4),
    // read as soon as the CMS answers, beside the rest.
    hasShop
      ? homeShop(
          homepage.then((h) => h?.featuredCollections),
          visitorStyle(),
        )
      : null,
    registryCities(),
  ]);
  const featuredCodes = new Set((home?.featuredServices ?? []).map((s) => s.serviceCode));
  const featured = homeServices(offered, featuredCodes);
  const live = (cities ?? []).filter((city) => city.status === 'live');
  const facts = homeFacts({
    services: offered.length,
    cities: live.length,
    categories: shop?.categories ?? 0,
    quickJobs: quick?.length ?? 0,
  });
  // The CMS's own title wins, unless it is only the product's name.
  const cmsTitle =
    home?.heroTitle && home.heroTitle !== brand.names.product ? home.heroTitle : null;
  const href = (path: string) => localeHref(locale, path);
  return (
    <>
      <SiteShell>
        <main id="main">
          <HomeHero
            title={cmsTitle}
            text={home?.heroText ?? t('heroText')}
            city={homeCity}
            facts={facts}
            hasProjects={hasProjects}
          />

          {hasProjects ? (
            <TrustStrip label={t('promisesLabel')} items={PROMISES.map((key) => t(key))} />
          ) : null}

          <OfferPillars parts={parts} />

          {hasServices ? (
            <Section id="services" tone="surface" aria-labelledby="home-services">
              <SectionHead
                id="home-services"
                eyebrow={t('servicesEyebrow')}
                title={t('servicesTitle')}
                lede={t('servicesLede')}
                action={
                  featured.length > 0 ? (
                    <MoreLink href={href('/services')}>{t('allServices')}</MoreLink>
                  ) : undefined
                }
              />
              {featured.length > 0 ? (
                <ServiceGrid services={featured} />
              ) : (
                <p className="rounded-container border border-dashed border-border-strong p-8 text-center text-ink-muted">
                  {t('servicesEmpty')}
                </p>
              )}
            </Section>
          ) : null}

          {shop?.index}

          {shop?.collections}

          {hasProjects ? <QuickJobRates jobs={quick} /> : null}

          {hasProjects ? (
            <Section id="how" tone="surface" aria-labelledby="home-how" className="scroll-mt-20">
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
                <div className="flex flex-col items-start gap-2 lg:sticky lg:top-24 lg:self-start">
                  <SectionHead
                    id="home-how"
                    eyebrow={t('howEyebrow')}
                    title={t('howTitle')}
                    lede={t('howLede')}
                  />
                  <Link className={cta('signal')} href={href('/#lead')}>
                    {t('startProject')}
                  </Link>
                </div>
                <StepCards
                  layout="column"
                  steps={HOW.map((step) => ({ title: t(step.title), text: t(step.text) }))}
                />
              </div>
            </Section>
          ) : null}

          {hasProjects ? (
            <Section aria-labelledby="home-faq">
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
                <SectionHead id="home-faq" eyebrow={t('faqEyebrow')} title={t('faqTitle')} />
                <FaqList
                  faqs={FAQS.map((faq) => ({ question: t(faq.question), answer: t(faq.answer) }))}
                />
              </div>
            </Section>
          ) : null}

          <CityLinks cities={live} />

          <CtaBanner id="home-ready" title={t('readyTitle')} text={t('readyText')}>
            {hasServices ? (
              <Link className={cta('signal')} href={href('/#lead')}>
                {t('startProject')}
              </Link>
            ) : null}
            <a className={cta('outline')} href={`tel:${brand.support.phone}`}>
              {t('callUs', { phone: brand.support.phone })}
            </a>
          </CtaBanner>

          {hasServices ? (
            <LeadForm
              brand={brand}
              returnTo="/"
              status={param(search, 'lead')}
              services={serviceOptions(offered)}
            />
          ) : null}
        </main>
      </SiteShell>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          // i18n-ignore: schema.org type
          '@type': 'WebSite',
          name: brand.names.product,
          url: absolute('/'),
        }}
      />
    </>
  );
}
