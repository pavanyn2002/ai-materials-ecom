// What Logistics reads and asks of other modules (docs/design/logistics.md §6), wired in app.ts.
import type { ShippingFacts } from './rules';

/** A variant's shipping facts and its category with its ancestors, nearest first. */
export interface VariantShipping {
  id: string;
  categoryPath: string[];
  shipping: ShippingFacts;
}

export interface LogisticsPorts {
  /** Catalogue: shipping facts of these variants; unknown ids are left out. */
  variants(ids: readonly string[]): Promise<VariantShipping[]>;
  /** Catalogue: whether a category exists, for its parcel default. */
  categoryExists(id: string): Promise<boolean>;
  /**
   * Network: the PIN code a seller ships from, its registered address until Seller Hub's pickup
   * addresses (R1-30); undefined when it has none.
   */
  sellerPincode(orgId: string): Promise<string | undefined>;
  /** Q4: working days a seller needs before goods are ready; R1-12's offers will say. */
  leadDays(sellerOrgId: string, variantIds: readonly string[]): Promise<number>;
  /** Pricing: the GST rate on a SAC code at a time, in basis points. */
  taxRateBps(code: string, at: Date): Promise<number>;
  /**
   * Pricing (adaptability.md §4.2, R3-16): whether a levy besides GST falls on a SAC code at a
   * time (or cannot be priced on it). Absent: none.
   */
  levied?(code: string, at: Date): Promise<boolean>;
  /** Media: stores a carrier's proof photo as the platform's `proof_photo`; returns its id. */
  storeProofPhoto(input: {
    bytes: Uint8Array;
    contentType: string;
    createdBy: string;
  }): Promise<string>;
  /** Media: links to files after Logistics' own access check (EXIF-free variants for photos). */
  fileUrls(ids: readonly string[]): Promise<Map<string, { status: string; url: string | null }>>;
}
