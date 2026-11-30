// A seller's readiness (docs/design/seller-hub.md §3.1, plan TD-08b): each missing item from
// the state Network and Commerce keep, in the order the seller does them, each with the page that
// fixes it; ready only when eligible with a permitted origin and an approved category. Pure.
import { describe, expect, it } from 'vitest';
import {
  isPermittedOrigin,
  MISSING_CODES,
  MISSING_PAGE,
  sellerReadiness,
  type CategoryApprovalStatus,
  type OriginFacts,
  type ReadinessParty,
} from '../src/modules/network';

const NOW = new Date('2026-11-07T06:00:00Z');

/** A verified seller with an active payout account (I2). */
const PARTY: ReadinessParty = {
  kind: 'seller',
  status: 'verified',
  legalName: 'Kaveri Building Supplies Pvt Ltd',
  panVerifiedAt: NOW,
  gstClassification: 'registered',
  gstin: '29AAECK1234M1Z2',
  gstinVerifiedAt: NOW,
  turnoverDeclaredFy: null,
  registeredAddress: { line1: '14 Old Madras Road' },
  payoutStatus: 'activated',
  bankLast4: '6789',
};

const NO_STOCK = { confirmed: 0, stale: 0, unconfirmed: 0, untracked: 0 };

const origin = (id: string, extra: Partial<OriginFacts> = {}): OriginFacts => ({
  locationId: id,
  code: id.toUpperCase(),
  name: `${id} warehouse`,
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560068',
  status: 'active',
  hasPickupContact: true,
  stock: NO_STOCK,
  ...extra,
});

const APPROVED = [{ status: 'approved' as const }];

const readiness = (
  party: ReadinessParty | null,
  origins: OriginFacts[] = [origin('blr')],
  categories: { status: CategoryApprovalStatus }[] = APPROVED,
) => sellerReadiness({ party, categories, origins, now: NOW });

const codes = (r: ReturnType<typeof sellerReadiness>) => r.missing.map((m) => m.code);

describe('seller readiness (seller-hub.md §3.1)', () => {
  it('is ready with nothing missing when eligible, with a permitted origin and a category', () => {
    expect(readiness(PARTY)).toEqual({ ready: true, missing: [] });
  });

  it('asks only for the business details before the business applies', () => {
    expect(readiness(null, [], [])).toEqual({
      ready: false,
      missing: [{ code: 'business_details', page: 'business', locationId: null, count: null }],
    });
  });

  it('is not ready without the registered address the buy box needs (price-list.ts)', () => {
    expect(readiness({ ...PARTY, registeredAddress: null })).toEqual({
      ready: false,
      missing: [{ code: 'registered_address', page: 'business', locationId: null, count: null }],
    });
  });

  it('names each unverified detail of a draft, and the unsent application', () => {
    const draft = {
      ...PARTY,
      status: 'draft' as const,
      panVerifiedAt: null,
      gstinVerifiedAt: null,
      registeredAddress: null,
      payoutStatus: 'none' as const,
    };
    expect(codes(readiness(draft))).toEqual([
      'pan_unverified',
      'gstin_unverified',
      'registered_address',
      'application_unsent',
    ]);
  });

  it('names a refused or suspended application for Ops to talk through', () => {
    expect(codes(readiness({ ...PARTY, status: 'rejected' }))).toEqual(['application_refused']);
    expect(readiness({ ...PARTY, status: 'suspended' })).toMatchObject({
      ready: false,
      missing: [{ code: 'application_refused', page: 'review' }],
    });
    // In review: with Ops, nothing for the seller to do, not ready yet.
    expect(readiness({ ...PARTY, status: 'in_review', payoutStatus: 'none' })).toEqual({
      ready: false,
      missing: [],
    });
  });

  it('asks for the payout account once verified, and names one the bank holds up', () => {
    expect(codes(readiness({ ...PARTY, payoutStatus: 'none' }))).toEqual(['payout_account']);
    for (const payoutStatus of ['needs_clarification', 'suspended', 'outdated'] as const) {
      expect(readiness({ ...PARTY, payoutStatus })).toMatchObject({
        ready: false,
        missing: [{ code: 'payout_attention', page: 'payout' }],
      });
    }
    // The bank is checking it: waiting, not missing.
    expect(readiness({ ...PARTY, payoutStatus: 'created' })).toEqual({ ready: false, missing: [] });
  });

  it('asks for an open pickup address, and a contact for each open one without', () => {
    const closed = origin('old', { status: 'closed' });
    expect(readiness(PARTY, [closed])).toEqual({
      ready: false,
      missing: [{ code: 'pickup_address', page: 'locations', locationId: null, count: null }],
    });
    const blank = origin('mys', { hasPickupContact: false });
    // One permitted origin is enough to sell; the other still needs its contact.
    const origins = [origin('blr'), blank, { ...closed, hasPickupContact: false }];
    expect(readiness(PARTY, origins)).toEqual({
      ready: true,
      missing: [{ code: 'pickup_contact', page: 'locations', locationId: 'mys', count: null }],
    });
    expect(readiness(PARTY, [blank]).ready).toBe(false);
  });

  it('asks for a category only when none is approved or with Ops', () => {
    expect(codes(readiness(PARTY, undefined, []))).toEqual(['category']);
    expect(codes(readiness(PARTY, undefined, [{ status: 'rejected' }]))).toEqual(['category']);
    expect(readiness(PARTY, undefined, [{ status: 'requested' }])).toEqual({
      ready: false,
      missing: [],
    });
  });

  it('counts the offers on sale whose counts need confirming, without blocking a sale', () => {
    const stock = { confirmed: 4, stale: 2, unconfirmed: 1, untracked: 3 };
    const stocked = origin('blr', { stock });
    const closed = origin('old', { status: 'closed', stock: { ...NO_STOCK, stale: 5 } });
    expect(readiness(PARTY, [stocked, closed])).toEqual({
      ready: true,
      missing: [{ code: 'stock_unconfirmed', page: 'offers', locationId: 'blr', count: 3 }],
    });
  });

  it('lists the missing items in the order the seller does them', () => {
    const r = readiness(
      { ...PARTY, status: 'draft', panVerifiedAt: null, payoutStatus: 'none' },
      [origin('blr', { hasPickupContact: false, stock: { ...NO_STOCK, stale: 1 } })],
      [],
    );
    expect(codes(r)).toEqual([
      'pan_unverified',
      'pickup_contact',
      'category',
      'application_unsent',
      'stock_unconfirmed',
    ]);
    const order = codes(r).map((code) => MISSING_CODES.indexOf(code));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('gives every missing item a page, and permits only open addresses with a contact', () => {
    expect(MISSING_CODES.every((code) => MISSING_PAGE[code] !== undefined)).toBe(true);
    expect(isPermittedOrigin({ status: 'active', hasPickupContact: true })).toBe(true);
    expect(isPermittedOrigin({ status: 'active', hasPickupContact: false })).toBe(false);
    expect(isPermittedOrigin({ status: 'closed', hasPickupContact: true })).toBe(false);
  });
});
