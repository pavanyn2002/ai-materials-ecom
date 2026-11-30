// A missing tile in the wall: the page that is not there, in the reader's language. In the site's
// look (TF-UI-40): the wall, the heading in Poppins, a line and the way home, under the chrome.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { COLUMN, cta } from '../components/public/sections';
import { TILE_GAP, TILE_WALL } from '../components/public/page-parts';
import { Swatch } from '../components/showroom';
import { SiteShell } from '../components/site-chrome';
import { publicFallback } from '../i18n/messages/public-fallback';
import { localeHref } from '../i18n/routing';
import { getLocale, getT } from '../i18n/server';

export default async function NotFound() {
  const [locale, t] = await Promise.all([getLocale(), getT(publicFallback)]);
  return (
    <SiteShell>
      <main id="main" data-ds className={cn(COLUMN, 'flex flex-col items-start gap-5 py-16')}>
        <div className={TILE_WALL} aria-hidden="true">
          <Swatch material="travertine" index={0} />
          <Swatch material="travertine" index={1} />
          <span className={TILE_GAP} />
          <Swatch material="travertine" index={2} />
        </div>
        <h1 className="font-heading text-4xl leading-none font-extrabold tracking-tight text-balance text-ink sm:text-6xl">
          {t('notFoundTitle')}
        </h1>
        <p className="max-w-xl text-lg leading-relaxed text-pretty text-ink-muted">
          {t('notFoundText')}
        </p>
        <p>
          <Link className={cta('signal')} href={localeHref(locale, '/')}>
            {t('home')}
          </Link>
        </p>
      </main>
    </SiteShell>
  );
}
