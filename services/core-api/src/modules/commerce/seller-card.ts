// Who sells (docs/design/compliance.md K3; Consumer Protection (E-Commerce) Rules 2020 r.5(3)(a)):
// the seller's business name, GST registration (or Udyam number), registered address and rating,
// shown wherever a customer chooses a seller's goods or holds an order from it. Customer care is
// the seller's own when it gave one, and {Brand}'s support desk always, which links every request
// to its order (consumer-protection-2026.md CP1, CP3).
import { z } from 'zod';
import type { CommercePorts } from './ports';

export const SellerCardDto = z.object({
  orgId: z.string(),
  legalName: z.string(),
  gstin: z.string(),
  /** The GST registration's principal place of business (materials-orders.md C8). */
  address: z.string().nullable(),
  /** Its Udyam (MSME) registration number, null when not given (CP3). */
  udyamNumber: z.string().nullable(),
  /** Its own customer care, null when not given; {Brand}'s desk is shown always (CP1). */
  carePhone: z.string().nullable(),
  careEmail: z.string().nullable(),
  /** From published reviews only (reviews.md R3). */
  rating: z.object({ average: z.number().nullable(), count: z.number().int() }),
});

export type SellerCard = z.infer<typeof SellerCardDto>;

/** One card per seller, in the order given; a party Network no longer knows is left out. */
export async function sellerCards(
  ports: Pick<CommercePorts, 'seller' | 'rating'>,
  orgIds: readonly string[],
): Promise<SellerCard[]> {
  const cards = await Promise.all(
    [...new Set(orgIds)].map(async (orgId) => {
      const [seller, rating] = await Promise.all([ports.seller(orgId), ports.rating(orgId)]);
      if (!seller) return null;
      return {
        orgId,
        legalName: seller.legalName,
        gstin: seller.gstin,
        address: seller.registeredAddress,
        udyamNumber: seller.udyamNumber,
        carePhone: seller.carePhone,
        careEmail: seller.careEmail,
        rating,
      };
    }),
  );
  return cards.filter((card): card is SellerCard => card !== null);
}
