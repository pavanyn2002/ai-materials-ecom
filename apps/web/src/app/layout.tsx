import { EnvironmentBanner } from '@brand/ui';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { DEFAULT_LOCALE, languageTag } from '@platform/contracts/locales';
import { ServiceWorker } from '../components/service-worker';
import { languageOf, languages, packOf } from '../i18n/catalogue';
import { LocaleProvider } from '../i18n/client';
import { clientPack } from '../i18n/client-pack';
import { environment } from '../i18n/messages/environment';
import { site } from '../i18n/messages/site';
import { getLocale, getT } from '../i18n/server';
import { runtimeBrand, themeCss } from '../lib/brand';
import { env } from '../lib/config';
import './app.css';
import { fontVariables } from './fonts';

// Pages render per request so they carry that request's CSP nonce (R0-15); the CMS content they
// read stays in Next's data cache until the CMS says it changed (content.md C4).
export const dynamic = 'force-dynamic';

// The names and colours are the brand in force (R2-75: the Settings console), read per request.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await runtimeBrand();
  return {
    title: { default: brand.names.product, template: `%s | ${brand.names.product}` },
    // Installable (public-site.md §1): the manifest is src/app/manifest.ts.
    icons: { icon: '/favicon.ico', apple: '/apple-touch-icon.png' },
    appleWebApp: { capable: true, title: brand.names.product, statusBarStyle: 'default' },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const brand = await runtimeBrand();
  return { themeColor: brand.theme.paper, width: 'device-width', initialScale: 1 };
}

// The page's language (R3-02, i18n.md §4): `lang`, and the language client components read.
export default async function RootLayout({ children }: { children: ReactNode }) {
  const [brand, locale, t, tEnv] = await Promise.all([
    runtimeBrand(),
    getLocale(),
    getT(site),
    getT(environment),
  ]);
  const theme = themeCss(brand);
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html
      lang={languageTag(locale)}
      dir={languageOf(locale).dir === 'rtl' ? 'rtl' : undefined}
      className={fontVariables}
    >
      {theme && (
        <head>
          {/* Built from validated #rrggbb seeds only (buildTheme), so nothing here is free text;
              raw because a style element's text is never entity-decoded. */}
          <style nonce={nonce} dangerouslySetInnerHTML={{ __html: theme }} />
        </head>
      )}
      <body className="ui-root bg-page font-sans text-base leading-[1.6] text-ink tabular-nums antialiased print:bg-white">
        {/* First on the page, shown when focused (WCAG 2.4.1): its own `data-ds` root. */}
        <a
          data-ds
          className="sr-only rounded-control bg-surface px-3 py-2 text-sm font-semibold text-brand-ink shadow-overlay outline-none focus:not-sr-only focus:fixed focus:top-2 focus:left-4 focus:z-60 focus-visible:ring-3 focus-visible:ring-focus-ring print:hidden"
          href="#main"
        >
          {t('skipToContent')}
        </a>
        {/* Staging only (adaptability.md §10.4): this is the practice deployment. */}
        <EnvironmentBanner environment={env().APP_ENV} label={tEnv('stagingBanner')} />
        {/* The list in force and the language's pack (R3-34), only the namespaces client
            components read: server components already rendered with the whole of it. English
            pages need no pack. */}
        <LocaleProvider
          locale={locale}
          languages={languages()}
          pack={locale === DEFAULT_LOCALE ? undefined : clientPack(packOf(locale))}
        >
          {children}
        </LocaleProvider>
        <ServiceWorker />
      </body>
    </html>
  );
}
