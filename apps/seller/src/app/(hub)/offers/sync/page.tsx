// The seller's offers from a file (offers.md §4; offers-marketing-screens.md): one row per
// product and pickup address, checked first and then applied; the seller's current offers can be
// copied in to change. Owners send files; members are sent back to the offers. In the look of
// Seller Hub's other file pages (TF-UI-40).
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { HubHead, Page } from '../../../../components/ds';
import { offers } from '../../../../lib/api';
import { offersCsv } from '../../../../lib/offer-sync';
import { withQuery } from '../../../../lib/paths';
import { requireSeller } from '../../../../lib/session';
import { OfferSyncForm } from './sync-form';

export const metadata: Metadata = { title: 'Offers from a file' };

export default async function OfferSyncPage() {
  const seller = await requireSeller('/offers/sync');
  if (!seller.isOwner) redirect(withQuery('/offers', { error: 'owners_only' }));
  const listed = await offers(seller);
  return (
    <Page>
      <HubHead
        back={{ href: '/offers', label: 'Offers and stock' }}
        title="Offers from a file"
        lede="Change many offers at once: price, MRP, stock, lead days and limits at each pickup address. Check the file first; only valid rows are applied."
      />
      <OfferSyncForm currentCsv={offersCsv(listed)} />
    </Page>
  );
}
