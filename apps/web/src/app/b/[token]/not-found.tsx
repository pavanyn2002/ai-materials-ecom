// A client board's link that shows nothing (docs/design/client-boards.md C3): unknown, expired
// after 30 days, or stopped by whoever sent it; the same words for each, so nothing is given away.
// Next marks a not-found answer noindex itself; the page's own metadata says the same. In the
// site's look (TF-UI-40).
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { cta } from '../../../components/ds/styles';
import { COLUMN } from '../../../components/public/sections';
import { SiteShell } from '../../../components/site-chrome';
import { accountClientBoardLink } from '../../../i18n/messages/account-client-board-link';
import { getT } from '../../../i18n/server';

export default async function ClientBoardNotFound() {
  const t = await getT(accountClientBoardLink);
  return (
    <>
      <SiteShell>
        <main id="main" data-ds className={cn(COLUMN, 'py-16 sm:py-24')}>
          <div className="flex max-w-2xl flex-col items-start gap-4">
            <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-balance text-ink sm:text-5xl">
              {t('goneTitle')}
            </h1>
            <p className="text-base leading-relaxed text-pretty text-ink-muted sm:text-lg">
              {t('goneBody')}
            </p>
            <Link className={cta('signal', 'lg')} href="/products">
              {t('browse')}
            </Link>
          </div>
        </main>
      </SiteShell>
    </>
  );
}
