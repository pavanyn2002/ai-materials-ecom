'use client';
// The last resort: the root layout itself failed (the brand or the language list could not be
// read), so nothing of the layout is here — this page brings its own document and stylesheet and
// depends on no provider. The language comes from the address's prefix (`/hi/...`), the only
// place left to read it: the language cookie is not readable by scripts. Minimal on purpose.
import {
  DEFAULT_LOCALE,
  languageTag,
  localePath,
  splitLocalePath,
} from '@platform/contracts/locales';
import { useRouter } from 'next/navigation';
import { useSyncExternalStore, useTransition } from 'react';
import { translator } from '../i18n/catalogue';
import { pageError } from '../i18n/messages/page-error';
import './app.css';

const never = () => () => undefined;
const browserPath = () => window.location.pathname;
const serverPath = () => '/';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const path = useSyncExternalStore(never, browserPath, serverPath);
  const locale = splitLocalePath(path).locale ?? DEFAULT_LOCALE;
  const t = translator(locale, pageError);
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  // As in error.tsx: a refresh asks the server again, `reset()` draws the answer.
  const retry = () =>
    startRetry(() => {
      router.refresh();
      reset();
    });
  return (
    <html lang={languageTag(locale)}>
      <body className="ui-root bg-page font-sans text-base leading-[1.6] text-ink antialiased">
        <main id="main" data-ds className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-16">
          <h1 className="text-3xl leading-tight font-extrabold text-balance text-ink">
            {t('title')}
          </h1>
          <p role="alert" className="text-lg leading-relaxed text-ink-muted">
            {t('text')}
          </p>
          {error.digest ? (
            <p className="text-sm break-all text-ink-muted">
              {t('reference', { digest: error.digest })}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              className="min-h-11 cursor-pointer rounded-xl border border-border-strong bg-surface px-5 py-2 font-semibold text-ink disabled:opacity-50"
              onClick={retry}
              disabled={retrying}
            >
              {retrying ? t('retrying') : t('retry')}
            </button>
            <a className="font-semibold text-ink underline" href={localePath(locale, '/')}>
              {t('home')}
            </a>
          </p>
        </main>
      </body>
    </html>
  );
}
