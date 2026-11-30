// One policy (compliance.md §6): its sections, and beside them the version, the date it applies
// from, whether its legal review is recorded (K1), and links to each section. The rail comes first
// in reading order, so on a phone the version and the review state are read before the text. The
// rail is in the page's language; the policy itself is its English text, which governs (i18n.md
// U11), and outside English the rail says so. In the site's look (TF-UI-40): the policy's own
// paragraphs and lists read on the brand's reading styles, inside a `data-ds` root.
import { DEFAULT_LOCALE } from '@platform/contracts/locales';
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageFrame } from '../../../components/page-frame';
import { PROSE, READING_H2 } from '../../../components/public/page-parts';
import { publicPolicies } from '../../../i18n/messages/public-policies';
import { localeHref } from '../../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../../i18n/server';
import { siteUrl } from '../../../lib/content';
import { longDate, policyOf } from '../../../lib/policies';
import { publishedPolicies, storefrontSettings } from '../../../lib/site-data';
import { runtimeBrand } from '../../../lib/brand';
import { policyFactsOf } from '../../../lib/public-settings';

type Props = { params: Promise<{ slug: string }> };

const LINK = 'text-brand-ink font-semibold underline-offset-4 hover:underline';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const policy = policyOf((await params).slug, await runtimeBrand());
  if (!policy) return {};
  return {
    title: policy.title,
    description: policy.summary,
    alternates: await pageAlternates(policy.path),
  };
}

export default async function PolicyPage({ params }: Props) {
  // The brand and the numbers each policy states are the settings in force (C7, R2-74/75).
  const [{ slug }, brand, settings, locale, t] = await Promise.all([
    params,
    runtimeBrand(),
    storefrontSettings(),
    getLocale(),
    getT(publicPolicies),
  ]);
  const policy = policyOf(slug, brand, policyFactsOf(settings));
  if (!policy) notFound();
  const { version, effective } = (await publishedPolicies())[policy.slug];
  // The policy's own words are English: marked so, for screen readers, outside English.
  const english = locale === DEFAULT_LOCALE ? undefined : 'en';
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[
        { name: t('policies'), path: '/policies' },
        { name: policy.title, path: policy.path },
      ]}
      eyebrow={t('policy')}
      title={policy.title}
      lede={policy.summary}
    >
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
        <aside
          data-ds
          className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 text-sm shadow-sm lg:sticky lg:top-24"
          aria-labelledby="policy-facts"
        >
          <h2 id="policy-facts" className="font-heading text-base font-semibold text-ink">
            {t('thisPolicy')}
          </h2>
          <dl className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-ink-subtle">{t('version')}</dt>
              <dd className="font-medium text-ink">{version}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-ink-subtle">{t('inForce')}</dt>
              <dd className="font-medium text-ink">{longDate(effective)}</dd>
            </div>
          </dl>
          {english ? (
            <p className="rounded-xl bg-info-bg px-3 py-2 text-xs text-info-fg" role="note">
              {t('englishNote')}
            </p>
          ) : null}
          {policy.reviewed ? null : (
            <p
              className="flex items-start gap-2 rounded-xl border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-fg"
              role="note"
            >
              <span
                className="mt-1 size-2 shrink-0 rounded-full bg-warning-fg"
                aria-hidden="true"
              />
              {t('underReview', { brand: brand.names.product })}
            </p>
          )}
          <nav aria-label={t('sections')}>
            <ol lang={english} className="flex flex-col gap-1.5 border-l border-border pl-3">
              {policy.sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="text-ink-muted underline-offset-4 hover:text-brand-ink hover:underline"
                  >
                    {section.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <p className="border-t border-border pt-3 text-ink-muted">
            <Link className={LINK} href={localeHref(locale, '/policies')}>
              {t('allPolicies')}
            </Link>{' '}
            ·{' '}
            <Link className={LINK} href={localeHref(locale, '/support#grievance')}>
              {t('grievanceOfficer')}
            </Link>
          </p>
        </aside>
        <div data-ds className={cn(PROSE, 'flex flex-col gap-10')} lang={english}>
          {policy.sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              aria-labelledby={`${section.id}-title`}
              className="flex flex-col gap-4"
            >
              <h2 id={`${section.id}-title`} className={READING_H2}>
                {section.heading}
              </h2>
              {section.body}
            </section>
          ))}
        </div>
      </div>
    </PageFrame>
  );
}
