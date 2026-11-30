import { EnvironmentBanner } from '@brand/ui';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { ServiceWorker } from '../components/service-worker';
import { runtimeBrand, themeCss } from '../lib/brand';
import { config, themePreference } from '../lib/server';
import './app.css';
import { fontVariables } from './fonts';

// Every page renders per request so it carries that request's CSP nonce (R0-15).
export const dynamic = 'force-dynamic';

// The name and colours are the brand in force (R2-75: the Settings console), read per request.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await runtimeBrand();
  return {
    title: { default: brand.names.ops, template: `%s · ${brand.names.ops}` },
    robots: { index: false, follow: false },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = themeCss(await runtimeBrand());
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  // The theme is on <html> from the server (R2-65): dark tokens apply under data-theme only.
  // Ops is the console surface (ADR-0025 Q3): its own fixed colours, which runtime brand colours
  // leave alone (Q5), so `theme` below is always null here.
  return (
    <html
      lang="en-IN"
      className={fontVariables}
      data-surface="console"
      data-theme={await themePreference()}
    >
      {theme && (
        <head>
          {/* Built from validated #rrggbb seeds only (buildTheme), so nothing here is free text;
              raw because a style element's text is never entity-decoded. */}
          <style nonce={nonce} dangerouslySetInnerHTML={{ __html: theme }} />
        </head>
      )}
      <body className="ui-root">
        {/* Staging only (adaptability.md §10.4): this is the practice deployment. */}
        <EnvironmentBanner
          environment={config().APP_ENV}
          label="Staging — test data. Nothing here is real."
        />
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
