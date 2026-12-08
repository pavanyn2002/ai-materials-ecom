// Promotions in the shop (promotions.md §4, §6; R2-03): the coupon code read from the box, where the
// cart's coupon stands and why one does not apply, each promotion and the discount under a total,
// and what the customer pays at checkout and on the order beside what the platform paid.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { shopOrder } from './shop-fixtures';

vi.mock('../src/app/actions/cart', () => {
  const action = async () => undefined;
  return { applyCartCoupon: action, removeCartCoupon: action };
});
vi.mock('../src/app/account/(signed-in)/orders/actions', () => {
  const action = async () => undefined;
  return {
    payCheckout: action,
    payBalance: action,
    cancelCheckout: action,
    mockLenderPaysCheckout: action,
    cancelSellerOrder: action,
    confirmShopReceived: action,
    claimShopOrder: action,
    returnShopOrder: action,
    withdrawShopReturn: action,
    setCheckoutLabels: action,
    askPickupCode: action,
    reorder: action,
  };
});
vi.mock('../src/app/actions/materials-orders', () => {
  const action = async () => undefined;
  return { cancelOrder: action, claimOrder: action, confirmReceived: action, payOrder: action };
});
vi.mock('../src/app/actions/project-materials', () => ({
  placeOrder: async () => undefined,
}));

const { couponCode, couponNotice, couponState, goodsAfterDiscount, promotionLabel } =
  await import('../src/lib/storefront/promotions');
const { cartNotice } = await import('../src/lib/storefront/cart');
const { libShopCouponRefusals } = await import('../src/i18n/messages/lib-shop-coupon-refusals');
const COUPON_REFUSAL_TEXT = libShopCouponRefusals.en;
const { customerPaise, shopMoneySentence } = await import('../src/lib/account/orders');
const { CouponBox } = await import('../src/components/storefront/coupon-box');
const { DiscountRows } = await import('../src/components/storefront/discount-rows');
const { CheckoutPayment, CheckoutTotals, SellerOrderSection } =
  await import('../src/components/account/shop-order-view');
type CartView = import('../src/lib/storefront/cart-view').CartView;
type Checkout = import('../src/lib/account/orders').Checkout;

const NOW = new Date('2026-10-17T06:00:00.000Z');
/** A money row's value: the amount kept on one line (`figures`), never split in a narrow column. */
const dd = (amount: string) => `<dd><span class="whitespace-nowrap">${amount}</span></dd>`;
const ULID = (c: string) => c.repeat(26);
const FESTIVE = {
  promotionId: `prm_${ULID('1')}`,
  name: 'Festive tiles',
  code: 'DIWALI10',
  amountPaise: '47200',
};
const FIRST = {
  promotionId: `prm_${ULID('2')}`,
  name: 'First order',
  code: null,
  amountPaise: '10000',
};

type CartPart = Pick<CartView, 'coupon' | 'promotions' | 'lines'>;
const line = (overrides: Partial<CartView['lines'][number]> = {}) =>
  ({ problems: [], totalPaise: '472000', ...overrides }) as CartView['lines'][number];
const cart = (overrides: Partial<CartPart> = {}): CartPart => ({
  coupon: null,
  promotions: [],
  lines: [line()],
  ...overrides,
});

describe('the coupon code', () => {
  it('is trimmed and in capitals, 4 to 20 letters and digits, else refused before core-api', () => {
    expect(couponCode('  diwali10 ')).toBe('DIWALI10');
    expect(couponCode('SAVE')).toBe('SAVE');
    expect(couponCode('A'.repeat(20))).toBe('A'.repeat(20));
    for (const bad of [
      null,
      undefined,
      '',
      'abc',
      'A'.repeat(21),
      'SAVE 10',
      'SAVE-10',
      'ÉTÉ2026',
    ]) {
      expect(couponCode(bad)).toBeNull();
    }
  });
});

describe('where the cart’s coupon stands', () => {
  it('is none without a coupon, and applied with its amount when core-api applied it', () => {
    expect(couponState(cart(), 'en')).toEqual({ kind: 'none' });
    expect(
      couponState(
        cart({ coupon: { code: 'DIWALI10', refusal: null }, promotions: [FIRST, FESTIVE] }),
        'en',
      ),
    ).toEqual({ kind: 'applied', code: 'DIWALI10', amountPaise: 47200n });
  });

  it('says why core-api refused it, in words for every refusal', () => {
    for (const refusal of Object.keys(
      COUPON_REFUSAL_TEXT,
    ) as (keyof typeof COUPON_REFUSAL_TEXT)[]) {
      const state = couponState(cart({ coupon: { code: 'DIWALI10', refusal } }), 'en');
      expect(state).toEqual({
        kind: 'refused',
        code: 'DIWALI10',
        reason: COUPON_REFUSAL_TEXT[refusal],
      });
    }
    expect(Object.keys(COUPON_REFUSAL_TEXT)).toHaveLength(6);
    expect(COUPON_REFUSAL_TEXT.COUPON_USED).toContain('no longer available');
    expect(COUPON_REFUSAL_TEXT.COUPON_MINIMUM).toContain('minimum');
  });

  it('waits for a cart that cannot be priced, or gives nothing on it as it is', () => {
    const kept = { coupon: { code: 'DIWALI10', refusal: null } } as const;
    expect(
      couponState(cart({ ...kept, lines: [line({ problems: ['out_of_stock'] })] }), 'en'),
    ).toEqual({
      kind: 'waiting',
      code: 'DIWALI10',
      reason: 'It applies once every item in your cart can be bought.',
    });
    expect(couponState(cart({ ...kept, lines: [line({ totalPaise: null })] }), 'en')).toMatchObject(
      {
        kind: 'waiting',
        reason: 'It applies once every item in your cart can be bought.',
      },
    );
    expect(couponState(cart({ ...kept, promotions: [FIRST] }), 'en')).toEqual({
      kind: 'waiting',
      code: 'DIWALI10',
      reason: 'It takes nothing off your cart as it is now.',
    });
  });

  it('comes back from the coupon box with a notice the cart wrote', () => {
    const applied = couponNotice({ kind: 'applied', code: 'X', amountPaise: 1n });
    const refused = couponNotice({ kind: 'refused', code: 'X', reason: 'r' });
    const waiting = couponNotice({ kind: 'waiting', code: 'X', reason: 'r' });
    expect([applied, refused, waiting]).toEqual([
      'coupon_applied',
      'coupon_refused',
      'coupon_saved',
    ]);
    for (const code of [
      applied,
      refused,
      waiting,
      'coupon_removed',
      'coupon_format',
      'coupon_sign_in',
      'coupon_failed',
    ]) {
      expect(cartNotice(code, 'en')).toBeTruthy();
    }
  });
});

describe('the discount', () => {
  it('names a coupon by its code and an automatic discount by its name', () => {
    expect(promotionLabel(FESTIVE)).toBe('Festive tiles (DIWALI10)');
    expect(promotionLabel(FIRST)).toBe('First order');
  });

  it('comes off the goods once they have a total', () => {
    expect(goodsAfterDiscount(472000n, '47200')).toBe(424800n);
    expect(goodsAfterDiscount(472000n, 0n)).toBe(472000n);
    expect(goodsAfterDiscount(null, '47200')).toBeNull();
  });

  it('shows each promotion, and the discount in all only when several applied', () => {
    const one = renderToStaticMarkup(
      <dl>
        <DiscountRows promotions={[FESTIVE]} discountPaise="47200" />
      </dl>,
    );
    expect(one).toContain(`<dt>Festive tiles (DIWALI10)</dt>${dd('−₹472')}`);
    expect(one).not.toContain('Discount in all');
    const two = renderToStaticMarkup(
      <dl>
        <DiscountRows promotions={[FIRST, FESTIVE]} discountPaise={57200n} />
      </dl>,
    );
    expect(two).toContain(`<dt>First order</dt>${dd('−₹100')}`);
    expect(two).toContain(`<dt>Discount in all</dt>${dd('−₹572')}`);
    const unnamed = renderToStaticMarkup(
      <dl>
        <DiscountRows promotions={[]} discountPaise="100" />
      </dl>,
    );
    expect(unnamed).toContain(`<dt>Discount</dt>${dd('−₹1')}`);
    expect(renderToStaticMarkup(<DiscountRows promotions={[]} discountPaise="0" />)).toBe('');
  });
});

describe('the coupon box', () => {
  it('asks for a code while the cart has none', () => {
    const html = renderToStaticMarkup(<CouponBox state={{ kind: 'none' }} />);
    expect(html).toContain('Coupon code');
    expect(html).toContain('name="code"');
    expect(html).toContain('maxLength="20"');
    expect(html).toContain('>Apply</button>');
    expect(html).not.toContain('Remove');
  });

  it('shows the coupon applied with what it takes off, and removes it', () => {
    const html = renderToStaticMarkup(
      <CouponBox state={{ kind: 'applied', code: 'DIWALI10', amountPaise: 47200n }} />,
    );
    expect(html).toContain('<strong>DIWALI10</strong>: ₹472 off.');
    expect(html).toContain('aria-label="Remove the coupon DIWALI10"');
    expect(html).not.toContain('name="code"');
  });

  it('says why a coupon takes nothing off, and takes another', () => {
    const refused = renderToStaticMarkup(
      <CouponBox
        state={{ kind: 'refused', code: 'OLD5', reason: COUPON_REFUSAL_TEXT.COUPON_ENDED }}
      />,
    );
    expect(refused).toContain('role="alert"');
    expect(refused).toContain('This offer has ended.');
    expect(refused).toContain('Another coupon code');
    expect(refused).toContain('aria-label="Remove the coupon OLD5"');
    const waiting = renderToStaticMarkup(
      <CouponBox state={{ kind: 'waiting', code: 'SAVE10', reason: 'It applies later.' }} />,
    );
    expect(waiting).toContain('It applies later.');
    expect(waiting).not.toContain('role="alert"');
  });
});

const checkout = (status: Checkout['status'], discount = 0n): Checkout => ({
  id: `chk_${ULID('1')}`,
  status,
  city: 'Bengaluru',
  pincode: '560038',
  projectId: null,
  clientLabel: null,
  projectLabel: null,
  pickupLocationIds: [],
  emiPlan: null,
  deposit: null,
  payWith: 'checkout',
  buyer: null,
  delivery: { contactName: 'Meera Iyer', contactPhone: '9123456780', floor: null, note: null },
  totals: {
    taxablePaise: '480000',
    gstPaise: '86400',
    goodsPaise: '566400',
    freightPaise: '20000',
    freightGstPaise: '3600',
    totalPaise: '590000',
    discountPaise: String(discount),
    installationPaise: '0',
    payPaise: String(590000n - discount),
  },
  promotions: discount > 0n ? [{ ...FESTIVE, amountPaise: String(discount) }] : [],
  installations: [],
  expiresAt: '2026-10-17T06:30:00.000Z',
  paidAt: null,
  orders: [shopOrder({ money: { ...shopOrder().money, promotionPaise: String(discount) } })],
  createdAt: '2026-10-17T06:00:00.000Z',
});

describe('an order with a promotion', () => {
  it('asks the customer for their part only', () => {
    const open = renderToStaticMarkup(
      <CheckoutPayment checkout={checkout('pending_payment', 59000n)} />,
    );
    expect(open).toContain('Pay ₹5,310 by');
    expect(open).not.toContain('₹5,900');
  });

  it('shows the total, each promotion, what the customer paid and who paid the rest', () => {
    const html = renderToStaticMarkup(
      <CheckoutTotals brand={shippedBrand} checkout={checkout('paid', 59000n)} />,
    );
    expect(html).toContain(`<dt>Total</dt>${dd('₹5,900')}`);
    expect(html).toContain(`<dt>Festive tiles (DIWALI10)</dt>${dd('−₹590')}`);
    expect(html).toContain(`<dt>You paid</dt>${dd('₹5,310')}`);
    expect(html).toContain(`${shippedBrand.names.product} paid ₹590 of it to the sellers`);
    const unpaid = renderToStaticMarkup(
      <CheckoutTotals brand={shippedBrand} checkout={checkout('pending_payment', 59000n)} />,
    );
    expect(unpaid).toContain(`<dt>To pay</dt>${dd('₹5,310')}`);
  });

  it('shows only the totals without one', () => {
    const html = renderToStaticMarkup(
      <CheckoutTotals brand={shippedBrand} checkout={checkout('paid')} />,
    );
    expect(html).toContain(`<dt>Delivery with GST</dt>${dd('₹236')}`);
    expect(html).toContain(`<dt>Total</dt>${dd('₹5,900')}`);
    expect(html).not.toContain('You paid');
    expect(html).not.toContain(`${shippedBrand.names.product} paid`);
  });

  it('shows each seller’s part with the platform’s discount, and refunds the customer’s part', () => {
    const money = { ...shopOrder().money, promotionPaise: '59000' };
    expect(customerPaise(money)).toBe(531000n);
    expect(customerPaise(shopOrder().money)).toBe(590000n);
    const html = renderToStaticMarkup(
      <SellerOrderSection
        brand={shippedBrand}
        now={NOW}
        order={shopOrder({ status: 'paid', money, deliveredAt: null, claimBy: null })}
      />,
    );
    expect(html).toContain(
      `<dt>Discount, paid by ${shippedBrand.names.product}</dt>${dd('−₹590')}`,
    );
    expect(html).toContain(`<dt>You paid for this part</dt>${dd('₹5,310')}`);
    expect(html).toContain('Cancel and refund ₹5,310');
    expect(shopMoneySentence(shopOrder({ status: 'pending_payment', money }), 'en')).toBe(
      '₹5,310 to pay. Kaveri Supplies sees the order once it is paid.',
    );
    expect(shopMoneySentence(shopOrder({ status: 'refunding', money }), 'en')).toBe(
      '₹5,310 is being refunded to the way you paid.',
    );
    // The hold keeps the whole total for the seller (promotions.md P3).
    expect(shopMoneySentence(shopOrder({ money }), 'en')).toContain('₹5,900 held until');
    const plain = renderToStaticMarkup(
      <SellerOrderSection brand={shippedBrand} now={NOW} order={shopOrder()} />,
    );
    expect(plain).toContain(`<dt>Paid for this part</dt>${dd('₹5,900')}`);
    expect(plain).not.toContain('Discount, paid by');
  });
});
