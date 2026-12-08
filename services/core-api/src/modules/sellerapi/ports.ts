// What the seller API reads and asks of other modules (docs/design/seller-api.md §4, §6): Commerce's
// offers, stock and orders, the POS's bills and credit notes, and Payments' statement through
// Network's gateway. Wired in app.ts (sellerapi-ports.ts), so this module imports no internals.
import type { Db, Tx } from '@platform/outbox';
import type { OfferStatus, OrderStatus } from '../commerce';

/** Who acts through the API or Seller Hub: a key (`service`, its id) or a signed-in owner. */
export interface Actor {
  type: 'user' | 'service';
  id: string;
  requestId?: string | undefined;
}

/** A located offer as the API shows it. */
export interface ApiOffer {
  id: string;
  variantId: string;
  sku: string;
  title: string;
  locationId: string;
  locationCode: string;
  pricePaise: bigint;
  mrpPaise: bigint | null;
  unit: string;
  status: OfferStatus;
  stockTracked: boolean;
  onHand: number;
  reserved: number;
  /** offers.md §3.1: when on hand was last counted; null until a count is recorded. */
  stockObservedAt: Date | null;
  updatedAt: Date;
}

export interface ApiOrderLine {
  lineNo: number;
  sku: string;
  description: string;
  hsn: string;
  unit: string;
  quantity: number;
  unitPricePaise: string;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
  totalPaise: string;
}

/** A seller's order as the API shows it: no customer name, phone or address lines (Q5). */
export interface ApiOrder {
  id: string;
  kind: string;
  checkoutId: string | null;
  status: OrderStatus;
  deliveryMode: string | null;
  acceptBy: Date | null;
  promisedDate: string | null;
  city: string;
  pincode: string;
  placeOfSupply: string;
  interstate: boolean;
  lines: ApiOrderLine[];
  taxablePaise: bigint;
  gstPaise: bigint;
  amountPaise: bigint;
  invoiceNumber: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  updatedAt: Date;
}

/** Where a page continues: after this row in (updated, id) order. */
export interface After {
  at: Date;
  id: string;
}

/** `stale_ignored`: a term was seen before the offer's own and was not applied (§3.1). */
export type SetOutcome = 'updated' | 'unchanged' | 'stale_ignored';

export interface OfferChange {
  onHand?: number | undefined;
  pricePaise?: bigint | undefined;
  mrpPaise?: bigint | null | undefined;
  /**
   * offers.md §3.1 (TD-08a): when the seller's system saw these terms; when the request arrived,
   * if left out. A term seen before the offer's own is recorded and not applied.
   */
  observedAt?: Date | undefined;
}

/** A term kept out for being older than the offer's (§3.1). */
export interface StaleTerm {
  term: 'stock' | 'price';
  observedAt: Date;
  newerAt: Date;
}

/** A set's outcome; `stale` names the first term kept out (the others were applied). */
export interface SetResult {
  outcome: SetOutcome;
  stale: StaleTerm | null;
}

/** The seller's connectors whose runs this module records (offers.md §3.1). */
export type SellerApiConnector = 'api' | 'tally';

/** A set prepared before its transaction (`prepareSet`): the save, in the caller's transaction. */
export type PreparedSet = (tx: Tx, change: OfferChange, actor: Actor) => Promise<SetResult>;

/** A goods invoice for the Tally export (§6.1). */
export interface TallyOrder {
  id: string;
  checkoutId: string | null;
  invoiceNumber: string;
  dispatchedAt: Date;
  interstate: boolean;
  amountPaise: bigint;
  taxablePaise: bigint;
  /** Each line's GST, halved per line for CGST and SGST (Q8). */
  lineGstPaise: bigint[];
  /**
   * The lines' levies besides GST by return column (adaptability.md §4.2, R3-16), in
   * `amountPaise`; absent without one.
   */
  levies?: { returnColumn: string; amountPaise: bigint }[] | undefined;
}

export interface TallyBill {
  id: string;
  number: string;
  billedAt: Date;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
  tenders: { method: string; amountPaise: bigint }[];
}

export interface TallyCreditNote {
  id: string;
  number: string;
  billNumber: string;
  createdAt: Date;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
  refundMethod: string;
}

/** Payments' statement for a month, as far as Tally needs it. */
export interface TallyStatement {
  releases: {
    holdId: string;
    purpose: string;
    purposeRef: string;
    /** A part release's number on its hold (money-edges.md M1); null for the release of the rest. */
    part: number | null;
    releasedAt: Date;
    commissionPaise: bigint;
    commissionGstPaise: bigint;
    tdsPaise: bigint;
    tcsPaise: bigint;
  }[];
  payouts: { id: string; amountPaise: bigint; status: string; settledAt: Date | null }[];
}

export interface SellerApiPorts {
  offers: {
    /** Located offers in (updated, id) order. */
    page(
      sellerOrgId: string,
      query: {
        locationCode?: string | undefined;
        sku?: string | undefined;
        updatedSince?: Date | undefined;
        after?: After | undefined;
        limit: number;
      },
    ): Promise<ApiOffer[]>;
    get(sellerOrgId: string, offerId: string): Promise<ApiOffer | undefined>;
    bySku(sellerOrgId: string, sku: string, locationCode: string): Promise<ApiOffer | undefined>;
    /** Every offer at one of the seller's locations (an import's matching). */
    atLocation(sellerOrgId: string, locationId: string): Promise<ApiOffer[]>;
    location(
      sellerOrgId: string,
      locationId: string,
    ): Promise<{ id: string; code: string; status: string } | undefined>;
    /**
     * Through Commerce's one save (K5): the stock on hand (tracking it), the price excluding GST
     * and the MRP (null clears it) as given, the offer's other terms as they are. Commerce's
     * refusals (MRP, held units, a closed location) are its AppErrors. `via` names the connector
     * (the movement's source, §3.1). In its own transaction.
     */
    set(
      sellerOrgId: string,
      offerId: string,
      change: OfferChange,
      actor: Actor,
      via: { source: SellerApiConnector },
    ): Promise<SetResult>;
    /**
     * `set` in two steps for a batch's own transaction (§3.1): the offer read, checked and its
     * facts gathered now, before the transaction; the save, under the offer's lock, later.
     * Commerce's refusals at either step are its AppErrors.
     */
    prepareSet(
      sellerOrgId: string,
      offerId: string,
      source: SellerApiConnector,
    ): Promise<PreparedSet>;
  };
  /**
   * Commerce's connector runs (offers.md §3.1): a run's outcome, clean (null) or failed with its
   * first refusal's code, in the run's transaction when it has one.
   */
  syncs: {
    record(
      exec: Db | Tx,
      sellerOrgId: string,
      connector: SellerApiConnector,
      failure: { code: string } | null,
    ): Promise<void>;
  };
  orders: {
    page(
      sellerOrgId: string,
      query: {
        status?: string | undefined;
        updatedSince?: Date | undefined;
        after?: After | undefined;
        limit: number;
      },
    ): Promise<ApiOrder[]>;
    get(sellerOrgId: string, orderId: string): Promise<ApiOrder | undefined>;
    /** Commerce's accept (M4); a repeat answers the order. */
    accept(
      sellerOrgId: string,
      orderId: string,
      promisedDate: string | undefined,
      actor: Actor,
    ): Promise<ApiOrder>;
  };
  tally: {
    invoices(sellerOrgId: string, from: Date, to: Date, limit: number): Promise<TallyOrder[]>;
    counterBills(sellerOrgId: string, from: Date, to: Date, limit: number): Promise<TallyBill[]>;
    counterCreditNotes(
      sellerOrgId: string,
      from: Date,
      to: Date,
      limit: number,
    ): Promise<TallyCreditNote[]>;
    /** Payments' statement for a month (`YYYY-MM`); throws 503 when Payments is down. */
    statement(sellerOrgId: string, month: string): Promise<TallyStatement>;
  };
}
