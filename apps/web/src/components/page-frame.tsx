// The frame around every content page: header, breadcrumbs, the page's structured data, and the
// footer. Semantic landmarks first, then any full-width bands after the article. The head is
// the site's landing hero (TF-UI-10): breadcrumbs, the eyebrow, the title in Poppins and the lede
// on white, with an optional card beside them (a landing page's lead card); the shop's frame shares
// its breadcrumbs. The body that follows may still be legacy markup, so only the head is a
// `data-ds` root (legacy-base.css).
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { breadcrumbs, serialise, type Crumb } from '../lib/structured-data';
import { SiteShell } from './site-chrome';
import { runtimeBrand } from '../lib/brand';
import { site } from '../i18n/messages/site';
import type { Locale } from '../i18n/catalogue';
import { localeHref } from '../i18n/routing';
import { getLocale, getT } from '../i18n/server';
import { COLUMN, Eyebrow } from './public/sections';

/**
 * Structured data in a data block. dangerouslySetInnerHTML is safe here: the value is JSON this
 * app builds, and `serialise` escapes `<` so content can never close the script element.
 */
export function JsonLd({ data }: { data: unknown }) {
  if (!data) return null;
  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serialise(data) }} />
  );
}

/**
 * The breadcrumb trail, the brand first and the page last (`aria-current`): small muted links
 * divided by slashes. A `data-ds` root; the shop's frame shows it too.
 */
export function Breadcrumbs({
  label,
  trail,
  locale,
  className,
}: {
  label: string;
  trail: readonly Crumb[];
  locale: Locale;
  className?: string;
}) {
  return (
    <nav data-ds aria-label={label} className={className}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
        {trail.map((crumb, index) => (
          <li key={crumb.path} className="flex min-w-0 items-center gap-2">
            {index > 0 ? (
              <span className="text-ink-subtle" aria-hidden="true">
                /
              </span>
            ) : null}
            {index === trail.length - 1 ? (
              <span aria-current="page" className="font-medium [overflow-wrap:anywhere] text-ink">
                {crumb.name}
              </span>
            ) : (
              <Link
                href={localeHref(locale, crumb.path)}
                className="underline-offset-4 hover:text-brand-ink hover:underline"
              >
                {crumb.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export async function PageFrame({
  siteUrl,
  crumbs,
  structuredData = [],
  eyebrow,
  title,
  lede,
  aside,
  children,
  after,
}: {
  siteUrl: string;
  crumbs: Crumb[];
  structuredData?: unknown[];
  eyebrow?: string;
  title: string;
  lede?: string | null;
  /** Beside the head from `lg`, under it on a phone: a landing page's lead card. */
  aside?: ReactNode;
  children: ReactNode;
  /** Full-width bands after the article: the estimator, the lead form. */
  after?: ReactNode;
}) {
  const [brand, t, locale] = await Promise.all([runtimeBrand(), getT(site), getLocale()]);
  const trail: Crumb[] = [{ name: brand.names.product, path: '/' }, ...crumbs];
  return (
    <>
      <SiteShell>
        <main id="main">
          <div data-ds className="border-b border-border bg-surface">
            <div className={cn(COLUMN, 'flex flex-col gap-6 py-8 sm:py-12')}>
              <Breadcrumbs label={t('breadcrumb')} trail={trail} locale={locale} />
              <div
                className={cn(
                  'grid grid-cols-1 gap-8',
                  aside != null && 'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-start',
                )}
              >
                <header className="flex max-w-3xl flex-col gap-4">
                  {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
                  <h1 className="font-heading text-3xl leading-tight font-extrabold tracking-tight text-balance text-ink sm:text-5xl">
                    {title}
                  </h1>
                  {lede ? (
                    <p className="max-w-2xl text-base leading-relaxed text-pretty text-ink-muted sm:text-lg">
                      {lede}
                    </p>
                  ) : null}
                </header>
                {aside}
              </div>
            </div>
          </div>
          <article className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 sm:py-12">
            {children}
          </article>
          {after}
        </main>
      </SiteShell>
      <JsonLd data={breadcrumbs(siteUrl, trail)} />
      {structuredData.map((data, index) => (
        <JsonLd key={index} data={data} />
      ))}
    </>
  );
}
