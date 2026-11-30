// The yearly dark-pattern self-audit (docs/design/consumer-protection-2026.md CP10): the latest
// certificate from the settings (`compliance.dark_patterns.*`), the earlier ones, when the next is
// due, and the thirteen specified dark patterns with what {Brand} does instead. Its words are legal
// text in English, as the policies' are (lib/dark-patterns.tsx); outside English it says so. In
// the site's look (TF-UI-40): the policies' reading styles, each certificate and pattern as terms.
import { DEFAULT_LOCALE } from '@platform/contracts/locales';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { cn } from '@brand/site-ui';
import { TEXT_LINK } from '../../components/ds/styles';
import { PageFrame } from '../../components/page-frame';
import { PROSE, READING_H2, TERMS } from '../../components/public/page-parts';
import { publicPolicies } from '../../i18n/messages/public-policies';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { runtimeBrand } from '../../lib/brand';
import { siteUrl } from '../../lib/content';
import { darkPatternsFor, SELF_AUDIT_TEXT as T } from '../../lib/dark-patterns';
import { longDate } from '../../lib/policies';
import type { SelfAuditCertificate } from '../../lib/public-settings';
import { selfAudit } from '../../lib/site-data';

const PATH = '/dark-patterns';

/** A section of the page: its heading, then its terms and lines. */
// i18n-ignore: class names
const SECTION = 'flex flex-col gap-4';

export async function generateMetadata(): Promise<Metadata> {
  return { title: T.title, description: T.summary, alternates: await pageAlternates(PATH) };
}

/** One term of a certificate or a pattern: its name, then what it says. */
function Term({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className={TERMS.term}>{term}</dt>
      <dd className={TERMS.meaning}>{children}</dd>
    </div>
  );
}

function Certificate({ certificate }: { certificate: SelfAuditCertificate }) {
  return (
    <dl className={TERMS.list}>
      <Term term={T.period}>{certificate.period}</Term>
      <Term term={T.auditedOn}>
        <time dateTime={certificate.auditedOn}>{longDate(certificate.auditedOn)}</time>
      </Term>
      <Term term={T.signedBy}>
        {certificate.signedBy}, {certificate.designation}
      </Term>
      <Term term={T.statement}>{certificate.statement}</Term>
      {certificate.certificateUrl ? (
        <Term term={T.signedCopy}>
          <a
            href={certificate.certificateUrl}
            rel="noopener noreferrer"
            target="_blank"
            className="[overflow-wrap:anywhere]"
          >
            {certificate.certificateUrl}
          </a>
        </Term>
      ) : null}
    </dl>
  );
}

export default async function DarkPatternsPage() {
  const [brand, locale, tPolicies, audit] = await Promise.all([
    runtimeBrand(),
    getLocale(),
    getT(publicPolicies),
    selfAudit(),
  ]);
  const english = locale === DEFAULT_LOCALE ? undefined : 'en';
  const today = new Date().toISOString().slice(0, 10);
  const overdue = audit.dueOn !== null && audit.dueOn < today;
  const officer = brand.support.grievanceOfficer;
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: T.title, path: PATH }]}
      eyebrow={tPolicies('policies')}
      title={T.title}
      lede={T.summary}
    >
      <div data-ds className="flex flex-col gap-10">
        {english ? (
          <p className="text-sm text-ink-muted" role="note">
            {tPolicies('englishNoteList')}
          </p>
        ) : null}
        <div lang={english} className={cn(PROSE, 'flex flex-col gap-12')}>
          <section aria-labelledby="latest" className={SECTION}>
            <h2 id="latest" className={READING_H2}>
              {T.latestTitle}
            </h2>
            {audit.latest ? (
              <>
                <Certificate certificate={audit.latest} />
                {audit.dueOn ? (
                  <p className="text-sm text-ink-muted">
                    {overdue ? T.overdue : T.dueOn}{' '}
                    <time dateTime={audit.dueOn}>{longDate(audit.dueOn)}</time>.
                  </p>
                ) : null}
              </>
            ) : (
              <p>{T.none}</p>
            )}
          </section>
          {audit.earlier.length > 0 ? (
            <section aria-labelledby="earlier" className={SECTION}>
              <h2 id="earlier" className={READING_H2}>
                {T.earlierTitle}
              </h2>
              {audit.earlier.map((certificate) => (
                <Certificate key={certificate.auditedOn} certificate={certificate} />
              ))}
            </section>
          ) : null}
          <section aria-labelledby="patterns" className={SECTION}>
            <h2 id="patterns" className={READING_H2}>
              {T.patternsTitle}
            </h2>
            <p>{T.patternsLede}</p>
            {darkPatternsFor(brand).map((pattern) => (
              <article
                key={pattern.id}
                id={pattern.id}
                aria-labelledby={`${pattern.id}-name`}
                className="flex flex-col gap-3 border-t border-border pt-6"
              >
                <h3
                  id={`${pattern.id}-name`}
                  className="font-heading text-lg font-semibold text-ink"
                >
                  {pattern.name}
                </h3>
                <dl className={TERMS.list}>
                  <Term term={T.whatLabel}>{pattern.what}</Term>
                  <Term term={T.insteadLabel}>{pattern.instead}</Term>
                </dl>
              </article>
            ))}
          </section>
          <p>
            {T.questions}{' '}
            <a href={`mailto:${officer.email}`} className={TEXT_LINK}>
              {officer.email}
            </a>
            .
          </p>
        </div>
      </div>
    </PageFrame>
  );
}
