// A seller's readiness (docs/design/seller-hub.md §3.1, plan TD-08b; direct-procurement
// roadmap TD-08: "Seller sees business/GST/bank verification status and missing items, approved
// categories and permitted origins… Each outlet has address, coverage, pickup and stock"). Read
// from the state Network and Commerce already keep; nothing here verifies anything or is stored.
// Pure, so tested without a database.
import type { CategoryApprovalStatus } from './category-rules';
import { ineligibleReasons, type GstClassification, type PartyKind } from './rules';
import type { PartyStatus, PayoutState } from './schema';

/** The Seller Hub page that fixes each missing item; Seller Hub maps each to its path. */
export const READINESS_PAGES = [
  'business',
  'locations',
  'categories',
  'review',
  'payout',
  'offers',
] as const;
export type ReadinessPage = (typeof READINESS_PAGES)[number];

/** What a seller still has to do, in the order Seller Hub's steps do it (seller-hub.md §3). */
export const MISSING_CODES = [
  'business_details',
  'pan_unverified',
  'gstin_unverified',
  'registered_address',
  'pickup_address',
  'pickup_contact',
  'category',
  'application_unsent',
  'application_refused',
  'payout_account',
  'payout_attention',
  'stock_unconfirmed',
] as const;
export type MissingCode = (typeof MISSING_CODES)[number];

export const MISSING_PAGE: Record<MissingCode, ReadinessPage> = {
  business_details: 'business',
  pan_unverified: 'business',
  gstin_unverified: 'business',
  registered_address: 'business',
  pickup_address: 'locations',
  pickup_contact: 'locations',
  category: 'categories',
  application_unsent: 'review',
  application_refused: 'review',
  payout_account: 'payout',
  payout_attention: 'payout',
  stock_unconfirmed: 'offers',
};

/** One missing item: a pickup address's own (its id), with a count where it counts offers. */
export interface MissingItem {
  code: MissingCode;
  page: ReadinessPage;
  locationId: string | null;
  count: number | null;
}

/** The party's columns readiness reads; no PAN, no bank details beyond the last four (I7). */
export interface ReadinessParty {
  kind: PartyKind;
  status: PartyStatus;
  legalName: string;
  panVerifiedAt: Date | null;
  gstClassification: GstClassification;
  gstin: string | null;
  gstinVerifiedAt: Date | null;
  turnoverDeclaredFy: string | null;
  registeredAddress: unknown;
  payoutStatus: PayoutState;
  bankLast4: string | null;
}

/** An offer's count as Commerce reads it now (offers.md §3.1), counted per pickup address. */
export interface OriginStock {
  confirmed: number;
  stale: number;
  unconfirmed: number;
  untracked: number;
}

/** A seller's pickup address with the offers on sale there, as Commerce gives it. */
export interface OriginFacts {
  locationId: string;
  code: string;
  name: string;
  city: string;
  stateCode: string;
  pincode: string;
  status: 'active' | 'closed';
  /** Who the carrier asks for (marketplace-orders.md Q13): without one it ships no order. */
  hasPickupContact: boolean;
  stock: OriginStock;
}

/**
 * A permitted origin: an open pickup address the carrier can collect from. Its city is its
 * coverage until Logistics serves PIN codes (offers.md Q2), so the address is enough.
 */
export const isPermittedOrigin = (o: Pick<OriginFacts, 'status' | 'hasPickupContact'>) =>
  o.status === 'active' && o.hasPickupContact;

/** Offers on sale whose count asks the seller to confirm it: stale, or never counted. */
export const toConfirm = (stock: OriginStock): number => stock.stale + stock.unconfirmed;

const item = (
  code: MissingCode,
  at: { locationId?: string; count?: number } = {},
): MissingItem => ({
  code,
  page: MISSING_PAGE[code],
  locationId: at.locationId ?? null,
  count: at.count ?? null,
});

/** PAN and GSTIN are checked at the source on save; the address is the GST registration's. */
function businessMissing(party: ReadinessParty): MissingItem[] {
  return [
    ...(party.panVerifiedAt === null ? [item('pan_unverified')] : []),
    ...(party.gstinVerifiedAt === null ? [item('gstin_unverified')] : []),
    ...(party.registeredAddress === null ? [item('registered_address')] : []),
  ];
}

/** No open pickup address, or an open one the carrier cannot collect from. */
function originsMissing(origins: readonly OriginFacts[]): MissingItem[] {
  const open = origins.filter((o) => o.status === 'active');
  if (open.length === 0) return [item('pickup_address')];
  return open
    .filter((o) => !o.hasPickupContact)
    .map((o) => item('pickup_contact', { locationId: o.locationId }));
}

/** No category approved or asked for; one asked for is with Ops, not missing. */
function categoryMissing(categories: readonly { status: CategoryApprovalStatus }[]): MissingItem[] {
  const open = categories.some((c) => c.status === 'approved' || c.status === 'requested');
  return open ? [] : [item('category')];
}

function reviewMissing(party: ReadinessParty): MissingItem[] {
  if (party.status === 'draft') return [item('application_unsent')];
  if (party.status === 'rejected' || party.status === 'suspended') {
    return [item('application_refused')];
  }
  return [];
}

/** The payout account opens once verified; the bank's own checks are the bank's (`created`). */
function payoutMissing(party: ReadinessParty): MissingItem[] {
  if (party.status === 'verified' && party.payoutStatus === 'none') return [item('payout_account')];
  const attention: readonly PayoutState[] = ['needs_clarification', 'suspended', 'outdated'];
  return attention.includes(party.payoutStatus) ? [item('payout_attention')] : [];
}

/** §3.1: an open address whose offers on sale have stale or no counts. */
function stockMissing(origins: readonly OriginFacts[]): MissingItem[] {
  return origins
    .filter((o) => o.status === 'active' && toConfirm(o.stock) > 0)
    .map((o) => item('stock_unconfirmed', { locationId: o.locationId, count: toConfirm(o.stock) }));
}

export interface Readiness {
  /**
   * Network finds the seller eligible (I2: verified, payout account active) with its registered
   * address saved (the buy box sells only then: price-list.ts `sellingSellers`), it has a
   * permitted origin and an approved category: its offers can sell on the storefront.
   */
  ready: boolean;
  missing: MissingItem[];
}

/**
 * What the seller still has to do. Before it applies, only its business details: the other steps
 * open once they are saved (seller-hub.md §3). Stale counts are listed but never block: a stale
 * count asks for confirmation, it never sells or refuses on its own (offers.md §3.1).
 */
export function sellerReadiness(input: {
  party: ReadinessParty | null;
  categories: readonly { status: CategoryApprovalStatus }[];
  origins: readonly OriginFacts[];
  now: Date;
}): Readiness {
  const { party, categories, origins } = input;
  if (party === null) return { ready: false, missing: [item('business_details')] };
  const missing = [
    ...businessMissing(party),
    ...originsMissing(origins),
    ...categoryMissing(categories),
    ...reviewMissing(party),
    ...payoutMissing(party),
    ...stockMissing(origins),
  ];
  // I2 as Network decides it; a seller has no background check (network.md Q2), so none is read.
  const eligible = ineligibleReasons(party, [], input.now).length === 0;
  // The buy box's own test (price-list.ts `sellingSellers`): eligible and with the address.
  const selling = eligible && party.registeredAddress !== null;
  const ready =
    selling && origins.some(isPermittedOrigin) && categories.some((c) => c.status === 'approved');
  return { ready, missing };
}
