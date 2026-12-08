// The customer area's frame (ui-direction.md §2: calm and certain): the brand, projects, jobs,
// shop orders and help, and signing out. Each page checks the session itself, so it can bring the
// visitor back after signing in. What became of a referral code shows on whichever page that is
// (growth.md G1). The install prompt shows until the site is installed (pwa.md §6). The inbox's
// link carries the unread count (communications.md §7.1). In the site's look (TF-UI-40): the page's
// column the strip's width; `main` is no `data-ds` root, as a page or the install prompt inside it
// may still be legacy markup. The strip offers only the sections of this edition (editions.md §4.4).
import { InstallPrompt } from '@brand/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { AccountStrip } from '../../../components/account/account-strip';
import { INBOX_PATH, InboxLink } from '../../../components/account/inbox-link';
import { KeptInput } from '../../../components/account/kept-input';
import { ReferralNotice } from '../../../components/account/referral-notice';
import { SiteShell } from '../../../components/site-chrome';
import { accountNav } from '../../../i18n/messages/account-nav';
import { uiInbox } from '../../../i18n/messages/ui-inbox';
import { uiInstall } from '../../../i18n/messages/ui';
import { getLocale, getT } from '../../../i18n/server';
import { signOut } from '../sign-in/actions';
import { runtimeBrand } from '../../../lib/brand';
import { edition, pathOn } from '../../../lib/edition';
import { messagesIn } from '../../../i18n/catalogue';

export const metadata: Metadata = { robots: { index: false } };

/** The account's sections in the strip's order; each id is its catalogue key. */
const SECTIONS = [
  'projects',
  // Briefing a designer and reviewing drawings (design-architecture.md, TX-01).
  'design',
  'jobs',
  'orders',
  'statement',
  'reorders',
  'boards',
  'style',
  'sharedCarts',
  'boqs',
  'rfqs',
  'trade',
  'supply',
  'refer',
  'amc',
  'warranties',
  'serviceRequests',
  'enquiries',
  'rentals',
  'bookings',
  'support',
  'inbox',
  'notifications',
  'privacy',
  'security',
] as const;

/** A section's address: its id in kebab case under /account; the inbox has its own. */
const hrefOf = (id: (typeof SECTIONS)[number]): string =>
  id === 'inbox' ? INBOX_PATH : `/account/${id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const [brand, t, locale, view] = await Promise.all([
    runtimeBrand(),
    getT(accountNav),
    getLocale(),
    edition(),
  ]);
  const sections = SECTIONS.filter((id) => pathOn(view, hrefOf(id)));
  return (
    <SiteShell isAccount>
      {/* The account's own sections, under the site's chrome (TF-UI-03): a strip that scrolls
          sideways on a phone, the current one marked and centred (TF-UI-20); signing out stays
          one tap away, as before. */}
      <div data-ds className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 py-2 md:px-6">
          <AccountStrip
            label={t('navLabel')}
            items={sections.map((id) => ({ id, href: hrefOf(id), label: t(id) }))}
            slotId="inbox"
            slot={
              // The inbox, with its unread count once Comms answers (TP-17).
              <Suspense fallback={<Link href={INBOX_PATH}>{t('inbox')}</Link>}>
                <InboxLink
                  label={t('inbox')}
                  unreadText={messagesIn(locale, uiInbox).unreadCount}
                />
              </Suspense>
            }
          />
          <form action={signOut}>
            <button
              type="submit"
              className="min-h-9 rounded-full border border-border px-3 text-sm font-medium whitespace-nowrap text-ink outline-none hover:bg-surface-sunken focus-visible:ring-3 focus-visible:ring-focus-ring"
            >
              {t('signOut')}
            </button>
          </form>
        </div>
      </div>
      <main id="main" className="mx-auto w-full max-w-7xl min-w-0 px-4 pt-8 pb-16 sm:px-6">
        {/* Installing brings notifications to iPhones (docs/design/pwa.md §6). */}
        <InstallPrompt
          appName={brand.names.product}
          storageKey="web-install-snoozed"
          text={messagesIn(locale, uiInstall)}
        />
        <Suspense fallback={null}>
          <ReferralNotice />
        </Suspense>
        {/* What was typed into a refused form goes back into it (lib/account/kept-input.ts). */}
        <Suspense fallback={null}>
          <KeptInput />
        </Suspense>
        {children}
      </main>
    </SiteShell>
  );
}
