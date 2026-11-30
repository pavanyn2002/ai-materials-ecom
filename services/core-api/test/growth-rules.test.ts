// Growth's pure rules (docs/design/growth.md): who may be referred (G1), what points are worth
// (G4), and that expiry takes the oldest unused points and never more than is left (G3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CLAIM_WINDOW_MS,
  DEFAULT_SETTINGS,
  expiryOf,
  nextExpiry,
  pointsFor,
  pointsToExpire,
  redemptionCoupon,
  REFERRAL_CODE,
  referralCode,
  referralRefusal,
  type PointMovement,
} from '../src/modules/growth';

const NOW = new Date('2026-10-18T06:00:00.000Z');
const ME = 'usr_01M4T00000000000000000ME01';
const YOU = 'usr_01M4T0000000000000000YOU1';
const FIRM = 'org_01M4T0000000000000000FIRM';

const claim = (over: Partial<Parameters<typeof referralRefusal>[0]> = {}) =>
  referralRefusal({
    code: { ownerKind: 'customer', ownerUserId: ME, ownerOrgId: null },
    claimer: { kind: 'customer', userId: YOU, orgId: null, memberOf: [] },
    createdAt: new Date(NOW.getTime() - 3_600_000),
    alreadyReferred: false,
    now: NOW,
    ...over,
  });

describe('referral codes and claims (G1)', () => {
  it('makes 8-character codes without look-alike characters', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { minLength: 8, maxLength: 8 }), (picks) => {
        let i = 0;
        const code = referralCode((n) => picks[i++]! % n);
        expect(code).toMatch(REFERRAL_CODE);
        expect(code).not.toMatch(/[01OIL]/);
      }),
    );
  });

  it('takes a new account’s claim of someone else’s code', () => {
    expect(claim()).toBeNull();
  });

  it('refuses oneself, one’s own organisation, a second referral and an existing account', () => {
    expect(claim({ claimer: { kind: 'customer', userId: ME, orgId: null, memberOf: [] } })).toBe(
      'REFERRAL_SELF',
    );
    expect(
      claim({
        code: { ownerKind: 'trade', ownerUserId: ME, ownerOrgId: FIRM },
        claimer: {
          kind: 'trade',
          userId: YOU,
          orgId: 'org_01M4T0000000000000000NEW1',
          memberOf: [FIRM],
        },
      }),
    ).toBe('REFERRAL_SELF');
    expect(claim({ alreadyReferred: true })).toBe('REFERRAL_TAKEN');
    expect(claim({ createdAt: new Date(NOW.getTime() - CLAIM_WINDOW_MS - 1) })).toBe(
      'REFERRAL_EXISTING_ACCOUNT',
    );
    expect(claim({ createdAt: new Date(NOW.getTime() - CLAIM_WINDOW_MS) })).toBeNull();
    expect(
      claim({
        code: { ownerKind: 'vendor', ownerUserId: ME, ownerOrgId: FIRM },
      }),
    ).toBe('REFERRAL_WRONG_KIND');
  });
});

describe('points (G3, G4)', () => {
  it('earns per whole ₹100 paid for', () => {
    expect(pointsFor(0n, DEFAULT_SETTINGS)).toBe(0);
    expect(pointsFor(9_999n, DEFAULT_SETTINGS)).toBe(0);
    expect(pointsFor(1_234_567n, DEFAULT_SETTINGS)).toBe(123);
    expect(pointsFor(-5n, DEFAULT_SETTINGS)).toBe(0);
  });

  it('turns points into a coupon that pays at most a fifth of the goods', () => {
    expect(redemptionCoupon(500, DEFAULT_SETTINGS)).toEqual({
      amountPaise: 50_000n,
      minGoodsPaise: 250_000n,
    });
  });

  it('expires points twelve months on, by the calendar', () => {
    expect(expiryOf(NOW, DEFAULT_SETTINGS).toISOString()).toBe('2027-10-18T06:00:00.000Z');
  });

  /** A reference ledger of lots, used oldest first, to check the arithmetic against. */
  function simulate(events: { kind: 'earn' | 'use' | 'restore'; points: number; at: number }[]) {
    const movements: PointMovement[] = [];
    const lots: { left: number; expires: number }[] = [];
    let balance = 0;
    for (const e of events) {
      if (e.kind === 'earn') {
        movements.push({ delta: e.points, reason: 'earned', expiresAt: new Date(e.at) });
        lots.push({ left: e.points, expires: e.at });
        lots.sort((a, b) => a.expires - b.expires);
        balance += e.points;
      } else if (e.kind === 'use') {
        const take = Math.min(e.points, balance);
        if (take === 0) continue;
        movements.push({ delta: -take, reason: 'redeemed', expiresAt: null });
        let need = take;
        for (const lot of lots) {
          const used = Math.min(lot.left, need);
          lot.left -= used;
          need -= used;
        }
        balance -= take;
      }
    }
    return { movements, lots, balance };
  }

  // Lots expire in the order they were earned (a fixed period after each). Were Ops to shorten
  // the period, a newer lot could fall due first; points used earlier then count against it, in
  // the account's favour.
  it('expires exactly the unused part of the lots that are due, never more than the balance', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom<'earn' | 'use'>('earn', 'use'),
            points: fc.integer({ min: 1, max: 500 }),
            at: fc.integer({ min: 0, max: 1_000 }),
          }),
          { maxLength: 30 },
        ),
        fc.integer({ min: 0, max: 1_000 }),
        (raw, now) => {
          let last = 0;
          const events = raw.map((e) => {
            if (e.kind !== 'earn') return e;
            last = Math.max(last, e.at);
            return { ...e, at: last };
          });
          const { movements, lots, balance } = simulate(events);
          const expiring = pointsToExpire(movements, new Date(now));
          const due = lots.filter((l) => l.expires <= now).reduce((s, l) => s + l.left, 0);
          expect(expiring).toBe(due);
          expect(expiring).toBeLessThanOrEqual(balance);
          // Expiring them leaves nothing more due.
          const after = [
            ...movements,
            ...(expiring > 0
              ? [{ delta: -expiring, reason: 'expired' as const, expiresAt: null }]
              : []),
          ];
          expect(pointsToExpire(after, new Date(now))).toBe(0);
        },
      ),
    );
  });

  it('counts restored points back into the oldest lots, and names the next lot to expire', () => {
    const at = (day: number) => new Date(NOW.getTime() + day * 86_400_000);
    const movements: PointMovement[] = [
      { delta: 100, reason: 'earned', expiresAt: at(10) },
      { delta: 100, reason: 'earned', expiresAt: at(20) },
      { delta: -150, reason: 'redeemed', expiresAt: null },
    ];
    expect(nextExpiry(movements, NOW)).toEqual({ points: 50, at: at(20) });
    expect(pointsToExpire(movements, at(10))).toBe(0);
    movements.push({ delta: 150, reason: 'restored', expiresAt: null });
    expect(nextExpiry(movements, NOW)).toEqual({ points: 100, at: at(10) });
    expect(pointsToExpire(movements, at(10))).toBe(100);
    expect(pointsToExpire(movements, at(20))).toBe(200);
  });
});
