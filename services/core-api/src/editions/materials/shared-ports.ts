// Materials' small readers for the shared wirings (src/editions/readers.ts): Catalogue's listing
// checks and merges, Media's recorded photos, and a seller's own offers for its promotions.
import { moveOffersForMerge } from '../../modules/commerce';
import { LISTING_EXTRACT_PROMPT, listingSubject } from '../../modules/listings';
import type { Wiring } from '../../module-bag';
import type { MaterialsReaders } from '../readers';

export function materialsCatalogue({ deps, m }: Wiring): MaterialsReaders['catalogue'] {
  return {
    // listing-extraction.md E4: a proposal begun as an AI suggestion names its call.
    listingDraft: (callId, userId, orgId, categoryId) =>
      m.ai.drafts.draftedCall(
        callId,
        LISTING_EXTRACT_PROMPT.purpose,
        userId,
        listingSubject(orgId, categoryId),
      ),
    proposalChanged: (id) => m.listings.proposalChanged(id),
    moveOffers: (tx, pairs) => moveOffersForMerge(tx, pairs, deps.clock.now()),
  };
}

export function materialsMedia({ m }: Wiring): MaterialsReaders['media'] {
  return {
    // A proposal's photos measured after it was sent (listing-extraction.md §6), and a room
    // photo's surface finding asked (own-photo-visualiser.md R4); one's failure never holds back
    // the other.
    variantsRecorded: async (mediaId) => {
      await Promise.allSettled([m.listings.photoMeasured(mediaId), m.rooms.photoReady(mediaId)]);
    },
  };
}

export function materialsPricing({ m }: Wiring): MaterialsReaders['pricing'] {
  return {
    async ownOffers(sellerOrgId, offerIds) {
      const found = await Promise.all(
        [...new Set(offerIds)].map((id) =>
          m.commerce.offers.ofSeller(sellerOrgId, id).then(
            (o) => o.id,
            (error: unknown) => {
              if ((error as { code?: string }).code === 'NOT_FOUND') return null;
              throw error;
            },
          ),
        ),
      );
      return new Set(found.filter((id): id is string => id !== null));
    },
  };
}
