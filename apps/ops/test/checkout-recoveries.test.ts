// Payment recoveries as Ops read them (marketplace-orders.md §11, plan TD-07): what happened
// in words, what Ops do next, which case is closed by hand, and the page's notices.
import { describe, expect, it } from 'vitest';
import {
  canClose,
  isRecoveryStatus,
  nextStep,
  RECOVERY_STATUS,
  RECOVERY_STATUSES,
  recoveryRow,
  whatHappened,
  type Recovery,
} from '../src/lib/checkout-recoveries';
import { errorText, noticeText } from '../src/lib/messages';

const NOW = new Date('2026-11-12T06:30:00Z'); // 12:00 IST
const ORDER_ID = 'mto_01JZ0000000000000000000001';

const recovery = (over: Partial<Recovery> = {}): Recovery => ({
  orderId: ORDER_ID,
  checkoutId: 'chk_01JZ0000000000000000000001',
  kind: 'stock_short',
  status: 'open',
  sellerOrgId: 'org_01JZ0000000000000000000001',
  sellerName: 'Kaveri Supplies',
  customerId: 'usr_01JZ0000000000000000000001',
  orderStatus: 'paid',
  amountPaise: '1203600',
  shortLines: [{ lineNo: 1, quantity: 10 }],
  holdId: null,
  why: null,
  otherHolds: [],
  attempts: 0,
  lastError: null,
  openedAt: '2026-11-12T03:30:00.000Z',
  triedAt: null,
  resolvedAt: null,
  note: null,
  ...over,
});

describe('a payment recovery', () => {
  it('says what happened to a short order, with its lines', () => {
    expect(whatHappened(recovery())).toBe(
      'Paid after its stock hold lapsed, and the stock had gone: line 1 (10). The seller is not asked to accept it.',
    );
    expect(whatHappened(recovery({ shortLines: [] }))).toContain('the stock had gone. The seller');
  });

  it('says why a payment could not be matched', () => {
    const unmatched = (why: Recovery['why']) =>
      whatHappened(recovery({ kind: 'payment_unmatched', status: 'review', shortLines: [], why }));
    expect(unmatched('order_cancelled')).toMatch(/time to pay had lapsed/);
    expect(unmatched('other_hold')).toMatch(/never asked for/);
    expect(unmatched('not_held')).toMatch(/holds nothing now/);
    expect(unmatched(null)).toMatch(/cannot take/);
  });

  it('asks nothing of Ops while the system works, and says what to do in review', () => {
    expect(nextStep(recovery())).toMatch(/^Nothing yet/);
    expect(nextStep(recovery({ status: 'review' }))).toMatch(/Cancel the order from its page/);
    expect(nextStep(recovery({ kind: 'payment_unmatched', status: 'review' }))).toMatch(
      /with Finance/,
    );
    expect(nextStep(recovery({ status: 'recovered' }))).toBeNull();
    expect(nextStep(recovery({ status: 'closed' }))).toBeNull();
  });

  it('is closed by hand only as an unmatched payment in review, never as a short order', () => {
    expect(
      RECOVERY_STATUSES.filter((status) => canClose({ status, kind: 'payment_unmatched' })),
    ).toEqual(['review']);
    expect(RECOVERY_STATUSES.filter((status) => canClose({ status, kind: 'stock_short' }))).toEqual(
      [],
    );
    expect(isRecoveryStatus('review')).toBe(true);
    expect(isRecoveryStatus('paid')).toBe(false);
    expect(RECOVERY_STATUS.review.tone).toBe('danger');
  });

  it('reads as a row: the amount, the tries, how long it has waited', () => {
    const row = recoveryRow(
      recovery({ status: 'review', attempts: 5, lastError: 'PAYMENTS_UNAVAILABLE' }),
      NOW,
    );
    expect(row).toMatchObject({
      orderId: ORDER_ID,
      seller: 'Kaveri Supplies',
      status: { label: 'Needs a person', tone: 'danger' },
      orderStatus: 'Paid: waiting for the seller',
      amount: '₹12,036.00',
      tries: '5 tries, last: PAYMENTS_UNAVAILABLE',
      waiting: '3h',
      closable: false,
    });
    expect(
      recoveryRow(
        recovery({
          kind: 'payment_unmatched',
          status: 'review',
          shortLines: [],
          holdId: 'hold_1',
          why: 'other_hold',
          otherHolds: [{ holdId: 'hold_2', why: 'other_hold' }],
        }),
        NOW,
      ),
    ).toMatchObject({ closable: true, hold: 'hold_1', otherHolds: ['hold_2'] });
    expect(recoveryRow(recovery({ attempts: 1 }), NOW).tries).toBe('1 try');
    expect(recoveryRow(recovery(), NOW)).toMatchObject({ tries: 'Not tried yet', closable: false });
    const done = recoveryRow(
      recovery({ status: 'recovered', resolvedAt: '2026-11-12T04:00:00.000Z' }),
      NOW,
    );
    expect(done.waiting).toBe('');
  });

  it('has words for its notice and refusals', () => {
    expect(noticeText('recovery_closed')).toMatch(/closed/);
    expect(errorText('RECOVERY_NOT_IN_REVIEW')).toMatch(/needs a person/);
    expect(errorText('STOCK_SHORT')).toMatch(/cannot be accepted/);
    expect(errorText('RECOVERY_ORDER_NOT_REFUNDED')).toMatch(/still paid/);
  });
});
