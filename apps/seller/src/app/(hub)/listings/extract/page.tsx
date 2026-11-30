// A product's details from its brochure or photos (docs/design/listing-extraction.md §4): the
// owner names the category and adds the maker's brochure or photos; AI suggests the details,
// labelled, for the owner to check and edit; only the owner's own "Propose" saves anything. In
// the app's look (TF-UI-40): the head with its way back, the two steps on one white surface.
import type { Metadata } from 'next';
import { HubHead, Muted, Page, Surface } from '../../../../components/ds';
import { catalogueTree } from '../../../../lib/api';
import { leafChoices } from '../../../../lib/extraction';
import { requireSeller } from '../../../../lib/session';
import { Extractor } from './extractor';

export const metadata: Metadata = { title: 'Fill in from a brochure' };

export default async function ExtractPage() {
  const seller = await requireSeller('/listings/extract');
  const categories = leafChoices(await catalogueTree());
  return (
    <Page narrow>
      <HubHead
        back={{ href: '/listings/proposals', label: 'Product proposals' }}
        title="Fill in from a brochure"
        lede="Add the maker’s brochure or a few photos of a product our catalogue lacks. We suggest its details in our catalogue’s words; you check them, change what is wrong and propose it. Nothing is sent to our team until you do."
      />
      <Surface>
        {seller.isOwner ? (
          <Extractor orgId={seller.org.id} categories={categories} />
        ) : (
          <Muted>Only the business’s owners propose products.</Muted>
        )}
      </Surface>
    </Page>
  );
}
