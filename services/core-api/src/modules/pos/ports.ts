// What the POS reads and asks of other modules (docs/design/seller-pos.md §6), wired in app.ts:
// Commerce's locations, offers and stock, Catalogue's facts through them, Pricing's GST rates and
// Network's tax facts for the bill's heading. No money provider: D26.
import type { LevyCharge } from '../pricing';
import type { Tx } from '@platform/outbox';

/** Who acts: a signed-in member of the seller's organisation, or the system. */
export interface Actor {
  type: 'user' | 'staff';
  id: string;
  requestId?: string | undefined;
}

export interface PosLocation {
  id: string;
  sellerOrgId: string;
  code: string;
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  pincode: string;
  /** Two letters, as Identity's (`KA`). */
  stateCode: string;
  status: 'active' | 'closed';
}

/** One of the location's offers as the counter sells it. */
export interface PosItem {
  offerId: string;
  locationId: string;
  variantId: string;
  sku: string;
  gtin: string | null;
  title: string;
  /** The title with the variant's attribute values, as a bill line reads. */
  description: string;
  hsn: string;
  unit: string;
  /** Per unit, excluding GST: the counter's default price (Q6). */
  pricePaise: bigint;
  mrpPaise: bigint | null;
  /** Pricing's rate for the HSN now; null when Pricing has none (the item cannot be billed). */
  gstRateBps: number | null;
  /** Whether the shop sells it online now; the counter may sell it either way. */
  onSale: boolean;
  stockTracked: boolean;
  /** On hand less held; null when untracked. */
  available: number | null;
}

export interface PosSeller {
  legalName: string;
  gstin: string;
  /** The GSTIN's two-digit state code. */
  gstStateCode: string;
  registeredAddress: string | null;
}

export interface PosPorts {
  /** Commerce: the seller's own location; undefined when it is not one. */
  location(sellerOrgId: string, locationId: string): Promise<PosLocation | undefined>;
  /** Commerce and Catalogue: the location's offers, active or withdrawn (§4). */
  items(sellerOrgId: string, locationId: string, at: Date): Promise<PosItem[]>;
  /** Pricing: the GST rate of an HSN at a moment; undefined when there is none. */
  gstRateBps(hsn: string, at: Date): Promise<number | undefined>;
  /**
   * Pricing (adaptability.md §4.2, R3-16): the levies besides GST on an HSN sold in a UQC at a
   * moment; [] when none; undefined when one has no rate for the unit. Absent: none.
   */
  levyCharges?(hsn: string, uqc: string, at: Date): Promise<LevyCharge[] | undefined>;
  /** Network: the seller's tax facts; undefined when it is not a registered GST party. */
  seller(orgId: string): Promise<PosSeller | undefined>;
  /** Pricing: a two-letter state's GST code (`KA` → `29`). */
  gstStateCode(stateCode: string): string | undefined;
  /**
   * Commerce's stock, in the POS's transaction (P4, P8). A sale's `at` is its bill's time: a
   * count seen before it is older than the offer's stock (offers.md §3.1).
   */
  stock: {
    sell(
      tx: Tx,
      line: { offerId: string; quantity: number; ref: string; at?: Date | undefined },
      actor: Actor,
    ): Promise<{ shortBy: number }>;
    restock(
      tx: Tx,
      line: { offerId: string; quantity: number; ref: string },
      actor: Actor,
    ): Promise<void>;
  };
  /**
   * Commerce's connector runs (offers.md §3.1, TD-08a): a tablet's sync, clean (null) or failed
   * with its first refused bill's code.
   */
  syncs: {
    record(sellerOrgId: string, failure: { code: string } | null): Promise<void>;
  };
}
