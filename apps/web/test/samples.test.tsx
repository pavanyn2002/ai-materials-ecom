// Samples on the storefront (docs/design/samples.md §4, D22): the sample box's cap on the client
// (a sixth sample's button is disabled; core-api refuses it anyway), "Order a sample" with its
// price and promise, sample groups in the cart, and the sample order with "not returnable" and
// each fee's refund to the payment method. No balance is ever shown.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { shopOrder } from './shop-fixtures';

vi.mock('../src/app/actions/cart', () => {
  const action = async () => undefined;
  return {
    addToCart: action,
    addCartSample: action,
    setCartLine: action,
    removeCartLine: action,
    removeCartSample: action,
    swapCartLine: action,
    moveGuestCart: action,
  };
});
vi.mock('../src/app/account/(signed-in)/orders/actions', () => {
  const action = async () => undefined;
  return {
    payCheckout: action,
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
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const {
  canAddSample,
  sampleBox,
  sampleDeliveryText,
  sampleNotice,
  samplePricePaise,
  sampleRefundText,
  samplesFor,
} = await import('../src/lib/storefront/samples');
const { cartGroups, deliveryText, lineProblemText } =
  await import('../src/lib/storefront/cart-view');
const { canReturn } = await import('../src/lib/account/orders');
const { OrderSample } = await import('../src/components/storefront/order-sample');
const { CartGroups } = await import('../src/components/storefront/cart-groups');
const { SellerOrderSection } = await import('../src/components/account/shop-order-view');

const ULID = (c: string) => c.repeat(26);
const VARIANT = `var_${ULID('1')}`;
const OFFER = `cpi_${ULID('1')}`;
const NOW = new Date('2026-10-17T06:00:00.000Z');
const sample: import('../src/lib/storefront/samples').Sample = {
  offerId: OFFER,
  sellerOrgId: `org_${ULID('A')}`,
  sellerName: 'Kaveri Supplies',
  pricePaise: '30000',
  gstRateBps: 1800,
  priceWithGstPaise: '35400',
  nextDay: true,
};
const day = (at: string) => at.slice(0, 10);

describe('the sample box on the client (S2)', () => {
  it('lets a fifth sample in and holds back a sixth, unless it is already in the box', () => {
    expect(sampleBox(0, 'en').max).toBe(5);
    expect(canAddSample(sampleBox(4, 'en'), false)).toBe(true);
    expect(canAddSample(sampleBox(5, 'en'), false)).toBe(false);
    expect(canAddSample(sampleBox(5, 'en'), true)).toBe(true);
    expect(sampleBox(3, 'en')).toMatchObject({ count: 3, max: 5, full: false });
    expect(sampleBox(3, 'en').text).toBe('3 of 5 samples in your box.');
    expect(sampleBox(5, 'en').full).toBe(true);
  });

  it('disables "Order a sample" once the box is full, and says why', () => {
    const full = renderToStaticMarkup(
      <OrderSample
        variantId={VARIANT}
        sample={sample}
        city="Bengaluru"
        box={sampleBox(5, 'en')}
        inBox={false}
        returnTo="/products/grey-tile"
        notice="SAMPLE_LIMIT"
        max={5}
      />,
    );
    expect(full).toMatch(/<button[^>]*disabled=""[^>]*>Order a sample<\/button>/);
    expect(full).toContain('Your sample box is full: 5 of 5');
    expect(full).toContain('holds 5 samples');
    const room = renderToStaticMarkup(
      <OrderSample
        variantId={VARIANT}
        sample={sample}
        city="Bengaluru"
        box={sampleBox(2, 'en')}
        inBox={false}
        returnTo="/products/grey-tile"
        notice={undefined}
        max={3}
      />,
    );
    expect(room).not.toContain('disabled=""');
    // ₹300 and 18% GST; free, next working day in the launch city.
    expect(room).toContain('₹354 with GST');
    expect(room).toContain('Delivered free, the next working day');
    expect(room).toContain('not returnable');
    expect(room).toContain('within 90 days');
    // The cap is the setting in force (R2-72), not a copy in the app.
    expect(room).toContain('Up to 3 samples an order.');
  });

  it('shows nothing when no seller offers a sample it can price', () => {
    const none = (s: typeof sample | undefined) =>
      renderToStaticMarkup(
        <OrderSample
          variantId={VARIANT}
          sample={s}
          city="Bengaluru"
          box={null}
          inBox={false}
          returnTo="/"
          notice={undefined}
          max={5}
        />,
      );
    expect(none(undefined)).toBe('');
    expect(none({ ...sample, gstRateBps: null, priceWithGstPaise: null })).toBe('');
  });
});

describe('the sample rules in words', () => {
  it('shows a sample with GST as Commerce prices it and says how it arrives', () => {
    expect(samplePricePaise(sample)).toBe(35_400n);
    expect(sampleDeliveryText(sample, 'Mysuru', 'en')).toBe('Delivered free with your order');
    expect(sampleDeliveryText({ nextDay: false }, 'Bengaluru', 'en')).toBe(
      'Delivered free with your order',
    );
    expect(sampleNotice('SAMPLE_LIMIT', 'en')).toContain('5 samples');
    expect(sampleNotice('SAMPLE_LIMIT', 'en', 3)).toContain('holds 3 samples');
    expect(sampleNotice('toString', 'en')).toBeNull();
  });

  it('tells each fee’s way back to the payment method, never as a balance', () => {
    const base = {
      amountPaise: '35400',
      windowEndsAt: '2027-01-14T10:30:00.000Z',
      expectedBy: null,
      refundedAt: null,
    };
    expect(sampleRefundText({ ...base, status: 'waiting' }, day, 'en')).toBe(
      'Order this product by 2027-01-14 and the ₹354 sample fee comes back to your payment method.',
    );
    expect(
      sampleRefundText({ ...base, status: 'requested', expectedBy: '2026-10-30' }, day, 'en'),
    ).toContain('on its way back to your payment method, by 2026-10-30');
    expect(
      sampleRefundText(
        { ...base, status: 'refunded', refundedAt: '2026-10-23T10:00:00.000Z' },
        day,
        'en',
      ),
    ).toBe('₹354 sample fee refunded to your payment method on 2026-10-23.');
    expect(sampleRefundText({ ...base, status: 'expired' }, day, 'en')).toContain('90 days');
    for (const status of [
      'waiting',
      'due',
      'requested',
      'refunded',
      'expired',
      'not_qualifying',
      'not_refundable',
    ] as const) {
      expect(sampleRefundText({ ...base, status }, day, 'en').toLowerCase()).not.toMatch(
        /balance|wallet/,
      );
    }
  });

  it('never says a due fee is on its way before Payments took it, and says why none comes back', () => {
    const base = {
      amountPaise: '35400',
      refundPaise: '35400',
      windowEndsAt: '2027-01-14T10:30:00.000Z',
      expectedBy: null,
      refundedAt: null,
    };
    const due = sampleRefundText({ ...base, status: 'due' }, day, 'en');
    expect(due).toContain('the ₹354 sample fee qualifies to come back');
    expect(due).not.toContain('on its way');
    // Capped by the product order's goods (S8): the part that comes back, and why.
    const capped = sampleRefundText(
      { ...base, status: 'requested', refundPaise: '23600', expectedBy: '2026-10-30' },
      day,
      'en',
    );
    expect(capped).toContain('the ₹236 of the ₹354 sample fee is on its way back');
    expect(capped).toContain('up to what your order of the product came to');
    expect(
      sampleRefundText(
        { ...base, status: 'refunded', refundPaise: '23600', refundedAt: '2026-10-23T10:00:00Z' },
        day,
        'en',
      ),
    ).toMatch(/^₹236 of the ₹354 sample fee refunded to your payment method on 2026-10-23\./);
    expect(
      sampleRefundText({ ...base, status: 'not_qualifying', closedReason: 'over_cap' }, day, 'en'),
    ).toContain('does not qualify for a refund');
    expect(
      sampleRefundText(
        { ...base, status: 'not_qualifying', closedReason: 'seller_member' },
        day,
        'en',
      ),
    ).toContain('a seller you belong to');
    expect(
      sampleRefundText(
        { ...base, status: 'not_refundable', closedReason: 'nothing_left' },
        day,
        'en',
      ),
    ).toContain('no sample fee left to refund');
    expect(sampleNotice('SAMPLE_OWN_SELLER', 'en')).toContain('You belong to the seller');
  });

  it('reads the storefront’s samples, and none when core-api fails', async () => {
    const answer = { variantId: VARIANT, maxPerOrder: 5, samples: [sample] };
    const ok = (async () => new Response(JSON.stringify(answer))) as unknown as typeof fetch;
    await expect(samplesFor('http://core', VARIANT, { city: 'Bengaluru' }, ok)).resolves.toEqual({
      max: 5,
      samples: [sample],
    });
    const down = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    expect((await samplesFor('http://core', VARIANT, { city: 'Bengaluru' }, down)).samples).toEqual(
      [],
    );
    expect((await samplesFor('http://core', 'not-a-variant', { city: 'X' }, ok)).samples).toEqual(
      [],
    );
  });
});

describe('samples in the cart (S3)', () => {
  type Line = Parameters<typeof cartGroups>[0]['lines'][number];
  const line = (sampled: boolean, n: number): Line => ({
    sample: sampled,
    variantId: `var_${ULID(String(n))}`,
    sku: `SKU-${n}`,
    title: `Tile ${n}`,
    productSlug: `tile-${n}`,
    offerId: OFFER,
    sellerOrgId: sample.sellerOrgId,
    sellerName: 'Kaveri Supplies',
    locationId: `slo_${ULID('L')}`,
    quantity: sampled ? 1 : 4,
    unit: sampled ? 'PCS' : 'BOX',
    unitPricePaise: sampled ? '30000' : '100000',
    unitWithGstPaise: sampled ? '35400' : '118000',
    mrpPaise: null,
    gstRateBps: 1800,
    minQuantity: 1,
    maxQuantity: sampled ? 1 : null,
    tierDiscountBps: 0,
    discountPaise: '0',
    taxablePaise: sampled ? '30000' : '400000',
    gstPaise: sampled ? '5400' : '72000',
    totalPaise: sampled ? '35400' : '472000',
    promotionPaise: '0',
    promisedDate: null,
    problems: [],
    installation: null,
  });
  const consignment = (sampled: boolean) => ({
    sellerOrgId: sample.sellerOrgId,
    locationId: `slo_${ULID('L')}`,
    sample: sampled,
    deliveryMode: 'platform' as const,
    serviceable: true,
    freightPaise: sampled ? '0' : '20000',
    freightGstPaise: sampled ? '0' : '3600',
    promisedDate: sampled ? '2026-10-14' : '2026-10-16',
    vehicleClass: null,
    pickupOffered: false,
  });

  it('keeps a seller’s samples apart from its goods, each with its own delivery', () => {
    const groups = cartGroups({
      lines: [line(false, 1), line(true, 2), line(true, 3)],
      consignments: [consignment(false), consignment(true)],
    });
    expect(groups.map((g) => [g.sample, g.lines.length, g.consignment?.freightPaise])).toEqual([
      [false, 1, '20000'],
      [true, 2, '0'],
    ]);
    expect(deliveryText(consignment(true), day, 'en')).toBe(
      'Samples, delivered free by 2026-10-14.',
    );
    expect(lineProblemText('sample_unavailable', 'en')).toContain('no samples');
  });

  it('shows a sample group with a remove only and "not returnable"', () => {
    const html = renderToStaticMarkup(
      <CartGroups
        brand={shippedBrand}
        groups={[
          {
            key: 'k|sample',
            sample: true,
            sellerName: 'Kaveri Supplies',
            seller: null,
            lines: [
              {
                variantId: VARIANT,
                slug: 'grey-tile',
                sku: 'TILE-1',
                offerId: OFFER,
                sample: true,
                title: 'Grey tile',
                detail: null,
                image: null,
                unit: 'PCS',
                quantity: 1,
                unitText: '₹354 a sample',
                totalPaise: 35_400n,
                problems: [],
              },
            ],
          },
        ]}
      />,
    );
    expect(html).toContain('Samples from Kaveri Supplies');
    expect(html).toContain('One sample · not returnable');
    expect(html).not.toContain('name="quantity"');
    expect(html).toContain('Remove');
  });
});

describe('a sample order (S5, S6)', () => {
  const sampled = shopOrder({
    sample: true,
    lines: shopOrder().lines.map((l) => ({ ...l, quantity: 1, sample: true, returnable: false })),
    sampleRefunds: [
      {
        lineNo: 1,
        variantId: `var_${ULID('1')}`,
        status: 'refunded',
        amountPaise: '35400',
        refundPaise: '35400',
        closedReason: null,
        deliveredAt: '2026-10-16T10:30:00.000Z',
        windowEndsAt: '2027-01-14T10:30:00.000Z',
        productOrderId: `mto_${ULID('9')}`,
        requestedAt: '2026-10-21T10:30:00.000Z',
        expectedBy: '2026-10-30',
        refundedAt: '2026-10-23T10:30:00.000Z',
      },
      {
        lineNo: 2,
        variantId: `var_${ULID('2')}`,
        status: 'waiting',
        amountPaise: '35400',
        refundPaise: null,
        closedReason: null,
        deliveredAt: '2026-10-16T10:30:00.000Z',
        windowEndsAt: '2027-01-14T10:30:00.000Z',
        productOrderId: null,
        requestedAt: null,
        expectedBy: null,
        refundedAt: null,
      },
    ],
  });

  it('is never offered a return', () => {
    expect(canReturn(shopOrder(), NOW)).toBe(true);
    expect(canReturn(sampled, NOW)).toBe(false);
  });

  it('says "not returnable" and shows each fee, refunded or waiting for the product', () => {
    const html = renderToStaticMarkup(
      <SellerOrderSection brand={shippedBrand} order={sampled} now={NOW} />,
    );
    expect(html).toContain('Samples from Kaveri Supplies');
    expect(html).toContain('Samples · not returnable');
    expect(html).not.toContain('Return something');
    expect(html).toContain('₹354 sample fee refunded to your payment method');
    expect(html).toContain('Order this product by');
    expect(html.toLowerCase()).not.toMatch(/balance|wallet/);
  });
});
