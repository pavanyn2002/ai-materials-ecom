// The seller's readiness in words (seller-hub.md §3.1, plan TD-08b): each missing item core-api
// names as a sentence with the page that fixes it, the checks so far, the pickup addresses that
// ship and their counts, and the brand authorisations.
import { describe, expect, it } from 'vitest';
import {
  authorisationText,
  checkRows,
  missingHref,
  missingText,
  originState,
  originStockText,
  PAGE_HREF,
} from '../src/lib/readiness';
import type { MissingItemView, OriginView, ReadinessView } from '../src/lib/types';

const NO_STOCK = { confirmed: 0, stale: 0, unconfirmed: 0, untracked: 0 };

const origin = (over: Partial<OriginView> = {}): OriginView => ({
  locationId: 'slo_1',
  code: 'BLR-1',
  name: 'Hosur Road warehouse',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560068',
  status: 'active',
  pickupContact: true,
  permitted: true,
  stock: NO_STOCK,
  ...over,
});

const item = (
  code: MissingItemView['code'],
  page: MissingItemView['page'],
  over: Partial<MissingItemView> = {},
): MissingItemView => ({ code, page, locationId: null, count: null, ...over });

const PARTY: NonNullable<ReadinessView['party']> = {
  status: 'verified',
  legalName: 'Kaveri Building Supplies Pvt Ltd',
  panVerified: true,
  gstin: '29AAECK1234M1Z2',
  gstinVerified: true,
  registeredAddress: true,
  payoutStatus: 'activated',
  bankLast4: '6789',
};

describe('missing items', () => {
  it('say what to do and link where it is done', () => {
    const origins = [origin()];
    const contact = item('pickup_contact', 'locations', { locationId: 'slo_1' });
    expect(missingText(contact, origins)).toBe('Name who hands goods to the carrier at BLR-1.');
    expect(missingHref(contact)).toBe('/locations');
    expect(missingHref(item('payout_account', 'payout'))).toBe('/onboarding#payout');
    expect(missingHref(item('pan_unverified', 'business'))).toBe('/onboarding#business');
  });

  it('send an address’s stale counts to its offers that need a count', () => {
    const stock = item('stock_unconfirmed', 'offers', { locationId: 'slo_1', count: 3 });
    expect(missingText(stock, [origin()])).toBe(
      'Count stock again at BLR-1: 3 offers on sale with an old count or none.',
    );
    expect(missingHref(stock)).toBe('/offers?location=slo_1&count=1');
    // An address since gone is still named.
    expect(missingText({ ...stock, count: 1 }, [])).toBe(
      'Count stock again at a pickup address: 1 offer on sale with an old count or none.',
    );
  });

  it('give every page core-api names a place in Seller Hub', () => {
    expect(Object.keys(PAGE_HREF).sort()).toEqual([
      'business',
      'categories',
      'locations',
      'offers',
      'payout',
      'review',
    ]);
  });
});

describe('checks, addresses and authorisations', () => {
  it('show business, GST and bank as checked so far; nothing before applying', () => {
    expect(checkRows(null)).toEqual([]);
    const shown = (rows: ReturnType<typeof checkRows>) =>
      rows.map((r) => [r.label, r.state, r.badge, r.detail]);
    expect(shown(checkRows(PARTY))).toEqual([
      ['PAN', 'done', 'Verified', 'At the source'],
      ['GSTIN', 'done', 'Verified', '29AAECK1234M1Z2'],
      ['Registered address', 'done', 'Saved', null],
      ['Our review', 'done', 'Verified', null],
      ['Bank account', 'done', 'Active', 'Account ending 6789'],
    ]);
    const draft = checkRows({
      ...PARTY,
      status: 'draft',
      panVerified: false,
      gstinVerified: false,
      registeredAddress: false,
      payoutStatus: 'none',
      bankLast4: null,
    });
    expect(draft.map((r) => r.state)).toEqual(['todo', 'todo', 'todo', 'todo', 'todo']);
    // L1: the badge says the state and the line adds why, never the same words twice.
    const held = checkRows({ ...PARTY, status: 'suspended', payoutStatus: 'outdated' });
    expect(shown(held.slice(3))).toEqual([
      ['Our review', 'blocked', 'Suspended', null],
      [
        'Bank account',
        'blocked',
        'Needs attention',
        'Your business details changed; we will set it up again.',
      ],
    ]);
    expect(checkRows({ ...PARTY, status: 'in_review', payoutStatus: 'created' })[4]).toEqual({
      label: 'Bank account',
      state: 'waiting',
      badge: 'With the bank',
      detail: null,
    });
    for (const row of [...checkRows(PARTY), ...draft, ...held]) {
      expect(row.detail, row.label).not.toBe(row.badge);
    }
  });

  it('say which addresses ship and what their counts are', () => {
    expect(originState(origin())).toEqual({ state: 'done', label: 'Ships orders' });
    expect(originState(origin({ pickupContact: false, permitted: false }))).toEqual({
      state: 'blocked',
      label: 'Needs a pickup contact',
    });
    expect(originState(origin({ status: 'closed', permitted: false })).label).toBe('Closed');
    expect(originStockText({ confirmed: 4, stale: 2, unconfirmed: 1, untracked: 3 })).toBe(
      '4 counted · 3 to count again · 3 not tracked',
    );
    expect(originStockText(NO_STOCK)).toBeNull();
  });

  it('say a brand’s authorisation with its states and tier', () => {
    const a = { brandId: 'brn_1', brand: 'Kajaria', stateCodes: ['29', '32'], tier: null };
    expect(authorisationText({ ...a, role: 'distributor' })).toBe(
      'Distributor of Kajaria in states 29, 32',
    );
    expect(authorisationText({ ...a, role: 'dealer', stateCodes: ['29'], tier: 'gold' })).toBe(
      'Dealer of Kajaria in state 29, at tier gold',
    );
  });
});
