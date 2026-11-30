// The policies we publish (compliance.md §6), each with its version and the date it applies from,
// and who to write to about them. The frame is in the page's language; the policies' titles and
// summaries are their English text, which governs (i18n.md U11), and outside English the page says so.
import { DEFAULT_LOCALE } from '@platform/contracts/locales';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageFrame } from '../../components/page-frame';
import { publicPolicies } from '../../i18n/messages/public-policies';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { siteUrl } from '../../lib/content';
import { longDate, policiesFor } from '../../lib/policies';
import { publishedPolicies } from '../../lib/site-data';
import { runtimeBrand } from '../../lib/brand';

const PATH = '/policies';
const LINK = 'text-brand-ink font-semibold underline-offset-4 hover:underline';

export async function generateMetadata(): Promise<Metadata> {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(publicPolicies)]);
  return {
    title: t('policies'),
    description: t('metaDescription', { brand: brand.names.product }),
    alternates: await pageAlternates(PATH),
  };
}

export default async function PoliciesPage() {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(publicPolicies)]);
  const officer = brand.support.grievanceOfficer;
  const versions = await publishedPolicies();
  // The policies' own words are English: marked so, for screen readers, outside English.
  const english = locale === DEFAULT_LOCALE ? undefined : 'en';
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: t('policies'), path: PATH }]}
      eyebrow={t('policies')}
      title={t('policies')}
      lede={t('lede')}
    >
      {english ? (
        <p data-ds className="mb-6 text-sm text-ink-muted" role="note">
          {t('englishNoteList')}
        </p>
      ) : null}
      <ul data-ds className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {policiesFor(brand).map((policy) => (
          <li
            key={policy.slug}
            className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-5 shadow-sm transition-shadow hover:shadow-md motion-reduce:transition-none"
          >
            <h2 lang={english} className="font-heading text-lg font-semibold text-ink">
              <Link
                href={localeHref(locale, policy.path)}
                className="underline-offset-4 hover:text-brand-ink hover:underline"
              >
                {policy.title}
              </Link>
            </h2>
            <p lang={english} className="text-sm leading-relaxed text-ink-muted">
              {policy.summary}
            </p>
            <p className="mt-auto pt-2 text-xs text-ink-subtle">
              {t(policy.reviewed ? 'versionLine' : 'versionLineReview', {
                version: versions[policy.slug].version,
                date: longDate(versions[policy.slug].effective),
              })}
            </p>
          </li>
        ))}
      </ul>
      <section
        data-ds
        aria-labelledby="officer"
        className="mt-10 flex max-w-3xl flex-col gap-3 rounded-2xl border border-border bg-surface p-5 text-sm leading-relaxed shadow-sm sm:p-6"
      >
        <h2 id="officer" className="font-heading text-xl font-bold tracking-tight text-ink">
          {t('questionsTitle')}
        </h2>
        <p className="text-ink-muted">
          {t.rich('officerLine', {
            name: officer.name,
            designation: officer.designation,
            entity: brand.legal.entityName,
            address: brand.legal.address,
            email: officer.email,
            mail: (chunks) => (
              <a className={LINK} href={`mailto:${officer.email}`}>
                {chunks}
              </a>
            ),
            link: (chunks) => (
              <Link className={LINK} href={localeHref(locale, '/support#grievance')}>
                {chunks}
              </Link>
            ),
          })}
        </p>
        <p className="text-ink-muted">
          {t.rich('selfAuditLine', {
            link: (chunks) => (
              <Link className={LINK} href={localeHref(locale, '/dark-patterns')}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </section>
    </PageFrame>
  );
}
