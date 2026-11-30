// Seller Hub's root: the brand in force, its fonts and colours, the skip link and the staging
// banner. In the app's look (TF-UI-40): the page's type and colours on the body, the skip link
// shown only when focused (WCAG 2.4.1).
import { EnvironmentBanner } from '@brand/ui';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { edition } from '../lib/api';
import { runtimeBrand, themeCss } from '../lib/brand';
import { env } from '../lib/config';
import './app.css';
import { fontVariables } from './fonts';

// Pages render per request so they carry that request's CSP nonce (R0-15) and the seller's data.
export const dynamic = 'force-dynamic';

// The names and colours are the brand in force (R2-75: the Settings console), read per request.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await runtimeBrand();
  return {
    title: { default: brand.names.seller, template: `%s | ${brand.names.seller}` },
    applicationName: brand.names.seller,
    icons: { icon: '/favicon.ico' },
    robots: { index: false },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const brand = await runtimeBrand();
  return { themeColor: brand.theme.paper, width: 'device-width', initialScale: 1 };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [brand, { parts }] = await Promise.all([runtimeBrand(), edition()]);
  const theme = themeCss(brand);
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en-IN" className={fontVariables}>
      {theme && (
        <head>
          {/* Built from validated #rrggbb seeds only (buildTheme), so nothing here is free text;
              raw because a style element's text is never entity-decoded. */}
          <style nonce={nonce} dangerouslySetInnerHTML={{ __html: theme }} />
        </head>
      )}
      <body className="ui-root bg-page font-sans text-base leading-normal text-ink tabular-nums antialiased">
        <a
          href="#main"
          className="sr-only rounded-control bg-brand px-4 py-2 text-sm font-medium text-on-brand shadow-overlay focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus-visible:ring-3 focus-visible:ring-focus-ring"
        >
          Skip to content
        </a>
        {/* Staging only (adaptability.md §10.4): this is the practice deployment. */}
        <EnvironmentBanner
          environment={env().APP_ENV}
          label="Staging — test data. Nothing here is real."
        />
        {parts['app.seller'] ? (
          children
        ) : (
          // Seller Hub runs only with Materials (editions.md §2.1): one page, whatever was asked.
          <main id="main" className="mx-auto flex max-w-xl flex-col gap-3 px-4 py-16">
            <h1 className="text-2xl font-semibold">Not part of this product</h1>
            <p>
              This deployment does not include Seller Hub. Ask the business that runs it for the app
              it uses.
            </p>
          </main>
        )}
      </body>
    </html>
  );
}
