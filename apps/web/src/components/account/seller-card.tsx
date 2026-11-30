// Who sells it (docs/design/compliance.md K3; Consumer Protection (E-Commerce) Rules 2020
// r.5(3)(a)): the seller's business name, its GSTIN (else its Udyam number, else that it is not
// GST-registered), registered address and rating, shown before the customer orders and on the
// order. Customer care is the seller's own phone and email when it gave them, and our support desk
// always, which links each request to its order (consumer-protection-2026.md CP1, CP3). In
// the site's look (TF-UI-40): a quiet card of its own, a `data-ds` root wherever it sits;
// `data-slot="seller-card"` is its stable hook.
import type { BrandConfig } from '@brand/config';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ordersSellerCard } from '../../i18n/messages/orders-seller-card';
import { serverHref, serverT } from '../../i18n/server';

/**
 * Who sells, as core-api's seller card sends it (the materials list, the order, the buy box). The
 * care contact and Udyam number are absent from an older Commerce.
 */
export interface SellerFacts {
  orgId: string;
  legalName: string;
  /** Empty when the party has none. */
  gstin: string;
  address: string | null;
  udyamNumber?: string | null | undefined;
  carePhone?: string | null | undefined;
  careEmail?: string | null | undefined;
  rating: { average: number | null; count: number };
}

export function ratingText({ average, count }: SellerFacts['rating']): string {
  const t = serverT(ordersSellerCard);
  if (count === 0 || average === null) return t('noReviews');
  return t('rating', { average: average.toFixed(1), count });
}

/** CP3: the GSTIN when registered, else the Udyam number when given, else "not GST-registered". */
export function registrationText(seller: Pick<SellerFacts, 'gstin' | 'udyamNumber'>): string {
  const t = serverT(ordersSellerCard);
  if (seller.gstin) return t('gstin', { gstin: seller.gstin });
  if (seller.udyamNumber) return t('udyam', { udyam: seller.udyamNumber });
  return t('unregistered');
}

/** CP1: the seller's own phone and email, as one line; empty when it gave neither. */
export const ownCare = (seller: Pick<SellerFacts, 'carePhone' | 'careEmail'>): string =>
  [seller.carePhone, seller.careEmail].filter(Boolean).join(', ');

export function SellerCard({
  seller,
  label,
  brand,
}: {
  seller: SellerFacts;
  /** The words before the name; "Sold by" in the reader's language by default. */
  label?: string;
  /** The brand in force (R2-75). */
  brand: BrandConfig;
}) {
  const t = serverT(ordersSellerCard);
  const own = ownCare(seller);
  const care = {
    rating: ratingText(seller.rating),
    brand: brand.names.product,
    link: (chunks: ReactNode) => (
      <Link
        href={serverHref('/support')}
        className="font-medium text-brand-ink underline underline-offset-4 hover:no-underline"
      >
        {chunks}
      </Link>
    ),
  };
  return (
    <div
      data-ds
      data-slot="seller-card"
      className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-surface-sunken px-4 py-3 text-sm"
    >
      <p className="font-semibold break-words text-ink">
        <span className="font-normal text-ink-muted">{label ?? t('soldBy')}</span>{' '}
        {seller.legalName}
      </p>
      <p className="text-xs leading-relaxed [overflow-wrap:anywhere] text-ink-muted">
        {registrationText(seller)}
        {seller.address ? ` · ${seller.address}` : ''}
      </p>
      <p className="text-xs leading-relaxed text-ink-muted">
        {own ? t.rich('careOwn', { ...care, contact: own }) : t.rich('care', care)}
      </p>
    </div>
  );
}
