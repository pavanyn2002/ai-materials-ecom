// Checkout recovery's pure rules (docs/design/marketplace-orders.md §11; plan TD-07): where a
// case starts, when it goes to Ops, and what a failure keeps.
import { describe, expect, it } from 'vitest';
import {
  afterFailure,
  checkoutRecoverySettingGroups,
  checkoutRecoverySettings,
  countsAsTry,
  noteLength,
  refundUnderWay,
  recoveryFailureCode,
  openingStatus,
  RECOVERY,
  RECOVERY_KINDS,
  RECOVERY_STATUSES,
  RESERVATION,
  STOCK_HOLD_GRACE,
  STOCK_HOLD_MAX,
} from '../src/modules/commerce';
import { PAYMENT_WINDOW } from '../src/modules/settings';

describe('a recovery case', () => {
  it('starts open only where the system can recover it', () => {
    expect(openingStatus('stock_short')).toBe('open');
    expect(openingStatus('payment_unmatched')).toBe('review');
    expect(RECOVERY_KINDS).toEqual(['stock_short', 'payment_unmatched']);
  });

  it('moves only forward: recovered and closed are final, and only a review is closed', () => {
    expect(RECOVERY.can('open', 'recovered')).toBe(true);
    expect(RECOVERY.can('open', 'review')).toBe(true);
    expect(RECOVERY.can('open', 'closed')).toBe(false);
    expect(RECOVERY.can('review', 'closed')).toBe(true);
    expect(RECOVERY.can('review', 'recovered')).toBe(true);
    expect(RECOVERY.can('review', 'open')).toBe(false);
    for (const to of RECOVERY_STATUSES) expect(RECOVERY.can('recovered', to)).toBe(false);
    // A closed case comes back to Ops only (a further hold arrived), never to the system.
    expect(RECOVERY_STATUSES.filter((to) => RECOVERY.can('closed', to))).toEqual(['review']);
  });

  it('does not count a try that failed because a dependency was down', () => {
    expect(countsAsTry('PAYMENTS_UNAVAILABLE')).toBe(false);
    expect(countsAsTry('LOGISTICS_UNAVAILABLE')).toBe(false);
    expect(countsAsTry('ORDER_NOT_CANCELLABLE')).toBe(true);
    expect(countsAsTry('UNKNOWN')).toBe(true);
  });

  it('knows a refund under way, and counts a note as the database does', () => {
    expect(['refunding', 'refunded'].every(refundUnderWay)).toBe(true);
    expect(['paid', 'confirmed', 'cancelled'].some(refundUnderWay)).toBe(false);
    expect(noteLength('a\u{1F600}')).toBe(2);
    expect('a\u{1F600}'.length).toBe(3);
    expect(noteLength('Refunded')).toBe(8);
  });

  it('stays open until its tries are used up, then is Ops’ to review', () => {
    expect(afterFailure(1, 5)).toBe('open');
    expect(afterFailure(4, 5)).toBe('open');
    expect(afterFailure(5, 5)).toBe('review');
    expect(afterFailure(9, 5)).toBe('review');
    // A limit of none still gives one try.
    expect(afterFailure(1, 0)).toBe('review');
  });

  it('keeps a failure’s code, never its text', () => {
    expect(
      recoveryFailureCode({ code: 'PAYMENTS_UNAVAILABLE', message: 'Asha Rao 9123456780' }),
    ).toBe('PAYMENTS_UNAVAILABLE');
    expect(recoveryFailureCode(new Error('connect ECONNREFUSED 10.0.0.4'))).toBe('UNKNOWN');
    expect(recoveryFailureCode({ code: 'not a code; drop table' })).toBe('UNKNOWN');
    expect(recoveryFailureCode({ code: 23505 })).toBe('UNKNOWN');
    expect(recoveryFailureCode(null)).toBe('UNKNOWN');
  });
});

describe('a stock hold', () => {
  it('is held again only from released, and sold or released only from held', () => {
    expect(RESERVATION.can('released', 'held')).toBe(true);
    expect(RESERVATION.can('released', 'sold')).toBe(false);
    expect(RESERVATION.can('sold', 'released')).toBe(false);
    expect(RESERVATION.can('sold', 'held')).toBe(false);
    expect(RESERVATION.can('held', 'sold')).toBe(true);
  });
});

describe('the settings', () => {
  it('ship the values built, none public, each edited by Commerce alone', () => {
    expect(Object.fromEntries(checkoutRecoverySettings.map((s) => [s.key, s.default]))).toEqual({
      'commerce.checkout.stock_hold_grace_minutes': 5,
      'commerce.checkout.recovery.unconfirmed_after_minutes': 10,
      'commerce.checkout.recovery.retry_minutes': 15,
      'commerce.checkout.recovery.max_attempts': 5,
      'commerce.checkout.recovery.batch': 50,
      'commerce.checkout.recovery.cancels_per_hour': 30,
    });
    for (const s of checkoutRecoverySettings) {
      expect(s.public).toBe(false);
      expect(s.edit).toBe('commerce:manage');
    }
  });

  it('keep the time to pay and the grace within the longest stock hold', () => {
    const [group] = checkoutRecoverySettingGroups;
    const fits = (window: number, grace: number, max: number) =>
      group!.check({
        [PAYMENT_WINDOW.key]: window,
        [STOCK_HOLD_GRACE.key]: grace,
        [STOCK_HOLD_MAX.key]: max,
      });
    expect(fits(30, 5, 120)).toEqual([]);
    expect(fits(110, 10, 120)).toEqual([]);
    expect(fits(110, 11, 120)).toHaveLength(1);
  });
});
