// A shared cart's link that shows nothing (docs/design/shared-carts.md H1): unknown, expired after
// `commerce.shared_carts.link_days` (14 as shipped), or revoked by whoever shared it; the same words
// for each, so nothing is given away. In the site's look (TF-UI-40).
// Next marks a not-found answer noindex itself; the page's own metadata says the same.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { EmptyState } from '../../../components/account/ds';
import { cta } from '../../../components/ds/styles';
import { COLUMN } from '../../../components/public/sections';
import { SiteShell } from '../../../components/site-chrome';
import { accountSharedCartLink } from '../../../i18n/messages/account-shared-cart-link';
import { getT } from '../../../i18n/server';
import { storefrontSettings } from '../../../lib/site-data';

export default async function SharedCartNotFound() {
  const [{ shareDays }, t] = await Promise.all([storefrontSettings(), getT(accountSharedCartLink)]);
  return (
    <SiteShell>
      <main id="main" data-ds className={cn(COLUMN, 'max-w-3xl py-12 sm:py-16')}>
        <EmptyState
          level={1}
          title={t('goneTitle')}
          action={
            <Link className={cta('signal', 'lg')} href="/products">
              {t('browse')}
            </Link>
          }
        >
          {t('goneBody', { days: shareDays })}
        </EmptyState>
      </main>
    </SiteShell>
  );
}
