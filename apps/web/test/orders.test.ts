// The shop's orders for the customer (marketplace-orders.md §3, §4, M6–M9): each seller's part in
// words, when cancelling, confirming, claiming, returning and withdrawing are offered (at the
// window's edges too), refunds with their dates, the checkout's summary, and the forms' parsing.
import { describe, expect, it } from 'vitest';
import { nationalMobile } from '../src/lib/account/format';
import { parseShopAddress } from '../src/lib/account/forms';
import {
  canCancel,
  canClaim,
  canConfirmReceipt,
  canReturn,
  canWithdraw,
  checkoutContact,
  checkoutSummary,
  refundCause,
  refundText,
  reorderLines,
  returnRequest,
  SHOP_ORDER_TONE,
  shopMoneySentence,
  shopOrderStep,
  shopSettling,
  type Checkout,
  type ShopOrder,
} from '../src/lib/account/orders';
import { shopOrder, shopReturn } from './shop-fixtures';

const ULID = (c: string) => c.repeat(26);
const NOW = new Date('2026-10-17T06:00:00.000Z');
const LATER = '2026-10-17T08:00:00.000Z';
const EARLIER = '2026-10-17T04:00:00.000Z';
const MEDIA = (c: string) => `med_${ULID(c)}`;

const claim = {
  id: `mcl_${ULID('1')}`,
  status: 'open' as const,
  description: 'Two boxes arrived cracked.',
  lines: [{ lineNo: 1, quantity: 2 }],
  refundPaise: null,
  contributionPaise: '0',
  decisionNote: null,
  decidedAt: null,
  createdAt: EARLIER,
};

describe('what each seller’s part offers', () => {
  it('cancels only before the goods leave the seller (M6)', () => {
    expect(canCancel(shopOrder({ status: 'paid' }))).toBe(true);
    expect(canCancel(shopOrder({ status: 'confirmed' }))).toBe(true);
    for (const status of ['dispatched', 'delivered', 'pending_payment', 'cancelled'] as const) {
      expect(canCancel(shopOrder({ status }))).toBe(false);
    }
  });

  it('claims and confirms until claimBy, with nothing else open', () => {
    expect(canClaim(shopOrder(), NOW)).toBe(true);
    expect(canConfirmReceipt(shopOrder(), NOW)).toBe(true);
    expect(canConfirmReceipt(shopOrder({ acknowledgedAt: EARLIER }), NOW)).toBe(false);
    expect(canClaim(shopOrder({ claimBy: NOW.toISOString() }), NOW)).toBe(false);
    expect(canClaim(shopOrder({ claimBy: null }), NOW)).toBe(false);
    expect(canClaim(shopOrder({ claim }), NOW)).toBe(false);
    expect(canClaim(shopOrder({ return: shopReturn() }), NOW)).toBe(false);
    expect(canClaim(shopOrder({ status: 'dispatched' }), NOW)).toBe(false);
  });

  it('returns until returnBy (the release), once (Q8)', () => {
    expect(canReturn(shopOrder(), NOW)).toBe(true);
    expect(canReturn(shopOrder({ returnBy: NOW.toISOString() }), NOW)).toBe(false);
    expect(canReturn(shopOrder({ returnBy: null }), NOW)).toBe(false);
    expect(canReturn(shopOrder({ return: shopReturn() }), NOW)).toBe(false);
    // TD-11 (returns.md R1): another return once the last one ended.
    expect(canReturn(shopOrder({ return: shopReturn({ status: 'settled' }) }), NOW)).toBe(true);
    expect(canReturn(shopOrder({ return: shopReturn({ status: 'withdrawn' }) }), NOW)).toBe(true);
    expect(canReturn(shopOrder({ return: shopReturn({ status: 'refunding' }) }), NOW)).toBe(false);
    expect(canReturn(shopOrder({ claim }), NOW)).toBe(false);
    expect(canReturn(shopOrder({ status: 'released' }), NOW)).toBe(false);
  });

  it('withdraws a return only before its pickup', () => {
    expect(canWithdraw(shopOrder({ return: shopReturn() }))).toBe(true);
    expect(canWithdraw(shopOrder({ return: shopReturn({ status: 'picked_up' }) }))).toBe(false);
    expect(canWithdraw(shopOrder())).toBe(false);
  });

  it('places each state on the steps, or none when it ended undelivered', () => {
    expect(shopOrderStep('pending_payment')).toBe(0);
    expect(shopOrderStep('confirmed')).toBe(2);
    expect(shopOrderStep('returning')).toBe(4);
    expect(shopOrderStep('cancelled')).toBeNull();
    expect(shopOrderStep('refunded')).toBeNull();
    expect(Object.keys(SHOP_ORDER_TONE)).toHaveLength(11);
  });
});

describe('money in words', () => {
  it('says each state’s money in one sentence', () => {
    const said = (Object.keys(SHOP_ORDER_TONE) as ShopOrder['status'][]).map((status) =>
      shopMoneySentence(shopOrder({ status }), 'en'),
    );
    expect(said.every((s) => s.length > 10)).toBe(true);
    expect(shopMoneySentence(shopOrder(), 'en')).toBe(
      '₹5,900 held until 24 Oct, 9:30 am, then paid to Kaveri Supplies.',
    );
    expect(shopMoneySentence(shopOrder({ releaseAt: null }), 'en')).toBe(
      '₹5,900 held for this order.',
    );
    expect(shopMoneySentence(shopOrder({ status: 'returning' }), 'en')).toContain(
      'your return is open',
    );
  });

  it('gives every refund its expected date, or when it was paid (M9)', () => {
    const refund = {
      cause: 'returned' as const,
      amountPaise: '118000',
      requestedAt: EARLIER,
      expectedBy: '2026-10-28',
      refundedAt: null,
    };
    expect(refundText(refund, 'en')).toBe(
      '₹1,180 on its way back to the way you paid, expected by 28 Oct 2026.',
    );
    expect(refundText({ ...refund, expectedBy: null }, 'en')).toBe(
      '₹1,180 on its way back to the way you paid.',
    );
    expect(refundText({ ...refund, refundedAt: LATER }, 'en')).toBe(
      '₹1,180 refunded to the way you paid on 17 Oct, 1:30 pm.',
    );
    expect(refundCause(refund, 'en')).toBe('Returned');
  });
});

const checkout = (orders: ShopOrder[], status: Checkout['status'] = 'paid'): Checkout => ({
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
    taxablePaise: '0',
    gstPaise: '0',
    goodsPaise: '0',
    freightPaise: '0',
    freightGstPaise: '0',
    totalPaise: '590000',
    discountPaise: '0',
    installationPaise: '0',
    payPaise: '590000',
  },
  promotions: [],
  installations: [],
  expiresAt: LATER,
  paidAt: EARLIER,
  orders,
  createdAt: EARLIER,
});

describe('the checkout as a whole', () => {
  it('sums up where its sellers’ parts are', () => {
    expect(checkoutSummary(checkout([shopOrder()]), 'en')).toBe('Delivered');
    expect(
      checkoutSummary(
        checkout([shopOrder(), shopOrder({ status: 'dispatched' }), shopOrder()]),
        'en',
      ),
    ).toBe('3 sellers · 2 delivered, 1 on its way');
    expect(checkoutSummary(checkout([shopOrder({ status: 'paid' })]), 'en')).toBe('Paid');
    expect(checkoutSummary(checkout([], 'pending_payment'), 'en')).toBe('Waiting for payment');
    expect(checkoutSummary(checkout([], 'lapsed'), 'en')).toContain('nothing was taken');
  });

  it('reads itself again while money is moving', () => {
    expect(shopSettling(checkout([], 'pending_payment'))).toBe(true);
    expect(shopSettling(checkout([shopOrder({ status: 'refunding' })]))).toBe(true);
    expect(
      shopSettling(checkout([shopOrder({ return: shopReturn({ status: 'refunding' }) })])),
    ).toBe(true);
    expect(shopSettling(checkout([shopOrder()]))).toBe(false);
  });

  it('buys the same again: each item once, its quantities added up', () => {
    const second = shopOrder({ lines: [shopOrder().lines[0]!] });
    expect(reorderLines(checkout([shopOrder(), second]))).toEqual([
      { variantId: `var_${ULID('1')}`, quantity: 8 },
      { variantId: `var_${ULID('2')}`, quantity: 2 },
    ]);
  });
});

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) f.append(k, value);
  }
  return f;
};

describe('the forms', () => {
  it('takes the site contact with a 10-digit mobile, however it is typed', () => {
    expect(
      checkoutContact(
        form({
          contactName: ' Meera Iyer ',
          contactPhone: '+91 91234-56780',
          floor: '3rd',
          note: '',
        }),
      ),
    ).toEqual({
      ok: true,
      value: { name: 'Meera Iyer', phone: '9123456780', floor: '3rd', note: '' },
    });
    expect(checkoutContact(form({ contactName: 'M', contactPhone: '9123456780' }))).toEqual({
      ok: false,
      error: 'site_contact',
    });
    expect(checkoutContact(form({ contactName: 'Meera', contactPhone: '5123456780' })).ok).toBe(
      false,
    );
  });

  it('takes a return with its reason, words, photos and lines, or names what to fix', () => {
    const lines = shopOrder().lines;
    const good = {
      reason: 'damaged',
      outcome: 'replace',
      description: 'One box arrived with cracked tiles.',
      photoIds: [MEDIA('1'), MEDIA('1'), 'not-a-photo'],
      ret_1: '1',
      ret_2: '',
    };
    expect(returnRequest(form(good), lines)).toEqual({
      ok: true,
      value: {
        reason: 'damaged',
        outcome: 'replace',
        description: 'One box arrived with cracked tiles.',
        photoIds: [MEDIA('1')],
        lines: [{ lineNo: 1, quantity: 1 }],
      },
    });
    expect(returnRequest(form({ ...good, outcome: 'anything' }), lines)).toMatchObject({
      ok: true,
      value: { outcome: 'refund' },
    });
    const errors: [Record<string, string | string[]>, string][] = [
      [{ ...good, reason: 'whim' }, 'return_reason'],
      [{ ...good, description: 'bad' }, 'return_text'],
      [{ ...good, photoIds: [] }, 'return_photos'],
      [
        { ...good, photoIds: Array.from({ length: 11 }, (_, i) => MEDIA('ABCDEFGHJKM'[i]!)) },
        'return_photos',
      ],
      [{ ...good, ret_1: '' }, 'return_lines'],
      [{ ...good, ret_1: '5' }, 'return_lines'],
      [{ ...good, ret_1: 'one' }, 'return_lines'],
    ];
    for (const [fields, error] of errors) {
      expect(returnRequest(form(fields), lines)).toEqual({ ok: false, error });
    }
  });

  it('takes a delivery address, leaving out what was left empty', () => {
    const base = {
      line1: '12, 4th Cross, Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Meera Iyer',
    };
    expect(parseShopAddress(form({ ...base, contactPhone: '', floorNote: '' }))).toEqual({
      ok: true,
      value: { ...base, label: 'Home' },
    });
    expect(
      parseShopAddress(
        form({ ...base, label: 'Site', contactPhone: '091234 56780', floorNote: '2nd floor' }),
      ),
    ).toEqual({
      ok: true,
      value: { ...base, label: 'Site', contactPhone: '9123456780', floorNote: '2nd floor' },
    });
    expect(parseShopAddress(form({ ...base, contactPhone: '12345' }))).toEqual({
      ok: false,
      error: 'address_fields',
    });
    expect(parseShopAddress(form({ ...base, pincode: '056003' })).ok).toBe(false);
  });
});

describe('mobiles in words', () => {
  it('shows an Indian mobile as people type it, and anything else as it is', () => {
    expect(nationalMobile('+919123456780')).toBe('9123456780');
    expect(nationalMobile('9123456780')).toBe('9123456780');
    expect(nationalMobile('+4420123456')).toBe('+4420123456');
    expect(nationalMobile(null)).toBe('');
  });
});
