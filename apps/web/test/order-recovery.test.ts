// Checkout recovery on the customer's order page (marketplace-orders.md §11, plan TD-07):
// why a seller's part ended with a refund, when the page adds that the rest stands, and when an
// order waiting for payment may be given up.
import { describe, expect, it } from 'vitest';
import {
  canCancelCheckout,
  partEnding,
  partEndingText,
  restStands,
} from '../src/lib/account/order-recovery';
import { shopOrder } from './shop-fixtures';

const ULID = (c: string) => c.repeat(26);
const refunding = (cancelledBy: string | null, cancelReason: string | null) =>
  shopOrder({ status: 'refunding', cancelledBy, cancelReason });

describe('why a part ended', () => {
  it('names the stock that had gone, the seller’s rejection and a missed acceptance', () => {
    expect(partEnding(refunding('system', 'stock_unavailable'))).toBe('stockUnavailable');
    expect(partEnding(refunding('seller', 'That batch is damaged'))).toBe('sellerRejected');
    expect(partEnding(refunding('system', 'not_accepted'))).toBe('notAccepted');
    expect(
      partEnding(
        shopOrder({ status: 'refunded', cancelledBy: 'system', cancelReason: 'stock_unavailable' }),
      ),
    ).toBe('stockUnavailable');
  });

  it('explains nothing the customer or Ops did, nor a part that is not refunded', () => {
    expect(partEnding(refunding('customer', 'Ordered the wrong size'))).toBeNull();
    expect(partEnding(refunding('staff', 'Asked by phone'))).toBeNull();
    expect(partEnding(refunding('system', 'returned_to_seller'))).toBeNull();
    expect(partEnding(shopOrder())).toBeNull();
    expect(
      partEnding(
        shopOrder({ status: 'cancelled', cancelledBy: 'system', cancelReason: 'payment_lapsed' }),
      ),
    ).toBeNull();
  });

  it('says it in each language, with the seller’s name and never the seller’s own words', () => {
    const order = refunding('seller', 'That batch is damaged');
    const en = partEndingText(order, false, 'en')!;
    expect(en).toContain('Kaveri Supplies');
    expect(en).toContain('refunding it in full');
    expect(en).not.toContain('batch');
    expect(en).not.toContain('rest of your order');
    expect(partEndingText(order, true, 'en')).toContain('The rest of your order is not affected.');
    for (const locale of ['hi', 'kn'] as const) {
      const text = partEndingText(refunding('system', 'stock_unavailable'), true, locale)!;
      expect(text).toContain('Kaveri Supplies');
      expect(text).not.toBe(partEndingText(refunding('system', 'stock_unavailable'), true, 'en'));
    }
    expect(partEndingText(shopOrder(), true, 'en')).toBeNull();
  });
});

describe('the rest of the order', () => {
  const part = (c: string, status: ReturnType<typeof shopOrder>['status']) =>
    shopOrder({ id: `mto_${ULID(c)}`, status });

  it('stands while another part still goes on', () => {
    const orders = [part('1', 'refunding'), part('2', 'paid')];
    expect(restStands({ orders }, orders[0]!.id)).toBe(true);
    expect(restStands({ orders }, orders[1]!.id)).toBe(false);
  });

  it('does not when every other part ended too, or there is none', () => {
    const ended = [part('1', 'refunding'), part('2', 'refunded'), part('3', 'cancelled')];
    expect(restStands({ orders: ended }, ended[0]!.id)).toBe(false);
    const alone = [part('1', 'refunding')];
    expect(restStands({ orders: alone }, alone[0]!.id)).toBe(false);
  });
});

describe('giving an order up', () => {
  it('is offered only while it waits for payment', () => {
    expect(canCancelCheckout({ status: 'pending_payment' })).toBe(true);
    expect(canCancelCheckout({ status: 'paid' })).toBe(false);
    expect(canCancelCheckout({ status: 'lapsed' })).toBe(false);
  });
});
