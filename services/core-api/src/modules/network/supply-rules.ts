// Supply-chain rules (docs/design/supply-chain.md §1): pure decisions over a brand's claim, its
// authorisations of distributors and dealers per region (GST state codes), and its restricted
// lines. Whether a line may be bought, and at whose B2B tier, depends only on what is passed in.
import { stateMachine } from '@platform/kernel';

export const BRAND_STATUSES = ['pending', 'verified', 'rejected', 'revoked'] as const;
export type BrandStatus = (typeof BRAND_STATUSES)[number];

/** S1: a claim is decided once by Ops; a verified brand can be revoked, never brought back. */
export const BRAND = stateMachine<BrandStatus>('brand', {
  pending: ['verified', 'rejected'],
  verified: ['revoked'],
  rejected: [],
  revoked: [],
});

export const AUTHORISATION_ROLES = ['distributor', 'dealer'] as const;
export type AuthorisationRole = (typeof AUTHORISATION_ROLES)[number];
export type AuthorisationStatus = 'active' | 'revoked';

/** S3: an authorisation is active until the brand revokes it; a new one is a new row. */
export const AUTHORISATION = stateMachine<AuthorisationStatus>('brand authorisation', {
  active: ['revoked'],
  revoked: [],
});

/**
 * A GST state code's form (the first two digits of a GSTIN); which codes exist is `tax.gst.states`
 * in force, checked by the service (adaptability.md §4.1), so a new territory needs no release.
 */
export const GST_STATE_CODE = /^\d{2}$/;
/**
 * At most this many states on one authorisation (a payload bound, past any list India has had); at
 * most this many restricted lines a brand.
 */
export const MAX_STATES = 100;
export const MAX_RESTRICTED_LINES = 500;
/** A dealer tier as a brand names it, the same shape as Pricing's tiers. */
export const DEALER_TIER = /^[a-z][a-z0-9_]{1,31}$/;
/** A trade mark's registration number as the Trade Marks Registry gives it. */
export const TRADEMARK_NUMBER = /^[0-9]{5,10}$/;

/** A brand's name as compared: trimmed, single-spaced, lower case (S2). */
export const brandKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Who may hold each role (S4): distributors sell (seller of record); dealers buy as a business. */
export const PARTNER_KINDS: Record<AuthorisationRole, readonly string[]> = {
  distributor: ['seller'],
  dealer: ['seller', 'trade_buyer'],
};

export interface AuthorisationFacts {
  brandId: string;
  partnerOrgId: string;
  role: AuthorisationRole;
  stateCodes: readonly string[];
  tier: string | null;
}

/** An authorisation covers a state; with no state known (a cart without an address) any does. */
export const covers = (auth: AuthorisationFacts, stateCode: string | null): boolean =>
  stateCode === null || auth.stateCodes.includes(stateCode);

/** The active authorisation of `orgId` in `role` for the brand that covers the state, if any. */
export function authorisationFor(
  auths: readonly AuthorisationFacts[],
  brandId: string,
  orgId: string | null,
  role: AuthorisationRole,
  stateCode: string | null,
): AuthorisationFacts | undefined {
  if (!orgId) return undefined;
  return auths.find(
    (a) =>
      a.brandId === brandId && a.partnerOrgId === orgId && a.role === role && covers(a, stateCode),
  );
}

/** The states two authorisations share; a distributor serves a dealer only where they overlap. */
export const sharedStates = (a: readonly string[], b: readonly string[]): string[] =>
  a.filter((code) => b.includes(code)).sort();

export interface LineDecision {
  /** The line is one of the brand's restricted lines. */
  restricted: boolean;
  /** S5: false for a restricted line unless both sides hold the brand's authorisation there. */
  allowed: boolean;
  /** S6: the dealer's tier to price at from the distributor's B2B list; null prices as before. */
  tier: string | null;
}

/**
 * S5, S6: a restricted line is bought only from a distributor the brand authorised for the site's
 * state, by a business it authorised as a dealer there (with no site yet, in a state both hold).
 * Any line of the brand bought by such a dealer from such a distributor is priced at the dealer's
 * tier on the distributor's B2B list.
 */
export function decideLine(input: {
  brandId: string;
  restricted: boolean;
  sellerOrgId: string;
  buyerOrgId: string | null;
  stateCode: string | null;
  auths: readonly AuthorisationFacts[];
}): LineDecision {
  const seller = authorisationFor(
    input.auths,
    input.brandId,
    input.sellerOrgId,
    'distributor',
    input.stateCode,
  );
  const dealer = authorisationFor(
    input.auths,
    input.brandId,
    input.buyerOrgId,
    'dealer',
    input.stateCode,
  );
  // Without an address any state will do, but only one both are authorised in: a pair that
  // shares none can never trade, so the cart refuses it at once rather than at checkout.
  const upstream =
    seller !== undefined &&
    dealer !== undefined &&
    (input.stateCode !== null || sharedStates(seller.stateCodes, dealer.stateCodes).length > 0);
  return {
    restricted: input.restricted,
    allowed: !input.restricted || upstream,
    tier: upstream ? dealer.tier : null,
  };
}
