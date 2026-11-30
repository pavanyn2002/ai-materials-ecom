'use client';
// The ledger's index: the day's orders (with returns, warranty claims, the buyers the seller
// invites and RFQs to bid on) first, then selling (overview, insights, offers, upload,
// proposals, quality), then money (payouts, GST) and the business itself, with the inbox of
// notifications (communications.md §7.1, TP-17). Counts say what waits there. In the shared look
// (TF-UI-40; TB-02): @brand/site-ui's console layout, its sidebar holding these groups (a drawer on a
// phone), the current place marked for the eye and for screen readers.
import { ConsoleLayout, activeNavId, type ConsoleNavSection } from '@brand/site-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  BoxIcon,
  ClockIcon,
  HandIcon,
  InboxIcon,
  InsightIcon,
  InviteIcon,
  MegaphoneIcon,
  MeterIcon,
  OrdersIcon,
  OverviewIcon,
  PayoutIcon,
  PinIcon,
  PlugIcon,
  ProposalIcon,
  ReturnIcon,
  ShelfIcon,
  ShieldIcon,
  StoreIcon,
  TagIcon,
  TaxIcon,
  UploadIcon,
} from './icons';

/** What waits in the index, from the frame's reads. */
export interface HubCounts {
  lowStock: number;
  onboarding: number;
  toAccept: number;
  openIssues: number;
  toAnswer: number;
  toBid: number;
  unread: number;
}

type Count = keyof HubCounts;

interface Place {
  href: string;
  label: string;
  icon: ReactNode;
  /** Only this path (the overview), not the paths under it. */
  exact?: boolean;
  /** Other paths that belong to it. */
  also?: readonly string[];
  count?: Count;
}

/** The words a count is read with ("3 to accept"). */
const WORDS: Record<Count, string> = {
  lowStock: 'running low',
  onboarding: 'to do',
  toAccept: 'to accept',
  openIssues: 'open',
  toAnswer: 'to answer',
  toBid: 'to bid on',
  unread: 'unread',
};

const GROUPS: { label: string; places: Place[] }[] = [
  {
    label: 'Orders',
    places: [
      {
        href: '/orders',
        label: 'Orders',
        icon: <OrdersIcon />,
        also: ['/seller-orders'],
        count: 'toAccept',
      },
      // What each open order waits for (supplier-fulfilment.md F4).
      { href: '/queue', label: 'Work queue', icon: <OrdersIcon /> },
      { href: '/returns', label: 'Returns and claims', icon: <ReturnIcon />, count: 'openIssues' },
      {
        href: '/warranty-claims',
        label: 'Warranty claims',
        icon: <ShieldIcon />,
        count: 'toAnswer',
      },
      { href: '/invites', label: 'Invite your buyers', icon: <InviteIcon /> },
      { href: '/rfqs', label: 'RFQs', icon: <HandIcon />, count: 'toBid' },
      // TD-27 (rate-agreements.md §6): businesses that joined it as their supplier, and the
      // rates agreed with them.
      { href: '/buyers', label: 'Your business buyers', icon: <InviteIcon /> },
      { href: '/agreements', label: 'Rate agreements', icon: <HandIcon /> },
      // TD-24 (shared-transport.md S2): the supplier's own choice to share vehicles.
      { href: '/shared-transport', label: 'Shared transport', icon: <BoxIcon /> },
      // TD-30 (buyer-transport.md T2): the ways the supplier offers and its rates.
      { href: '/transport', label: 'Transport options', icon: <BoxIcon /> },
    ],
  },
  {
    label: 'Selling',
    places: [
      { href: '/', label: 'Overview', icon: <OverviewIcon />, exact: true },
      // By branch, repeat buyers, discounts and slow stock are a page of insights (TD-18, S11).
      { href: '/insights', label: 'Insights', icon: <InsightIcon /> },
      // Performance from the orders' own records (supplier-statements.md S8, TD-18).
      { href: '/performance', label: 'Performance', icon: <MeterIcon /> },
      { href: '/offers', label: 'Offers and stock', icon: <BoxIcon />, count: 'lowStock' },
      // Stock moved between the seller's own addresses (branch-transfers.md §6, TD-21).
      { href: '/transfers', label: 'Branch transfers', icon: <PinIcon /> },
      // What to order, with its figures, and draft purchases (restock-suggestions.md §6, TD-22).
      { href: '/restock', label: 'Restock', icon: <BoxIcon /> },
      { href: '/listings/upload', label: 'Bulk upload', icon: <UploadIcon /> },
      {
        href: '/listings/proposals',
        label: 'Product proposals',
        icon: <ProposalIcon />,
        // Filling one in from a brochure is part of proposing (listing-extraction.md §4).
        also: ['/listings/extract'],
      },
      { href: '/quality', label: 'Listing quality', icon: <MeterIcon /> },
      // The seller's own discounts and coupons (seller-promotions.md §6).
      { href: '/promotions', label: 'Promotions', icon: <TagIcon /> },
      // Price ladders by quantity and by the buyer's spend (price-levels.md §6, TD-28).
      { href: '/price-levels', label: 'Price levels', icon: <TagIcon /> },
      // Sponsored places in search and collections (sponsored-placement.md §7).
      { href: '/ads', label: 'Sponsored ads', icon: <MegaphoneIcon /> },
      // The tablet counter's pages (seller-pos.md §4): set-up, day-end, bills, credit.
      { href: '/pos/day-end', label: 'Counter (POS)', icon: <StoreIcon />, also: ['/pos'] },
      // Machines for hire and their bookings (equipment-rental.md §4, TX-06).
      { href: '/rentals', label: 'Machines for hire', icon: <ClockIcon /> },
    ],
  },
  {
    label: 'Money',
    places: [
      { href: '/payouts', label: 'Payouts', icon: <PayoutIcon /> },
      // What is kept for the supplier's orders, period by period (supplier-statements.md S3, TD-18).
      { href: '/statement', label: 'Statement', icon: <PayoutIcon /> },
      { href: '/gst', label: 'GST reports', icon: <TaxIcon /> },
      // Credit the supplier gives its business buyers (supplier-credit.md §6, TD-17).
      { href: '/credit-accounts', label: 'Credit accounts', icon: <HandIcon /> },
      // A lender's advance on a delivered invoice, with the owner's consent (lender-financing.md
      // §6, TX-05); apart from the credit above.
      { href: '/invoice-discounting', label: 'Invoice discounting', icon: <PayoutIcon /> },
    ],
  },
  {
    label: 'Business',
    places: [
      { href: '/onboarding', label: 'Onboarding', icon: <StoreIcon />, count: 'onboarding' },
      { href: '/locations', label: 'Pickup addresses', icon: <PinIcon /> },
      { href: '/categories', label: 'Categories', icon: <ShelfIcon /> },
      // The written authority to invoice in the seller's name, and its IRNs (seller-invoicing.md).
      { href: '/invoicing', label: 'Invoicing', icon: <TaxIcon /> },
      // Supply-chain roles (supply-chain.md §4): a manufacturer's brands; distributors' prices.
      { href: '/brands', label: 'Your brands', icon: <ShieldIcon /> },
      { href: '/distribution', label: 'Distribution', icon: <BoxIcon /> },
      // The seller's own systems (seller-api.md §4): API keys, webhooks and Tally; owners only.
      {
        href: '/integrations/api-keys',
        label: 'API, webhooks, Tally',
        icon: <PlugIcon />,
        also: ['/integrations'],
      },
      { href: '/notifications/inbox', label: 'Inbox', icon: <InboxIcon />, count: 'unread' },
      { href: '/notifications', label: 'Notifications', icon: <ClockIcon />, exact: true },
      // The person's own sign-in contacts and invitations (identity.md §4.4, §4.6).
      { href: '/account', label: 'Your account', icon: <ShieldIcon /> },
    ],
  },
];

/** The index's groups as the console's sections, each count on its place. */
export function hubSections(counts: HubCounts): ConsoleNavSection[] {
  return GROUPS.map((group) => ({
    title: group.label,
    items: group.places.map((place) => {
      const n = place.count ? counts[place.count] : 0;
      return {
        id: place.href,
        href: place.href,
        label: place.label,
        icon: place.icon,
        ...(place.exact ? { exact: true } : {}),
        ...(place.also ? { also: place.also } : {}),
        badge:
          place.count && n > 0
            ? { text: String(n), label: `${n} ${WORDS[place.count]}` }
            : undefined,
      };
    }),
  }));
}

/** The signed-in frame: the console layout with the index, the header and the page. */
export function HubFrame({
  brand,
  counts,
  header,
  children,
}: {
  brand: ReactNode;
  counts: HubCounts;
  header: ReactNode;
  children: ReactNode;
}) {
  const sections = hubSections(counts);
  const path: string | null = usePathname();
  const activeId =
    path === null
      ? undefined
      : activeNavId(
          sections.flatMap((section) => section.items),
          path,
        );
  return (
    <ConsoleLayout
      brand={brand}
      sections={sections}
      activeId={activeId}
      navLabel="Seller Hub"
      menuLabel="Open the menu"
      closeLabel="Close the menu"
      link={Link}
      header={header}
      // The page's gutters: the phone's 16 px, more room beside the sidebar on a desk.
      mainClassName="px-4 pt-5 pb-16 sm:px-6 lg:px-8 lg:pt-7 lg:pb-20"
    >
      {children}
    </ConsoleLayout>
  );
}
