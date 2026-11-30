// TD-05's pure rules (docs/design/purchasing.md §8, P10 to P13): a business's approval policy,
// who may decide a request under it, the states a request moves through, and whether what is being
// placed is still what was approved (site, payment, products, sellers, units, price).
import { describe, expect, it } from 'vitest';
import {
  amountOf,
  approvalExpiry,
  authorityOf,
  mergedLines,
  needsApproval,
  NO_POLICY,
  policyProblems,
  PURCHASE_APPROVAL,
  sameProducts,
  staleReason,
  standingOfApproval,
  type Placement,
  type PlacementLine,
  type PurchasePolicyBody,
} from '../src/modules/commerce';

const TILES = 'var_01M4T0000000000000000TILES';
const GROUT = 'var_01M4T0000000000000000GR0VT';
const SELLER_A = 'org_01M4T0000000000000000SE11A';
const SELLER_B = 'org_01M4T0000000000000000SE11B';
const SITE = 'pcx_01M4T00000000000000000S1TE';
const OTHER_SITE = 'pcx_01M4T0000000000000000S1TE2';
const ASKER = 'usr_01M4T000000000000000PRCHSR';
const OWNER = 'usr_01M4T0000000000000000WNER1';
const MANAGER = 'usr_01M4T00000000000000MANAGER';

const policy = (extra: Partial<PurchasePolicyBody> = {}): PurchasePolicyBody => ({
  enabled: true,
  approvalFromPaise: '500000',
  selfApproval: false,
  priceToleranceBps: 0,
  approvers: [{ userId: MANAGER, limitPaise: '2000000', contextIds: null }],
  ...extra,
});

const line = (
  variantId: string,
  quantity: number,
  amountPaise: string,
  sellerOrgId = SELLER_A,
): PlacementLine => ({ variantId, sellerOrgId, quantity, amountPaise });

const placement = (extra: Partial<Placement> = {}): Placement => ({
  contextId: SITE,
  city: 'Bengaluru',
  pincode: '560038',
  payWith: 'checkout',
  lines: [line(TILES, 12, '1200000'), line(GROUT, 5, '200000')],
  ...extra,
});

describe('a business’s policy (P10)', () => {
  it('asks nothing of a business without one, or with it switched off', () => {
    expect(needsApproval(NO_POLICY, 10_000_000n)).toBe(false);
    expect(needsApproval(policy({ enabled: false }), 10_000_000n)).toBe(false);
  });

  it('asks from its amount up, and for every purchase from zero', () => {
    expect(needsApproval(policy(), 499_999n)).toBe(false);
    expect(needsApproval(policy(), 500_000n)).toBe(true);
    expect(needsApproval(policy({ approvalFromPaise: '0' }), 0n)).toBe(true);
  });

  it('says what cannot be saved', () => {
    expect(policyProblems(policy(), 20)).toEqual([]);
    expect(policyProblems(policy({ approvalFromPaise: '12.5' }), 20)).toHaveLength(1);
    expect(policyProblems(policy({ priceToleranceBps: -1 }), 20)).toHaveLength(1);
    expect(policyProblems(policy({ priceToleranceBps: 10_001 }), 20)).toHaveLength(1);
    const twice = [
      { userId: MANAGER, limitPaise: null, contextIds: null },
      { userId: MANAGER, limitPaise: '100', contextIds: null },
    ];
    expect(policyProblems(policy({ approvers: twice }), 20)).toEqual([
      'an approver is named twice',
    ]);
    expect(policyProblems(policy({ approvers: twice }), 1)).toHaveLength(2);
    expect(
      policyProblems(
        policy({ approvers: [{ userId: MANAGER, limitPaise: '-5', contextIds: [] }] }),
        20,
      ),
    ).toHaveLength(2);
  });
});

describe('who may decide (P10, P12)', () => {
  const ask = { requestedBy: ASKER, amountPaise: 1_400_000n, contextId: SITE };

  it('lets an owner decide any amount at any site, and a named member within their limit', () => {
    expect(authorityOf(policy(), { userId: OWNER, owner: true }, ask)).toEqual({ as: 'owner' });
    expect(authorityOf(policy(), { userId: MANAGER, owner: false }, ask)).toEqual({
      as: 'delegate',
    });
    const big = { ...ask, amountPaise: 2_000_001n };
    expect(authorityOf(policy(), { userId: OWNER, owner: true }, big)).toEqual({ as: 'owner' });
    expect(authorityOf(policy(), { userId: MANAGER, owner: false }, big)).toEqual({
      refused: 'over_limit',
    });
    // At their limit exactly is within it.
    expect(
      authorityOf(policy(), { userId: MANAGER, owner: false }, { ...ask, amountPaise: 2_000_000n }),
    ).toEqual({ as: 'delegate' });
  });

  it('refuses a member the policy does not name', () => {
    expect(authorityOf(policy({ approvers: [] }), { userId: MANAGER, owner: false }, ask)).toEqual({
      refused: 'not_approver',
    });
  });

  it('keeps a member scoped to sites to those sites', () => {
    const scoped = policy({
      approvers: [{ userId: MANAGER, limitPaise: null, contextIds: [OTHER_SITE] }],
    });
    const manager = { userId: MANAGER, owner: false };
    expect(authorityOf(scoped, manager, ask)).toEqual({ refused: 'other_site' });
    expect(authorityOf(scoped, manager, { ...ask, contextId: null })).toEqual({
      refused: 'other_site',
    });
    expect(authorityOf(scoped, manager, { ...ask, contextId: OTHER_SITE })).toEqual({
      as: 'delegate',
    });
  });

  it('never lets the one who asked approve, owner or not, unless the policy allows it', () => {
    const own = { ...ask, requestedBy: OWNER };
    expect(authorityOf(policy(), { userId: OWNER, owner: true }, own)).toEqual({
      refused: 'own_request',
    });
    expect(
      authorityOf(policy({ selfApproval: true }), { userId: OWNER, owner: true }, own),
    ).toEqual({ as: 'owner' });
    // Allowed to approve one's own, still only with the authority.
    expect(
      authorityOf(
        policy({ selfApproval: true, approvers: [] }),
        { userId: ASKER, owner: false },
        ask,
      ),
    ).toEqual({ refused: 'not_approver' });
  });
});

describe('what was approved against what is placed (P13)', () => {
  it('is the same purchase when nothing moved, whatever the order of its lines', () => {
    const placed = placement({ lines: [line(GROUT, 5, '200000'), line(TILES, 12, '1200000')] });
    expect(staleReason(placement(), placed, 0)).toBeNull();
    expect(amountOf(placement())).toBe(1_400_000n);
  });

  it('is stale at another site, PIN code or city', () => {
    expect(staleReason(placement(), placement({ contextId: OTHER_SITE }), 0)).toBe('site');
    expect(staleReason(placement(), placement({ contextId: null }), 0)).toBe('site');
    expect(staleReason(placement(), placement({ pincode: '560001' }), 0)).toBe('site');
    // Approved by city alone: the same city, however it is written.
    const byCity = placement({ contextId: null, pincode: null });
    const there = placement({ contextId: null, city: ' bengaluru ', pincode: '560001' });
    expect(staleReason(byCity, there, 0)).toBeNull();
    expect(staleReason(byCity, placement({ contextId: null, city: 'Mysuru' }), 0)).toBe('site');
  });

  it('is stale when it is paid another way, once that is chosen', () => {
    expect(staleReason(placement(), placement({ payWith: 'trade_credit' }), 0)).toBe('terms');
    // A take has not chosen yet.
    expect(staleReason(placement(), placement({ payWith: undefined }), 0)).toBeNull();
  });

  it('is stale with a product added or left out', () => {
    expect(staleReason(placement(), placement({ lines: [line(TILES, 12, '1200000')] }), 0)).toBe(
      'lines',
    );
    const more = [...placement().lines, { ...line(TILES, 1, '100'), sample: true as const }];
    expect(staleReason(placement(), placement({ lines: more }), 0)).toBe('lines');
  });

  it('is stale from another seller, or split between two', () => {
    const other = [line(TILES, 12, '1200000', SELLER_B), line(GROUT, 5, '200000')];
    expect(staleReason(placement(), placement({ lines: other }), 0)).toBe('supplier');
    const split = [
      line(TILES, 6, '600000'),
      line(TILES, 6, '600000', SELLER_B),
      line(GROUT, 5, '200000'),
    ];
    expect(staleReason(placement(), placement({ lines: split }), 0)).toBe('supplier');
  });

  it('is stale for other units, more or fewer', () => {
    for (const quantity of [11, 13]) {
      const lines = [line(TILES, quantity, '1200000'), line(GROUT, 5, '200000')];
      expect(staleReason(placement(), placement({ lines }), 0)).toBe('quantity');
    }
    // Two cart lines of one product from one seller are one line.
    const halves = [line(TILES, 6, '600000'), line(TILES, 6, '600000'), line(GROUT, 5, '200000')];
    expect(staleReason(placement(), placement({ lines: halves }), 0)).toBeNull();
    expect(mergedLines(halves)).toHaveLength(2);
  });

  it('is stale at any higher price by default, within the tolerance otherwise, never lower', () => {
    const at = (amountPaise: string) =>
      placement({ lines: [line(TILES, 12, amountPaise), line(GROUT, 5, '200000')] });
    expect(staleReason(placement(), at('1200001'), 0)).toBe('price');
    expect(staleReason(placement(), at('1100000'), 0)).toBeNull();
    // 5%: up to 12,60,000 paise for the tiles.
    expect(staleReason(placement(), at('1260000'), 500)).toBeNull();
    expect(staleReason(placement(), at('1260001'), 500)).toBe('price');
  });

  it('knows the same products apart from other goods, whatever their sellers and units', () => {
    const tiles = [line(TILES, 12, '1200000')];
    expect(sameProducts(tiles, [line(TILES, 3, '300000', SELLER_B)])).toBe(true);
    expect(sameProducts(tiles, [line(GROUT, 12, '1200000')])).toBe(false);
    expect(sameProducts(tiles, [...tiles, line(GROUT, 5, '200000')])).toBe(false);
    // A sample of a product is not the product.
    expect(sameProducts(tiles, [{ ...line(TILES, 1, '0'), sample: true }])).toBe(false);
  });
});

describe('a request’s states (P11)', () => {
  it('moves from waiting to a decision, is used once, and stands again if its checkout lapses', () => {
    expect(PURCHASE_APPROVAL.can('pending', 'approved')).toBe(true);
    expect(PURCHASE_APPROVAL.can('pending', 'used')).toBe(false);
    expect(PURCHASE_APPROVAL.can('approved', 'used')).toBe(true);
    expect(PURCHASE_APPROVAL.can('used', 'approved')).toBe(true);
    expect(PURCHASE_APPROVAL.can('rejected', 'approved')).toBe(false);
    expect(PURCHASE_APPROVAL.can('stale', 'approved')).toBe(false);
    expect(PURCHASE_APPROVAL.can('expired', 'approved')).toBe(false);
  });

  it('reads as expired once its days ran out, decided or not', () => {
    const asked = new Date('2026-11-01T06:00:00.000Z');
    const expiresAt = approvalExpiry(asked, 7);
    expect(expiresAt.toISOString()).toBe('2026-11-08T06:00:00.000Z');
    const before = new Date('2026-11-08T05:59:59.000Z');
    expect(standingOfApproval({ status: 'pending', expiresAt }, before)).toBe('pending');
    expect(standingOfApproval({ status: 'pending', expiresAt }, expiresAt)).toBe('expired');
    expect(standingOfApproval({ status: 'approved', expiresAt }, expiresAt)).toBe('expired');
    // What it let through stays used; a rejection stays a rejection.
    expect(standingOfApproval({ status: 'used', expiresAt }, expiresAt)).toBe('used');
    expect(standingOfApproval({ status: 'rejected', expiresAt }, expiresAt)).toBe('rejected');
  });
});
