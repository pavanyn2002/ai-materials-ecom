// Supply-chain rules (docs/design/supply-chain.md S1–S6): pure decisions over authorisations by
// region, restricted lines and the B2B list's discount.
import { describe, expect, it } from 'vitest';
import { listDiscount, MAX_B2B_DISCOUNT_BPS } from '../src/modules/pricing';
import {
  AUTHORISATION,
  BRAND,
  brandKey,
  covers,
  decideLine,
  sharedStates,
  type AuthorisationFacts,
} from '../src/modules/network';

const auth = (over: Partial<AuthorisationFacts>): AuthorisationFacts => ({
  brandId: 'brn_A',
  partnerOrgId: 'org_D',
  role: 'distributor',
  stateCodes: ['29'],
  tier: null,
  ...over,
});
const DISTRIBUTOR = auth({ partnerOrgId: 'org_D', role: 'distributor', stateCodes: ['29', '33'] });
const DEALER = auth({ partnerOrgId: 'org_R', role: 'dealer', stateCodes: ['29'], tier: 'gold' });
const line = (over: Partial<Parameters<typeof decideLine>[0]> = {}) =>
  decideLine({
    brandId: 'brn_A',
    restricted: true,
    sellerOrgId: 'org_D',
    buyerOrgId: 'org_R',
    stateCode: '29',
    auths: [DISTRIBUTOR, DEALER],
    ...over,
  });

describe('a line of a brand (S5, S6)', () => {
  it('is bought by an authorised dealer from an authorised distributor, at the dealer’s tier', () => {
    expect(line()).toEqual({ restricted: true, allowed: true, tier: 'gold' });
  });

  it('refuses a restricted line to anyone else, or outside the region', () => {
    expect(line({ buyerOrgId: null })).toMatchObject({ allowed: false, tier: null });
    expect(line({ buyerOrgId: 'org_X' })).toMatchObject({ allowed: false });
    expect(line({ sellerOrgId: 'org_X' })).toMatchObject({ allowed: false });
    // The dealer is authorised in Karnataka only; Tamil Nadu is refused.
    expect(line({ stateCode: '33' })).toMatchObject({ allowed: false, tier: null });
    // Another brand's authorisations count for nothing.
    expect(line({ brandId: 'brn_B' })).toMatchObject({ allowed: false });
    // A dealer cannot sell upstream as if it were a distributor.
    expect(line({ sellerOrgId: 'org_R', buyerOrgId: 'org_R' })).toMatchObject({ allowed: false });
  });

  it('keeps an unrestricted line open to all, at the tier only between the authorised two', () => {
    expect(line({ restricted: false, buyerOrgId: null })).toEqual({
      restricted: false,
      allowed: true,
      tier: null,
    });
    expect(line({ restricted: false })).toEqual({ restricted: false, allowed: true, tier: 'gold' });
  });

  it('allows any authorised state while the cart has no address', () => {
    expect(line({ stateCode: null })).toMatchObject({ allowed: true });
    expect(covers(DEALER, null)).toBe(true);
    expect(covers(DEALER, '33')).toBe(false);
  });

  it('refuses a pair sharing no state, at list, while the cart has no address', () => {
    // A Karnataka distributor and a Tamil Nadu dealer can never trade: no address would pass.
    const ka = auth({ partnerOrgId: 'org_D', role: 'distributor', stateCodes: ['29'] });
    const tn = auth({ partnerOrgId: 'org_R', role: 'dealer', stateCodes: ['33'], tier: 'gold' });
    expect(line({ stateCode: null, auths: [ka, tn] })).toEqual({
      restricted: true,
      allowed: false,
      tier: null,
    });
    expect(line({ restricted: false, stateCode: null, auths: [ka, tn] })).toEqual({
      restricted: false,
      allowed: true,
      tier: null,
    });
  });
});

describe('names, regions and lists', () => {
  it('compares brand names trimmed, single-spaced and in lower case (S2)', () => {
    expect(brandKey('  Asian  Paints ')).toBe('asian paints');
    expect(brandKey('KAJARIA')).toBe(brandKey('kajaria'));
  });

  it('serves a dealer only in the states both are authorised for', () => {
    expect(sharedStates(['29', '33', '36'], ['36', '29'])).toEqual(['29', '36']);
    expect(sharedStates(['29'], ['33'])).toEqual([]);
  });

  it('prices a product at its own discount, else the brand’s, else not at all (S6)', () => {
    const list = { brandDiscountBps: 1000, products: [{ productId: 'prd_T', discountBps: 2000 }] };
    expect(listDiscount(list, 'prd_T')).toBe(2000);
    expect(listDiscount(list, 'prd_A')).toBe(1000);
    expect(listDiscount({ ...list, brandDiscountBps: null }, 'prd_A')).toBeUndefined();
  });

  it('takes at most 90% off, also on a list saved above it before the cap (NET-4)', () => {
    const list = {
      brandDiscountBps: 9500,
      products: [{ productId: 'prd_T', discountBps: 10_000 }],
    };
    expect(listDiscount(list, 'prd_T')).toBe(MAX_B2B_DISCOUNT_BPS);
    expect(listDiscount(list, 'prd_A')).toBe(MAX_B2B_DISCOUNT_BPS);
    expect(listDiscount({ ...list, brandDiscountBps: 0 }, 'prd_A')).toBe(0);
  });

  it('decides a brand claim once, and never brings back what was revoked (S1, S3)', () => {
    expect(BRAND.can('pending', 'verified')).toBe(true);
    expect(BRAND.can('verified', 'revoked')).toBe(true);
    expect(BRAND.can('revoked', 'verified')).toBe(false);
    expect(BRAND.can('rejected', 'verified')).toBe(false);
    expect(AUTHORISATION.can('revoked', 'active')).toBe(false);
  });
});
