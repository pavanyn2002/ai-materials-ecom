// The homepage's bands (docs/design/re-skin.md, "Landing pages"): what the platform does (four
// pillars, each leading into a flow that already exists), the materials shop's top categories, the
// quick jobs as a rate card, and the cities that are live. Each takes what the page read and
// renders nothing when it has nothing; the words come from the homepage's catalogue, in the
// page's language, and every link keeps it.
import { contentPath } from '@platform/contracts/content';
import type { EditionPart } from '@platform/kernel';
import { Building2, HardHat, Layers, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { publicHome } from '../../i18n/messages/public-home';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { duration, priceLabel, type Offer } from '../../lib/estimate';
import { categoryPath } from '../../lib/storefront/paths';
import { MoreLink, Section, SectionHead } from '../public/sections';
import { MATERIALS, Swatch } from '../showroom';

type HomeKey = keyof (typeof publicHome)['en'];

// i18n-ignore: class names
const FOCUS = 'outline-none focus-visible:ring-3 focus-visible:ring-focus-ring';

/** The four things the platform does, each with the flow it leads into. */
const PILLARS: readonly {
  title: HomeKey;
  body: HomeKey;
  link: HomeKey;
  href: string;
  icon: ReactNode;
  /** The part of the edition it belongs to (editions.md §4.4). */
  part: EditionPart;
}[] = [
  {
    title: 'pillarProjectsTitle',
    body: 'pillarProjectsBody',
    link: 'startProject',
    href: '/#lead',
    icon: <Building2 />,
    part: 'projects',
  },
  {
    title: 'pillarMaterialsTitle',
    body: 'pillarMaterialsBody',
    link: 'pillarMaterialsLink',
    href: '/products',
    icon: <Layers />,
    part: 'catalogue.products',
  },
  {
    title: 'pillarProsTitle',
    body: 'pillarProsBody',
    link: 'pillarProsLink',
    href: '/pros',
    icon: <HardHat />,
    part: 'network.pro',
  },
  {
    title: 'pillarMoneyTitle',
    body: 'pillarMoneyBody',
    link: 'seePayment',
    href: '/#how',
    icon: <ShieldCheck />,
    part: 'projects',
  },
];

/**
 * "What you can do here": four ruled columns, numbered, each ending in its link; only those of
 * the edition's parts when given (all of them in Combined).
 */
export function OfferPillars({ parts }: { parts?: Readonly<Record<EditionPart, boolean>> } = {}) {
  const pillars = PILLARS.filter((pillar) => parts?.[pillar.part] ?? true);
  if (pillars.length === 0) return null;
  const t = serverT(publicHome);
  return (
    <Section id="offer" aria-labelledby="home-offer">
      <SectionHead
        id="home-offer"
        eyebrow={t('offerEyebrow')}
        title={t('offerTitle')}
        lede={t('offerLede')}
      />
      <ul className="grid grid-cols-1 gap-px overflow-clip rounded-container border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        {pillars.map((pillar, index) => (
          <li key={pillar.title} className="flex flex-col gap-4 bg-surface p-6">
            <div className="flex items-center justify-between" aria-hidden="true">
              <span className="font-heading text-sm font-bold text-ink-subtle tabular-nums">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="text-brand-ink [&_svg]:size-6">{pillar.icon}</span>
            </div>
            <h3 className="font-heading text-xl font-semibold tracking-tight text-ink">
              {t(pillar.title)}
            </h3>
            <p className="text-sm leading-relaxed text-ink-muted">{t(pillar.body)}</p>
            <Link
              href={serverHref(pillar.href)}
              className={`mt-auto inline-flex min-h-11 items-center gap-1 self-start rounded-control text-sm font-semibold text-brand-ink underline-offset-4 hover:underline ${FOCUS}`}
            >
              {t(pillar.link)}
              <span aria-hidden="true">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export interface ShopCategory {
  id: string;
  slug: string;
  name: string;
}

/** The materials shop's top categories, each on a drawn swatch of a material. */
export function MaterialIndex({ categories }: { categories: readonly ShopCategory[] }) {
  if (categories.length === 0) return null;
  const t = serverT(publicHome);
  return (
    <Section id="materials" tone="sunken" aria-labelledby="home-materials">
      <SectionHead
        id="home-materials"
        eyebrow={t('materialsEyebrow')}
        title={t('materialsTitle')}
        action={<MoreLink href={serverHref('/products')}>{t('allMaterials')}</MoreLink>}
      />
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {categories.map((category, index) => (
          <li key={category.id}>
            <Link
              href={serverHref(categoryPath(category.slug))}
              className={`group flex h-full flex-col overflow-clip rounded-container border border-border bg-surface text-ink transition-colors hover:border-border-strong motion-reduce:transition-none [&_.swatch]:block [&_.swatch]:aspect-[4/3] [&_.swatch]:w-full ${FOCUS}`}
            >
              <Swatch material={MATERIALS[(index + 3) % MATERIALS.length]!} />
              <span className="flex items-center justify-between gap-2 p-3 text-sm font-semibold">
                <span className="underline-offset-4 group-hover:underline">{category.name}</span>
                <span className="text-ink-subtle" aria-hidden="true">
                  →
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The quick jobs as a rate card: the job, then its fixed price and time, on ruled rows. */
export function QuickJobRates({ jobs }: { jobs: readonly Offer[] | null }) {
  if (!jobs || jobs.length === 0) return null;
  const t = serverT(publicHome);
  const locale = requestLocale();
  return (
    <Section aria-labelledby="home-quick">
      <SectionHead
        id="home-quick"
        eyebrow={t('quickEyebrow')}
        title={t('quickTitle')}
        action={<MoreLink href={serverHref('/quick-jobs')}>{t('allQuickJobs')}</MoreLink>}
      />
      <ul className="grid grid-cols-1 border-t border-border lg:grid-cols-2 lg:gap-x-12">
        {jobs.slice(0, 6).map((job) => (
          <li key={job.slug} className="border-b border-border">
            <Link
              href={serverHref(`/quick-jobs/${job.slug}`)}
              className={`group flex min-h-14 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-4 ${FOCUS}`}
            >
              <span className="font-heading text-base font-semibold text-ink group-hover:text-brand-ink">
                {job.name}
              </span>
              <span className="text-sm text-ink-muted tabular-nums">
                {priceLabel(job, locale)} · {duration(job.jobMinutes ?? 60, locale)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-6">
        <MoreLink href={serverHref('/estimate')}>{t('biggerWork')}</MoreLink>
      </p>
    </Section>
  );
}

export interface LiveCity {
  slug: string;
  name: string;
}

/** The cities that are live, each linked to its page. */
export function CityLinks({ cities }: { cities: readonly LiveCity[] }) {
  if (cities.length === 0) return null;
  const t = serverT(publicHome);
  return (
    <Section aria-labelledby="home-cities">
      <SectionHead
        id="home-cities"
        eyebrow={t('citiesEyebrow')}
        title={t('citiesTitle')}
        action={<MoreLink href={serverHref('/cities')}>{t('allCities')}</MoreLink>}
      />
      <ul className="flex flex-wrap gap-2">
        {cities.map((city) => (
          <li key={city.slug}>
            <Link
              href={serverHref(contentPath.city(city.slug))}
              className={`inline-flex min-h-11 items-center rounded-control border border-border bg-surface px-5 text-sm font-semibold text-ink hover:border-border-strong hover:text-brand-ink ${FOCUS}`}
            >
              {city.name}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
