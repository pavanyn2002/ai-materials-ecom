'use client';
// A page whose data did not load (a service answered with an error, or not at all): what the
// customer saved is safe, and trying again is the next step. Never shown as an empty cart or an
// empty list. Next.js reports the error on the server; the reader sees only its reference. In the
// site's look (TF-UI-40): one white panel on the page, announced at once, in the reader's language
// (the root layout's provider is still around this boundary).
import { Surface, cn, cta } from '@brand/site-ui';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { useLocale, useT } from '../i18n/client';
import { pageError } from '../i18n/messages/page-error';
import { localeHref } from '../i18n/routing';

export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT(pageError);
  const locale = useLocale();
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  // `reset()` alone draws the same failed result again: the server component's data is asked for
  // again only by a refresh, so both go in one transition.
  const retry = () =>
    startRetry(() => {
      router.refresh();
      reset();
    });
  return (
    <main id="main" data-ds className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
      <Surface role="alert" aria-labelledby="page-error-title" data-slot="page-error">
        <h1
          id="page-error-title"
          className="font-heading text-3xl leading-tight font-extrabold tracking-tight text-balance text-ink sm:text-4xl"
        >
          {t('title')}
        </h1>
        <p className="text-lg leading-relaxed text-pretty text-ink-muted">{t('text')}</p>
        {error.digest ? (
          <p className="text-sm break-all text-ink-muted">
            {t('reference', { digest: error.digest })}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={cn(cta('signal'), 'self-start')}
            onClick={retry}
            disabled={retrying}
          >
            {retrying ? t('retrying') : t('retry')}
          </button>
          {/* A plain link: a full page load, so the way home does not depend on the failed tree. */}
          <a className={cta('outline')} href={localeHref(locale, '/')}>
            {t('home')}
          </a>
        </div>
      </Surface>
    </main>
  );
}
