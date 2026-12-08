// The guest cart and the cart's view (storefront.md slice F, SF11; marketplace-orders.md Q3, M1):
// the cookie and its limits, the move at sign-in keyed by the cart's reference, and the lines
// grouped by seller with their problems in words and when checkout and paying can start.
import { describe, expect, it, vi } from 'vitest';
import {
  cartNotice,
  cartQuantity,
  cartRefusalCode,
  decodeGuestCart,
  encodeGuestCart,
  MAX_GUEST_LINES,
  mergeBody,
  moveGuestCart,
  removeGuestLine,
  setGuestLine,
  type GuestCart,
  type GuestLine,
} from '../src/lib/storefront/cart';
import {
  canCheckOut,
  cartReadOf,
  canPay,
  cartGroups,
  deliveryText,
  goodsTotal,
  guestLinePrice,
  lineProblemText,
  type CartView,
} from '../src/lib/storefront/cart-view';

const ULID = (c: string) => c.repeat(26);
const variant = (n: number) => `var_${String(n).padStart(26, '0')}`;
const OFFER = `cpi_${ULID('1')}`;
const OTHER_OFFER = `cpi_${ULID('2')}`;
const line = (n: number, overrides: Partial<GuestLine> = {}): GuestLine => ({
  slug: `tile-${n}`,
  variantId: variant(n),
  offerId: null,
  quantity: 2,
  ...overrides,
});
const cart = (lines: GuestLine[], ref = 'ref-00000001'): GuestCart => ({ ref, lines });

describe('the guest cart cookie', () => {
  it('round-trips, and reads anything else as no cart', () => {
    const c = cart([line(1, { offerId: OFFER, quantity: 9 }), line(2)]);
    expect(decodeGuestCart(encodeGuestCart(c))).toEqual(c);
    for (const bad of [
      undefined,
      '',
      'not-base64-json',
      Buffer.from('{"v":2,"r":"ref-00000001","l":[]}').toString('base64url'),
      Buffer.from('{"v":1,"r":"x","l":[]}').toString('base64url'),
      Buffer.from(
        JSON.stringify({ v: 1, r: 'ref-00000001', l: [['Bad Slug', variant(1), null, 1]] }),
      ).toString('base64url'),
      Buffer.from(
        JSON.stringify({ v: 1, r: 'ref-00000001', l: [['tile-1', variant(1), null, 0]] }),
      ).toString('base64url'),
      'x'.repeat(5000),
    ]) {
      expect(decodeGuestCart(bad)).toBeNull();
    }
  });

  it('sets a line’s quantity under a new reference: adding, replacing, never doubling', () => {
    const start = cart([line(1)]);
    const added = setGuestLine(start, line(2, { quantity: 4 }), 'ref-00000002');
    expect(added).toEqual({
      ok: true,
      cart: cart([line(1), line(2, { quantity: 4 })], 'ref-00000002'),
    });
    if (!added.ok) throw new Error('unreachable');
    const again = setGuestLine(added.cart, line(2, { quantity: 4 }), 'ref-00000003');
    expect(again.ok && again.cart.lines).toEqual([line(1), line(2, { quantity: 4 })]);
    const changed = setGuestLine(
      added.cart,
      line(1, { quantity: 7, offerId: OFFER }),
      'ref-00000004',
    );
    expect(changed.ok && changed.cart.lines[0]).toEqual(line(1, { quantity: 7, offerId: OFFER }));
    expect(removeGuestLine(added.cart, variant(1), 'ref-00000005')).toEqual(
      cart([line(2, { quantity: 4 })], 'ref-00000005'),
    );
  });

  it('holds at most 20 lines, and still changes one already there', () => {
    const full = cart(Array.from({ length: MAX_GUEST_LINES }, (_, i) => line(i + 1)));
    expect(setGuestLine(full, line(99), 'ref-00000009')).toEqual({ ok: false, reason: 'full' });
    expect(setGuestLine(full, line(3, { quantity: 5 }), 'ref-00000009').ok).toBe(true);
  });

  it('refuses a line that would not fit the cookie', () => {
    const long = (n: number) =>
      line(n, { slug: `${'a'.repeat(110)}-${n}`, offerId: OFFER, quantity: 100000 });
    const big = cart(Array.from({ length: MAX_GUEST_LINES - 1 }, (_, i) => long(i + 1)));
    expect(setGuestLine(big, long(50), 'ref-0000000a')).toEqual({ ok: false, reason: 'full' });
  });

  it('reads quantities from forms: whole numbers from 1 to 1,00,000 only', () => {
    expect(cartQuantity('9')).toBe(9);
    expect(cartQuantity(' 100000 ')).toBe(100000);
    for (const bad of ['0', '-1', '1.5', '100001', '', null, 'ten', '1e3']) {
      expect(cartQuantity(bad)).toBeNull();
    }
  });

  it('says only the notices it wrote', () => {
    expect(cartNotice('added_guest', 'en')).toContain('Sign in at checkout');
    expect(cartNotice('guest_full', 'en')).toContain('20');
    expect(cartNotice('nonsense', 'en')).toBeNull();
    expect(cartNotice(undefined, 'en')).toBeNull();
  });

  it('says a refusal it has no words for as failed, never as nothing', () => {
    expect(cartRefusalCode('CART_FULL')).toBe('CART_FULL');
    expect(cartRefusalCode('NOT_OFFERED')).toBe('NOT_OFFERED');
    // A server error or an item gone has no words of its own: the cart would have said nothing.
    expect(cartRefusalCode('INTERNAL')).toBe('failed');
    expect(cartRefusalCode('NOT_FOUND')).toBe('failed');
    // A refusal is never told as an add.
    expect(cartRefusalCode('added')).toBe('failed');
    expect(cartNotice(cartRefusalCode('INTERNAL'), 'en')).not.toBeNull();
  });
});

describe('the move at sign-in (SF11)', () => {
  const place = { city: 'Bengaluru', pincode: '560038' };

  it('sends the lines, the offers chosen and the place, keyed by the cart’s reference', async () => {
    const c = cart([line(1, { offerId: OFFER }), line(2)]);
    expect(mergeBody(c, place)).toEqual({
      lines: [
        { variantId: variant(1), quantity: 2, offerId: OFFER },
        { variantId: variant(2), quantity: 2 },
      ],
      city: 'Bengaluru',
      pincode: '560038',
    });
    expect(mergeBody(c, { city: 'Bengaluru', pincode: null })).not.toHaveProperty('pincode');
    expect(mergeBody(c, null)).not.toHaveProperty('city');
    // Every line names its offer: no place, so the key's request is the same wherever the visitor is.
    expect(mergeBody(cart([line(1, { offerId: OFFER })]), place)).toEqual({
      lines: [{ variantId: variant(1), quantity: 2, offerId: OFFER }],
    });
    const merge = vi.fn(async () => ({ status: 200, skipped: 1 }));
    expect(await moveGuestCart(c, merge, place)).toEqual({ result: 'moved', skipped: 1 });
    expect(merge).toHaveBeenCalledWith(mergeBody(c, place), 'ref-00000001');
  });

  it('keeps the cookie unless merged, so a retry replays the same key', async () => {
    const c = cart([line(1)]);
    expect(await moveGuestCart(null, vi.fn(), place)).toEqual({ result: 'none', skipped: 0 });
    expect(await moveGuestCart(cart([]), vi.fn(), place)).toEqual({ result: 'none', skipped: 0 });
    for (const status of [401, 409, 422, 503]) {
      expect(await moveGuestCart(c, async () => ({ status, skipped: 0 }), place)).toEqual({
        result: 'kept',
        skipped: 0,
      });
    }
    expect(await moveGuestCart(c, async () => Promise.reject(new Error('down')), place)).toEqual({
      result: 'kept',
      skipped: 0,
    });
    // A cart core-api can never take: dropped, and every line said to be left out.
    expect(await moveGuestCart(c, async () => ({ status: 400, skipped: 0 }), place)).toEqual({
      result: 'moved',
      skipped: 1,
    });
  });
});

type Line = CartView['lines'][number];
const SELLER_A = `org_${ULID('A')}`;
const SELLER_B = `org_${ULID('B')}`;
const LOCATION = `loc_${ULID('L')}`;
const cartLine = (n: number, overrides: Partial<Line> = {}): Line => ({
  sample: false,
  variantId: variant(n),
  sku: `SKU-${n}`,
  title: `Tile ${n}`,
  productSlug: `tile-${n}`,
  offerId: OFFER,
  sellerOrgId: SELLER_A,
  sellerName: 'Kaveri Supplies',
  locationId: null,
  quantity: 2,
  unit: 'BOX',
  unitPricePaise: '100000',
  unitWithGstPaise: '118000',
  mrpPaise: null,
  gstRateBps: 1800,
  minQuantity: 1,
  maxQuantity: null,
  tierDiscountBps: 0,
  discountPaise: '0',
  taxablePaise: '200000',
  gstPaise: '36000',
  totalPaise: '236000',
  promotionPaise: '0',
  promisedDate: null,
  problems: [],
  installation: null,
  ...overrides,
});
const consignment = (sellerOrgId: string, locationId: string | null, overrides: object = {}) => ({
  sellerOrgId,
  locationId,
  sample: false,
  deliveryMode: (locationId ? 'platform' : 'seller') as 'platform' | 'seller',
  serviceable: true,
  freightPaise: locationId ? '20000' : '0',
  freightGstPaise: locationId ? '3600' : '0',
  promisedDate: locationId ? '2026-10-20' : null,
  vehicleClass: (locationId ? 'three_wheeler' : null) as 'three_wheeler' | null,
  pickupOffered: locationId !== null,
  ...overrides,
});
const TOTALS = {
  taxablePaise: '400000',
  gstPaise: '72000',
  goodsPaise: '472000',
  freightPaise: '20000',
  freightGstPaise: '3600',
  totalPaise: '495600',
};

describe('the cart as shown', () => {
  it('groups lines by seller and origin, in the cart’s order, each with its quote', () => {
    const lines = [
      cartLine(1),
      cartLine(2, { sellerOrgId: SELLER_B, sellerName: 'Deccan Traders', locationId: LOCATION }),
      cartLine(3),
    ];
    const groups = cartGroups({
      lines,
      consignments: [consignment(SELLER_B, LOCATION), consignment(SELLER_A, null)],
    });
    expect(
      groups.map((g) => [g.sellerName, g.lines.map((l) => l.sku), g.consignment?.deliveryMode]),
    ).toEqual([
      ['Kaveri Supplies', ['SKU-1', 'SKU-3'], 'seller'],
      ['Deccan Traders', ['SKU-2'], 'platform'],
    ]);
    expect(cartGroups({ lines: [cartLine(1)], consignments: [] })[0]!.consignment).toBeNull();
  });

  it('totals the goods only when every line has a price', () => {
    expect(goodsTotal([cartLine(1), cartLine(2)])).toBe(472000n);
    expect(goodsTotal([cartLine(1), cartLine(2, { totalPaise: null })])).toBeNull();
    expect(goodsTotal([])).toBe(0n);
  });

  it('starts checkout without problems, and pays once every seller’s part is priced and served', () => {
    const ok = {
      lines: [cartLine(1)],
      consignments: [consignment(SELLER_A, null)],
      totals: TOTALS,
    };
    expect(canCheckOut(ok)).toBe(true);
    expect(canPay(ok)).toBe(true);
    expect(canCheckOut({ lines: [] })).toBe(false);
    expect(canCheckOut({ lines: [cartLine(1, { problems: ['out_of_stock'] })] })).toBe(false);
    expect(canPay({ ...ok, totals: null })).toBe(false);
    expect(
      canPay({ ...ok, consignments: [consignment(SELLER_A, null, { serviceable: false })] }),
    ).toBe(false);
  });

  it('says every problem in words', () => {
    const problems = [
      'offer_withdrawn',
      'location_closed',
      'seller_ineligible',
      'variant_unavailable',
      'below_minimum',
      'above_maximum',
      'out_of_stock',
      'tax_rate_missing',
      'pickup_contact_missing',
      'not_serviceable',
      'sample_unavailable',
      'brand_restricted',
    ] as const;
    for (const problem of problems) expect(lineProblemText(problem, 'en')).toMatch(/\.$/);
    expect(lineProblemText('out_of_stock', 'en')).toContain('Lower the quantity');
  });

  it('says how each part arrives', () => {
    const day = (d: string) => `day ${d}`;
    expect(deliveryText(consignment(SELLER_B, LOCATION), day, 'en')).toBe(
      'Arrives by day 2026-10-20. Our carrier brings it in a three-wheeler.',
    );
    // The vehicle follows the consignment's weight (pickup-otp.md P7); none before R2-55.
    expect(
      deliveryText(consignment(SELLER_B, LOCATION, { vehicleClass: 'mini_truck' }), day, 'en'),
    ).toContain('in a mini truck.');
    expect(deliveryText(consignment(SELLER_B, LOCATION, { vehicleClass: null }), day, 'en')).toBe(
      'Arrives by day 2026-10-20.',
    );
    expect(
      deliveryText(consignment(SELLER_B, LOCATION, { promisedDate: null }), day, 'en'),
    ).toContain('confirmed when the seller accepts');
    expect(deliveryText(consignment(SELLER_A, null), day, 'en')).toContain(
      'Delivered by the seller',
    );
    expect(deliveryText(consignment(SELLER_A, null, { serviceable: false }), day, 'en')).toContain(
      'cannot deliver',
    );
  });

  it('prices a guest’s line from the buy box: its own offer, else the winner, else nothing', () => {
    const winner = {
      offerId: OFFER,
      sellerOrgId: SELLER_A,
      pricePaise: '100000',
      mrpPaise: null,
      unit: 'BOX',
      gstRateBps: 1800,
      minQuantity: 1,
      maxQuantity: null,
      deliveryDays: 1,
      // The buy box asked for the line's four boxes.
      unitWithGstPaise: '118000',
      lineGstPaise: '72000',
      lineTotalPaise: '472000',
    };
    const other = {
      ...winner,
      offerId: OTHER_OFFER,
      sellerOrgId: SELLER_B,
      gstRateBps: null,
      unitWithGstPaise: null,
      lineGstPaise: null,
      lineTotalPaise: null,
    };
    const seller = {
      orgId: SELLER_A,
      legalName: 'Kaveri Supplies',
      gstin: '29AAECK1234M1Z2',
      address: null,
      rating: { average: null, count: 0 },
    };
    const box = { winner, others: [other], sellers: [seller] };
    expect(guestLinePrice({ offerId: null, quantity: 4 }, box)).toEqual({
      offer: winner,
      seller,
      totalPaise: 472000n,
    });
    expect(guestLinePrice({ offerId: OTHER_OFFER, quantity: 4 }, box)).toEqual({
      offer: other,
      seller: null,
      totalPaise: null,
    });
    expect(guestLinePrice({ offerId: `cpi_${ULID('9')}`, quantity: 1 }, box)).toBeNull();
    expect(guestLinePrice({ offerId: null, quantity: 1 }, { ...box, winner: null })).toBeNull();
    expect(guestLinePrice({ offerId: null, quantity: 1 }, null)).toBeNull();
  });
});

describe('reading the customer’s cart', () => {
  const cart = { lines: [] } as unknown as CartView;

  it('is the cart when core-api answers with one, even an empty one', () => {
    expect(cartReadOf(cart, 200)).toEqual({ state: 'ok', cart });
  });

  it.each([401, 403])('shows the visitor’s own cart when the session is refused (%i)', (status) => {
    expect(cartReadOf(undefined, status)).toEqual({ state: 'signed_out' });
  });

  it.each([500, 502, 503, 429, null])(
    'is unavailable, never an empty cart, when core-api fails (%s)',
    (status) => {
      expect(cartReadOf(undefined, status)).toEqual({ state: 'unavailable' });
    },
  );
});
