// The signed-in frame: the business at the top, the ledger's index on the left. Each page checks
// the session itself (requireSeller), so it can bring the seller back after signing in. The
// service worker is registered here too, for web push, and the install prompt shows until
// installed (docs/design/pwa.md §5.3, §6). In the app's look (TF-UI-40): @brand/site-ui's console
// layout, the business and signing out in its header.
import { InstallPrompt } from '@brand/ui';
import { cta } from '@brand/site-ui';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { LedgerMark } from '../../components/icons';
import { HubFrame } from '../../components/nav';
import { ServiceWorker } from '../../components/pos/service-worker';
import { SignOut } from '../../components/sign-out';
import { InvoicingBanner } from '../../components/invoicing-banner';
import { KeptInput } from '../../components/kept-input';
import {
  categories,
  invoicingAuthority,
  locations,
  network,
  offers,
  rfqs,
  sellerOrders,
  warrantyClaims,
} from '../../lib/api';
import { bannerBlocks, bannerOf } from '../../lib/invoicing';
import { onboardingSteps } from '../../lib/onboarding';
import { toBid } from '../../lib/rfqs';
import { toAnswer } from '../../lib/warranty-claims';
import { comms, sellerOrNull } from '../../lib/session';
import { runtimeBrand } from '../../lib/brand';

/**
 * The business signed in for, and what waits in the index: orders to accept, open returns and
 * claims, warranty claims to answer, open RFQs not bid on yet, offers running low and onboarding steps to do. A failed read leaves a count out rather than taking the frame down.
 * FG-06: a banner while the written authority to invoice in its name, or its turnover band, waits;
 * it shows on the overview, Invoicing and, while dispatch is stopped, the order pages.
 * The inbox's unread count is the person's own Seller Hub notifications (communications.md §7.1).
 */
async function frame(): Promise<{
  org: string | null;
  lowStock: number;
  onboarding: number;
  toAccept: number;
  openIssues: number;
  toAnswer: number;
  toBid: number;
  unread: number;
  /** FG-06: the invoicing authority or turnover band to act on; null: nothing. */
  invoicing: string | null;
  /** FG-06: whether that stops dispatch now (the banner then shows on order pages too). */
  invoicingBlocks: boolean;
}> {
  const seller = await sellerOrNull().catch(() => null);
  if (!seller) {
    return {
      org: null,
      lowStock: 0,
      onboarding: 0,
      toAccept: 0,
      openIssues: 0,
      toAnswer: 0,
      toBid: 0,
      unread: 0,
      invoicing: null,
      invoicingBlocks: false,
    };
  }
  const [view, places, asked, listed, orders, asks, claims, unread, authority] = await Promise.all([
    network(seller).catch(() => undefined),
    locations(seller).catch(() => []),
    categories(seller).catch(() => []),
    offers(seller).catch(() => []),
    sellerOrders(seller).catch(() => []),
    rfqs(seller).catch(() => []),
    warrantyClaims(seller).catch(() => []),
    comms(seller.token)
      .GET('/v1/me/notifications/unread-count', { params: { query: { app: 'seller' } } })
      .then(({ data }) => data?.unread ?? 0)
      .catch(() => 0),
    invoicingAuthority(seller).catch(() => null),
  ]);
  const steps =
    view === undefined
      ? []
      : onboardingSteps({ network: view, locations: places, categories: asked, authority });
  return {
    org: seller.org.name,
    lowStock: listed.filter((o) => o.lowStock).length,
    onboarding: steps.filter((s) => s.state === 'todo' || s.state === 'blocked').length,
    toAccept: orders.filter((o) => o.status === 'paid').length,
    openIssues: orders.filter((o) => o.status === 'claimed' || o.status === 'returning').length,
    toAnswer: toAnswer(claims),
    toBid: toBid(asks),
    unread,
    invoicing: bannerOf(authority),
    invoicingBlocks: bannerBlocks(authority),
  };
}

export default async function HubLayout({ children }: { children: ReactNode }) {
  const brand = await runtimeBrand();
  const {
    org,
    lowStock,
    onboarding,
    toAccept,
    openIssues,
    toAnswer: answer,
    toBid: bids,
    unread,
    invoicing,
    invoicingBlocks,
  } = await frame();
  const mark = (
    <Link
      href="/"
      className="flex items-center gap-2 rounded-sm font-heading text-lg font-semibold text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring [&_svg]:size-6 [&_svg]:text-brand"
    >
      <LedgerMark />
      <span>{brand.names.seller}</span>
    </Link>
  );
  const header = (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
      {org ? (
        <Link
          href="/setup"
          title="Change business"
          className="min-w-0 truncate rounded-sm text-sm font-medium text-ink underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
        >
          {org}
        </Link>
      ) : null}
      <SignOut buttonClassName={cta('outline', 'sm')} />
    </div>
  );
  return (
    <HubFrame
      brand={mark}
      header={header}
      counts={{
        lowStock,
        onboarding,
        toAccept,
        openIssues,
        toAnswer: answer,
        toBid: bids,
        unread,
      }}
    >
      {org ? (
        <InstallPrompt appName={brand.names.seller} storageKey="seller-install-snoozed" />
      ) : null}
      {invoicing ? <InvoicingBanner text={invoicing} blocksDispatch={invoicingBlocks} /> : null}
      {/* What was typed into a refused form goes back into it (lib/kept-input.ts). */}
      <Suspense fallback={null}>
        <KeptInput />
      </Suspense>
      {children}
      <ServiceWorker />
    </HubFrame>
  );
}
